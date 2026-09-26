import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { interpolateTurbo } from "d3-scale-chromatic";
import {
  EDGE_OPACITY_FAR,
  EDGE_OPACITY_NEAR,
  FIELD_MATERIAL,
  TURBO_LUT,
  VIEW_DIRECTION,
  applyDensityPatch,
  buildReferenceGrid,
  createFieldMaterial,
  edgeOpacityForSpacing,
  framingDistance,
  gridFade,
  loadArrowAnchors,
  meanEdgeLength,
  neutralizeIblDiffuse,
  nodeOpacityForSpacing,
  nodeSpriteData,
  pixelsPerWorldUnit,
  vertexMinEdgeLength,
} from "@/components/viewer/vtk-viewer";

/* Visual da cena do resultado (vtk-viewer.tsx): o que pode ser provado sem GPU.
 * A regra que não se negocia é a do DESIGN.md §4 — luz não muda matiz. */

describe("fidelidade de cor", () => {
  it("a LUT Turbo guarda a cor da legenda convertida para linear", () => {
    for (const i of [0, 64, 128, 200, 255]) {
      const [r, g, b] = TURBO_LUT[i];
      const back = new THREE.Color(r, g, b).getStyle(THREE.SRGBColorSpace);
      const expected = new THREE.Color(interpolateTurbo(i / 255)).getStyle(
        THREE.SRGBColorSpace,
      );
      expect(back).toBe(expected);
    }
  });

  it("a irradiância difusa do ambiente é reduzida à luminância (sem matiz)", () => {
    const chunk = THREE.ShaderChunk.lights_fragment_maps;
    // o trecho alvo existe na versão do three instalada — se sumir, a troca
    // silenciosamente deixaria o rim teal tingir o difuso
    expect(chunk).toContain("iblIrradiance += getIBLIrradiance( geometryNormal );");
    const patched = neutralizeIblDiffuse(chunk);
    expect(patched).not.toContain("iblIrradiance += getIBLIrradiance( geometryNormal );");
    expect(patched).toContain(
      "iblIrradiance += vec3( dot( getIBLIrradiance( geometryNormal ), vec3( 0.2126, 0.7152, 0.0722 ) ) );",
    );
    // o especular (reflexo) continua colorido
    expect(patched).toContain("radiance += getIBLRadiance(");
  });

  it("o material do campo é físico, facetado, opaco e sem transmissão", () => {
    const m = createFieldMaterial(false, null);
    expect(m).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(m.vertexColors).toBe(true);
    expect(m.flatShading).toBe(true);
    expect(m.transmission).toBe(0);
    expect(m.transparent).toBe(false);
    expect(m.metalness).toBe(0);
    expect(m.clearcoat).toBe(FIELD_MATERIAL.clearcoat);
    // o patch entra no shader compilado
    const shader = { fragmentShader: "#include <lights_fragment_maps>" };
    m.onBeforeCompile(shader as never, {} as never);
    expect(shader.fragmentShader).toContain("dot( getIBLIrradiance( geometryNormal )");
    m.dispose();

    const xray = createFieldMaterial(true, [new THREE.Plane()]);
    expect(xray.transparent).toBe(true);
    expect(xray.opacity).toBe(0.25);
    expect(xray.depthWrite).toBe(false);
    expect(xray.clippingPlanes).toHaveLength(1);
    xray.dispose();
  });
});

describe("arestas e nós adaptados à densidade na tela", () => {
  it("arestas: discretas quando densas, nítidas quando espaçadas, monotônicas", () => {
    expect(edgeOpacityForSpacing(1)).toBeCloseTo(EDGE_OPACITY_FAR, 6);
    expect(edgeOpacityForSpacing(80)).toBeCloseTo(EDGE_OPACITY_NEAR, 6);
    let prev = -1;
    for (let px = 0; px <= 40; px += 0.5) {
      const o = edgeOpacityForSpacing(px);
      expect(o).toBeGreaterThanOrEqual(prev);
      prev = o;
    }
    expect(edgeOpacityForSpacing(Number.NaN)).toBe(EDGE_OPACITY_FAR);
  });

  it("nós: invisíveis longe, aparecem só com espaço entre eles", () => {
    expect(nodeOpacityForSpacing(5)).toBe(0);
    expect(nodeOpacityForSpacing(13)).toBe(0);
    expect(nodeOpacityForSpacing(60)).toBe(1);
    expect(nodeOpacityForSpacing(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("o shader aplica a mesma curva por vértice (arestas e nós)", () => {
    const uniforms = { uSpacingK: { value: 1 }, uReveal: { value: 0.5 } };
    const edge = {
      vertexShader: THREE.ShaderLib.basic.vertexShader,
      fragmentShader: THREE.ShaderLib.basic.fragmentShader,
      uniforms: {} as Record<string, unknown>,
    };
    applyDensityPatch(edge, "edge", uniforms);
    expect(edge.uniforms.uSpacingK).toBe(uniforms.uSpacingK);
    expect(edge.uniforms.uReveal).toBe(uniforms.uReveal);
    expect(edge.vertexShader).toContain("attribute float aSpacing;");
    expect(edge.vertexShader).toContain(
      "float spacingPx = uSpacingK * aSpacing / max( - mvPosition.z, 1e-6 );",
    );
    expect(edge.vertexShader).toContain(
      `${EDGE_OPACITY_FAR} + ${EDGE_OPACITY_NEAR - EDGE_OPACITY_FAR} * smoothstep( 3.0, 16.0, spacingPx )`,
    );
    expect(edge.fragmentShader).toContain("diffuseColor.a *= vDensity * uReveal;");

    const node = {
      vertexShader: THREE.ShaderLib.points.vertexShader,
      fragmentShader: THREE.ShaderLib.points.fragmentShader,
      uniforms: {} as Record<string, unknown>,
    };
    applyDensityPatch(node, "node", uniforms);
    expect(node.vertexShader).toContain("vDensity = smoothstep( 14.0, 26.0, spacingPx );");
    expect(node.vertexShader).toContain("gl_PointSize = size * clamp( spacingPx / 26.0, 0.75, 1.35 );");
    // a multiplicação entra ANTES do alphaTest — nó invisível é descartado
    const f = node.fragmentShader;
    expect(f.indexOf("diffuseColor.a *= vDensity")).toBeLessThan(f.indexOf("#include <alphatest_fragment>"));
  });

  it("pixels por unidade seguem a distância e o fov", () => {
    // fov 90° → meia-altura = distância
    expect(pixelsPerWorldUnit(800, 10, 90)).toBeCloseTo(40, 9);
    expect(pixelsPerWorldUnit(800, 20, 90)).toBeCloseTo(20, 9);
  });

  it("comprimento médio de aresta considera o exagero em Z", () => {
    const v = [0, 0, 0, 3, 0, 0, 0, 0, 1];
    const pairs = [0, 1, 0, 2];
    expect(meanEdgeLength(v, pairs)).toBeCloseTo(2, 12);
    expect(meanEdgeLength(v, pairs, 3)).toBeCloseTo(3, 12);
    expect(meanEdgeLength(v, [])).toBe(0);
  });

  it("espaçamento local: menor aresta incidente por vértice, com exagero em Z", () => {
    // parede: 0–1 vertical (1 m), 0–2 lateral (4 m); vértice 3 sem aresta
    const v = [0, 0, 0, 0, 0, 1, 4, 0, 0, 9, 9, 9];
    const pairs = [0, 1, 0, 2];
    expect(Array.from(vertexMinEdgeLength(v, pairs, 1, 7))).toEqual([1, 1, 4, 7]);
    // exagero ×3 estica a aresta vertical: a parede fica menos densa na tela
    expect(Array.from(vertexMinEdgeLength(v, pairs, 3, 7))).toEqual([3, 3, 4, 7]);
    // teto na média: vértice só com arestas longas não acende antes dos outros
    expect(Array.from(vertexMinEdgeLength(v, pairs, 1, 2))).toEqual([1, 1, 2, 2]);
    // índices fora da malha são ignorados
    expect(Array.from(vertexMinEdgeLength(v, [0, 99], 1, 2))).toEqual([2, 2, 2, 2]);
  });

  it("sprite do nó é um disco neutro (R = G = B) com borda transparente", () => {
    const size = 32;
    const d = nodeSpriteData(size);
    expect(d).toHaveLength(size * size * 4);
    for (let i = 0; i < d.length; i += 4) {
      expect(d[i]).toBe(d[i + 1]);
      expect(d[i + 1]).toBe(d[i + 2]);
    }
    const at = (x: number, y: number) => (y * size + x) * 4;
    expect(d[at(0, 0) + 3]).toBe(0); // canto: fora do disco
    expect(d[at(15, 15) + 3]).toBeGreaterThan(240); // centro opaco
    expect(d[at(15, 15)]).toBeGreaterThan(200); // miolo claro
  });
});

describe("grade de referência", () => {
  it("fade radial: forte no centro, zero na borda", () => {
    expect(gridFade(0)).toBe(1);
    expect(gridFade(1)).toBe(0);
    expect(gridFade(1.4)).toBe(0);
    expect(gridFade(0.6)).toBeGreaterThan(0);
    expect(gridFade(0.6)).toBeLessThan(1);
  });

  it("gera cor RGBA neutra por vértice", () => {
    const g = buildReferenceGrid(10, 4);
    const c = g.getAttribute("color");
    expect(c.itemSize).toBe(4);
    for (let i = 0; i < c.count; i++) {
      expect(c.getX(i)).toBe(c.getY(i));
      expect(c.getY(i)).toBe(c.getZ(i));
      expect(c.getW(i)).toBeGreaterThanOrEqual(0);
      expect(c.getW(i)).toBeLessThanOrEqual(1);
    }
    g.dispose();
  });
});

describe("enquadramento", () => {
  /** Projeta os cantos com uma câmera three real e mede a ocupação. */
  const occupancy = (size: [number, number, number], aspect: number) => {
    const fov = 45;
    const dist = framingDistance(size, VIEW_DIRECTION, fov, aspect);
    const cam = new THREE.PerspectiveCamera(fov, aspect, dist * 0.01, dist * 10);
    cam.up.set(0, 0, 1);
    const dir = new THREE.Vector3(...VIEW_DIRECTION).normalize();
    cam.position.copy(dir.multiplyScalar(dist));
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    let mx = 0;
    let my = 0;
    for (const sx of [-0.5, 0.5])
      for (const sy of [-0.5, 0.5])
        for (const sz of [-0.5, 0.5]) {
          const p = new THREE.Vector3(sx * size[0], sy * size[1], sz * size[2]).project(cam);
          mx = Math.max(mx, Math.abs(p.x));
          my = Math.max(my, Math.abs(p.y));
        }
    return { mx, my };
  };

  it("todos os cantos cabem e a caixa ocupa o quadro (não fica pequena no meio)", () => {
    for (const [size, aspect] of [
      [[5400, 5000, 725 * 1.8], 1.3],
      [[1, 1, 10], 1.3],
      [[97385, 396210, 1008 * 20], 1.6],
      [[2, 2, 2], 0.6],
    ] as [[number, number, number], number][]) {
      const { mx, my } = occupancy(size, aspect);
      expect(mx).toBeLessThanOrEqual(0.87);
      expect(my).toBeLessThanOrEqual(0.87);
      // a dimensão limitante encosta na margem
      expect(Math.max(mx, my)).toBeGreaterThan(0.84);
    }
  });
});

describe("setas de carga", () => {
  it("ancoram na base real (vértice mais baixo da coluna de superfície)", () => {
    // coluna única em (0,0) com base em z=2 e topo em z=5, mais uma em (10,0)
    const vertices = [0, 0, 2, 0, 0, 5, 10, 0, 1, 10, 0, 4, 99, 99, -50];
    const cells = [3, 0, 1, 2, 3, 1, 3, 2]; // o vértice 4 não está na superfície
    const anchors = loadArrowAnchors(vertices, cells, 3);
    expect(anchors.length).toBeGreaterThan(0);
    for (const [x, , z] of anchors) {
      if (x === 0) expect(z).toBe(2);
      if (x === 10) expect(z).toBe(1);
      expect(z).not.toBe(-50);
    }
    // colunas repetidas não duplicam setas
    const keys = new Set(anchors.map(([x, y]) => `${x}|${y}`));
    expect(keys.size).toBe(anchors.length);
  });

  it("sem superfície, sem seta", () => {
    expect(loadArrowAnchors([0, 0, 0], [])).toEqual([]);
  });
});
