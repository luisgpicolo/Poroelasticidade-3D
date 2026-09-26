"use client";
import { meshFieldRange, type AnalyticalFrames } from '@/lib/analytical-frames';
import { surfaceEdges } from "@/lib/element-topology";

import { useEffect, useMemo, useRef } from "react";
import { useThree, useFrame } from "@react-three/fiber";
import {
  OrbitControls,
  Html,
  GizmoHelper,
  GizmoViewport,
} from "@react-three/drei";
import * as THREE from "three";
import { interpolateTurbo } from "d3-scale-chromatic";

/**
 * Cena 3D do campo — o que sobrou do antigo viewer autônomo.
 *
 * O componente `VtkViewer` (viewer completo, com o próprio `<Canvas>`, barra de
 * ferramentas, legenda e carregamento de malha) foi removido na Task 19 da Sala
 * de Controle: a Task 7 já havia extraído dele a `VtkScene`, e desde então
 * nenhuma rota o montava — o último referenciador era o reexport de
 * `src/modules/visualization-3d`, que morreu junto com a implementação
 * paralela. Com ele saíram os auxiliares que só ele usava (`CLIP_AXES`,
 * `TURBO_LEGEND_GRADIENT`, `fieldMinMax`, `fieldUnit`) e o carregamento de
 * malha, que hoje vive em `@/hooks/use-stage-mesh`.
 *
 * O que este arquivo ainda exporta é consumido pelo palco persistente
 * (`components/stage/field-stage.tsx`): `VtkScene`, `ReferenceGrid`,
 * `MeshData`, `Bounds`, `AXIS_TRIAD` e `AXIS_LABEL_COLOR` — mais os auxiliares
 * puros do visual (LUT, opacidade adaptativa, enquadramento, sprite dos nós),
 * exportados para teste.
 *
 * Fidelidade de cor (DESIGN.md §4): a luz nunca muda o matiz do campo.
 *  - a LUT Turbo é convertida para o espaço LINEAR de trabalho do three — com
 *    irradiância unitária e o palco sem tone mapping (`flat`), a face acesa
 *    devolve a mesma cor sRGB da legenda (antes os valores sRGB entravam como
 *    lineares e o ACES padrão do R3F ainda deslocava o matiz);
 *  - todas as luzes diretas são brancas;
 *  - o ambiente (Lightformers teal/âmbar, como no herói) só colore o
 *    ESPECULAR: a parcela difusa da luz de ambiente é reduzida à sua luminância
 *    (`neutralizeIblDiffuse`), então uma parede virada para o rim teal fica
 *    mais clara ou mais escura, nunca mais verde.
 */

export interface MeshData {
  vertices: number[];
  cells: number[];
  /** Flat vertex-index pairs [a0,b0, a1,b1, ...] for the element-edge wireframe. */
  edges?: number[];
  element_type?: string;
  elements?: number[][];
  node_indices?: number[];
  analytical_frames?: AnalyticalFrames;
  time_steps: number[];
  fields: {
    [fieldName: string]: number[][];
  };
}

/** Axis-aligned bounding box of the mesh (world units). */
export interface Bounds {
  center: [number, number, number];
  size: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  radius: number;
}

/** Minimal shape of the OrbitControls instance we touch. */
type ControlsLike = { target: THREE.Vector3; update: () => void } | null;

/* ── Scientific colormap: Google Turbo (via d3-scale-chromatic) ─────────────
 * Perceptually ordered — unlike the legacy rainbow/jet, equal data steps read
 * as equal colour steps, so field gradients are neither exaggerated nor
 * hidden. A 256-entry LUT keeps per-vertex per-frame cost to a lookup.
 *
 * O interpolador devolve sRGB (é a mesma cor da legenda). Atributos de cor por
 * vértice são lidos pelo shader como LINEARES, então a LUT guarda a conversão
 * sRGB → linear: é o que faz a cor exibida bater com a legenda. */
export const TURBO_LUT: [number, number, number][] = Array.from(
  { length: 256 },
  (_, i) => {
    const rgb = interpolateTurbo(i / 255)
      .match(/\d+(\.\d+)?/g)!
      .map(Number);
    const c = new THREE.Color().setRGB(
      rgb[0] / 255,
      rgb[1] / 255,
      rgb[2] / 255,
      THREE.SRGBColorSpace,
    );
    return [c.r, c.g, c.b];
  },
);

/** Map a 0-1 scalar to a Turbo RGB triple (0-1 floats, linear working space). */
function scalarToColor(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  return TURBO_LUT[Math.round(clamped * 255)];
}

/* ── Material do campo ─────────────────────────────────────────────────────
 * Físico, facetado (flatShading: cada triângulo devolve a luz como uma
 * faceta — o brilho "diamante" do herói), verniz moderado e rugosidade que
 * mantém o difuso dominante. Sem transmissão: vidro escureceria o colormap
 * sobre o fundo preto. */

const IBL_DIFFUSE_LINE = "iblIrradiance += getIBLIrradiance( geometryNormal );";
const IBL_DIFFUSE_LUMA =
  "iblIrradiance += vec3( dot( getIBLIrradiance( geometryNormal ), vec3( 0.2126, 0.7152, 0.0722 ) ) );";

/**
 * Reduz a irradiância DIFUSA do ambiente à sua luminância (Rec. 709).
 *
 * A luz de ambiente do palco tem rims teal e âmbar (a identidade do herói).
 * Sem isto, a parede de um reservatório virada para o rim teal ficaria
 * esverdeada — o campo diria um valor e a cor, outro. Com isto o difuso só
 * recebe um escalar (mesmo fator nos três canais: o matiz não muda) e a cor
 * das luzes aparece apenas no especular/verniz, que é reflexo e se lê como
 * reflexo. Devolve o shader intacto se o trecho do three mudar (o teste de
 * unidade pega a regressão).
 */
export function neutralizeIblDiffuse(chunk: string): string {
  return chunk.replace(IBL_DIFFUSE_LINE, IBL_DIFFUSE_LUMA);
}

const FIELD_PROGRAM_KEY = "poro3d-field-neutral-ibl-diffuse";

function patchFieldShader(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <lights_fragment_maps>",
    neutralizeIblDiffuse(THREE.ShaderChunk.lights_fragment_maps),
  );
}

/** Parâmetros do material do campo — exportados para teste. */
export const FIELD_MATERIAL = {
  roughness: 0.64,
  metalness: 0,
  clearcoat: 0.2,
  clearcoatRoughness: 0.32,
  specularIntensity: 0.22,
  envMapIntensity: 0.9,
} as const;

export function createFieldMaterial(
  xray: boolean,
  clippingPlanes: THREE.Plane[] | null,
): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    ...FIELD_MATERIAL,
    vertexColors: true,
    flatShading: true,
    side: THREE.DoubleSide,
    // Empurra a superfície para trás no depth: arestas e nós desenhados
    // exatamente sobre ela vencem o z-fighting.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    // X-ray mode (the "Raio-X" toggle) fades the surface to translucent so
    // the internal element edges (hex boxes / tetrahedra) become visible.
    transparent: xray,
    opacity: xray ? 0.25 : 1,
    depthWrite: !xray,
    clippingPlanes: clippingPlanes ?? [],
  });
  material.onBeforeCompile = patchFieldShader;
  material.customProgramCacheKey = () => FIELD_PROGRAM_KEY;
  return material;
}

/* ── Arestas e nós: densidade na tela ──────────────────────────────────────
 * Arestas finas e neutras (estilo CAD) cuja opacidade segue o espaçamento
 * entre elas NA TELA: longe, centenas de arestas por centímetro virariam um
 * véu cinza sobre o colormap — então ficam discretas; perto, nítidas. Os nós
 * das malhas quadráticas só aparecem quando há espaço entre eles.
 *
 * O espaçamento é medido POR VÉRTICE no shader: a menor aresta que toca
 * aquele vértice, limitada à média da malha (atributo `aSpacing`, em mundo,
 * com o exagero em Z), projetada na profundidade dele. O teto na média evita
 * o efeito inverso: vértices de encosta íngreme, só com arestas longas,
 * acenderiam nós soltos no enquadramento padrão. Numa vista oblíqua a parte de trás, mais
 * densa na tela, esmaece sozinha enquanto a da frente fica nítida; e as
 * paredes, cujas camadas são ~3,5× mais finas que o passo lateral (Volve:
 * arestas verticais de 22 m contra 77 m), esmaecem antes do topo em vez de
 * virarem colunas de nós. A CPU só atualiza um escalar por quadro
 * (`uSpacingK`, em `useFrame`) — nenhuma alocação, nenhum atributo reescrito. */

export const EDGE_COLOR = "#e9ebf0";
export const EDGE_OPACITY_FAR = 0.07;
export const EDGE_OPACITY_NEAR = 0.5;
/** Espaçamento (px) abaixo do qual as arestas ficam no mínimo. */
export const EDGE_SPACING_DENSE_PX = 3;
/** Espaçamento (px) a partir do qual as arestas ficam nítidas. */
export const EDGE_SPACING_CLEAR_PX = 16;
/** Os nós começam a aparecer com este espaçamento (px) e chegam a 100 % no seguinte. */
export const NODE_SPACING_APPEAR_PX = 14;
export const NODE_SPACING_FULL_PX = 26;
export const NODE_SIZE_PX = 5;

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Opacidade das arestas para um espaçamento médio de `px` pixels. */
export function edgeOpacityForSpacing(px: number): number {
  if (!Number.isFinite(px)) return EDGE_OPACITY_FAR;
  const t = smoothstep(EDGE_SPACING_DENSE_PX, EDGE_SPACING_CLEAR_PX, px);
  return EDGE_OPACITY_FAR + (EDGE_OPACITY_NEAR - EDGE_OPACITY_FAR) * t;
}

/** Opacidade (0–1) dos nós para um espaçamento médio de `px` pixels. */
export function nodeOpacityForSpacing(px: number): number {
  if (!Number.isFinite(px)) return 0;
  return smoothstep(NODE_SPACING_APPEAR_PX, NODE_SPACING_FULL_PX, px);
}

/** Pixels (CSS) por unidade de mundo a `distance` de uma câmera perspectiva. */
export function pixelsPerWorldUnit(
  viewportHeightPx: number,
  distance: number,
  fovDeg: number,
): number {
  const half = Math.tan((fovDeg * Math.PI) / 360);
  return viewportHeightPx / (2 * Math.max(distance, 1e-9) * Math.max(half, 1e-9));
}

/** Número GLSL com ponto decimal garantido. */
const glslFloat = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(v));

/** Expressão GLSL (em `spacingPx`) equivalente a `edgeOpacityForSpacing`. */
export const EDGE_DENSITY_GLSL = `${glslFloat(EDGE_OPACITY_FAR)} + ${glslFloat(
  EDGE_OPACITY_NEAR - EDGE_OPACITY_FAR,
)} * smoothstep( ${glslFloat(EDGE_SPACING_DENSE_PX)}, ${glslFloat(EDGE_SPACING_CLEAR_PX)}, spacingPx )`;
/** Expressão GLSL (em `spacingPx`) equivalente a `nodeOpacityForSpacing`. */
export const NODE_DENSITY_GLSL = `smoothstep( ${glslFloat(NODE_SPACING_APPEAR_PX)}, ${glslFloat(
  NODE_SPACING_FULL_PX,
)}, spacingPx )`;

/** Uniforms compartilhados pelos materiais de aresta e de nó de uma malha. */
export interface DensityUniforms {
  /** Pixels CSS por unidade de mundo a 1 unidade de profundidade: `H / (2·tan(fov/2))`. */
  uSpacingK: { value: number };
  /** Entrada/saída suave ao ligar "Mesh edges" (0–1). */
  uReveal: { value: number };
}

/**
 * Injeta a opacidade por densidade num shader `basic` (arestas) ou `points`
 * (nós). Nos nós o tamanho também respira um pouco com o espaçamento
 * (0,75×–1,35×), para o ponto não sumir de perto nem engordar de longe.
 */
export function applyDensityPatch(
  shader: { vertexShader: string; fragmentShader: string; uniforms?: Record<string, unknown> },
  kind: "edge" | "node",
  uniforms: DensityUniforms,
): void {
  if (shader.uniforms) {
    shader.uniforms.uSpacingK = uniforms.uSpacingK;
    shader.uniforms.uReveal = uniforms.uReveal;
  }
  const expr = kind === "edge" ? EDGE_DENSITY_GLSL : NODE_DENSITY_GLSL;
  let vs = shader.vertexShader
    .replace(
      "#include <common>",
      "#include <common>\nuniform float uSpacingK;\nattribute float aSpacing;\nvarying float vDensity;",
    )
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>\n\tfloat spacingPx = uSpacingK * aSpacing / max( - mvPosition.z, 1e-6 );\n\tvDensity = ${expr};`,
    );
  if (kind === "node") {
    vs = vs.replace(
      "gl_PointSize = size;",
      `gl_PointSize = size * clamp( spacingPx / ${glslFloat(NODE_SPACING_FULL_PX)}, 0.75, 1.35 );`,
    );
  }
  shader.vertexShader = vs;
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nuniform float uReveal;\nvarying float vDensity;")
    .replace("#include <color_fragment>", "#include <color_fragment>\n\tdiffuseColor.a *= vDensity * uReveal;");
}

/**
 * Comprimento médio das arestas (pares de índices em `pairs`) com o eixo Z
 * esticado por `zScale` — é o que a câmera vê.
 */
export function meanEdgeLength(
  vertices: ArrayLike<number>,
  pairs: ArrayLike<number>,
  zScale = 1,
): number {
  let sum = 0;
  let n = 0;
  for (let e = 0; e + 1 < pairs.length; e += 2) {
    const a = pairs[e] * 3;
    const b = pairs[e + 1] * 3;
    const dx = vertices[a] - vertices[b];
    const dy = vertices[a + 1] - vertices[b + 1];
    const dz = (vertices[a + 2] - vertices[b + 2]) * zScale;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (Number.isFinite(l) && l > 0) {
      sum += l;
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

/**
 * Menor aresta incidente em cada vértice (Z esticado por `zScale`), limitada a
 * `cap` — o espaçamento LOCAL que decide quando arestas e nós cabem na tela.
 * Vértice sem aresta recebe `cap` (o comprimento médio).
 */
export function vertexMinEdgeLength(
  vertices: ArrayLike<number>,
  pairs: ArrayLike<number>,
  zScale = 1,
  cap = Number.POSITIVE_INFINITY,
): Float32Array {
  const n = Math.floor(vertices.length / 3);
  const out = new Float32Array(n).fill(Number.POSITIVE_INFINITY);
  for (let e = 0; e + 1 < pairs.length; e += 2) {
    const ia = pairs[e];
    const ib = pairs[e + 1];
    if (!(ia >= 0 && ia < n && ib >= 0 && ib < n)) continue;
    const a = ia * 3;
    const b = ib * 3;
    const dx = vertices[a] - vertices[b];
    const dy = vertices[a + 1] - vertices[b + 1];
    const dz = (vertices[a + 2] - vertices[b + 2]) * zScale;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!(Number.isFinite(l) && l > 0)) continue;
    if (l < out[ia]) out[ia] = l;
    if (l < out[ib]) out[ib] = l;
  }
  const limit = Number.isFinite(cap) ? cap : 0;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(out[i]) || out[i] > limit) out[i] = limit;
  }
  return out;
}

/**
 * Sprite RGBA de um nó: miolo claro com anel escuro e borda suavizada — lê
 * sobre qualquer cor do Turbo sem somar matiz (só branco e preto). Gerado em
 * JS puro (sem `<canvas>`), `size`×`size`.
 */
export function nodeSpriteData(size = 32): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  const c = (size - 1) / 2;
  const half = size / 2;
  const aa = 1.25 / half; // ~1,25 texel de transição
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - c, y - c) / half;
      const disc = clamp01((0.94 - r) / aa + 0.5);
      const core = clamp01((0.6 - r) / aa + 0.5);
      const v = Math.round(20 + (246 - 20) * core);
      const i = (y * size + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = Math.round(255 * disc * (0.78 + 0.22 * core));
    }
  }
  return data;
}

function createNodeSprite(): THREE.DataTexture {
  const size = 32;
  const tex = new THREE.DataTexture(nodeSpriteData(size), size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** The 3D mesh rendered inside the Canvas */
function SimulationMesh({
  meshData,
  activeField,
  currentStepIndex,
  onFrameRendered,
  showWireframe,
  showXray,
  clippingPlanes,
  zScale,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  onFrameRendered?: () => void;
  showWireframe: boolean;
  showBoundaryLabels?: boolean;
  showXray: boolean;
  clippingPlanes: THREE.Plane[] | null;
  zScale: number;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const coloredFrame = useRef<{ step: number; field: string } | null>(null);
  const reveal = useRef(0);
  /* Um par de uniforms por malha, compartilhado pelos dois materiais —
     objetos estáveis (useMemo sem dependências): o `useFrame` só muda `.value`. */
  const density = useMemo<DensityUniforms>(
    () => ({ uSpacingK: { value: 0 }, uReveal: { value: 0 } }),
    [],
  );

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();

    const vertices = meshData.vertices ?? [];
    const cells = meshData.cells ?? [];

    const positions = new Float32Array(vertices);
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    /* Atributo de cor alocado UMA vez, junto da geometria, e depois só mutado
       no lugar (ver o efeito de cores abaixo).
       Antes, cada troca de passo e cada troca de campo fazia
       `setAttribute("color", new BufferAttribute(...))`: o `dispose()` do
       three r175 só percorre os atributos que estão na geometria no momento
       do descarte, então todo atributo substituído deixava um buffer de GPU
       órfão, sem nenhum caminho que o liberasse. Com o `<Canvas>` do palco
       persistente — que nunca desmonta e portanto nunca chama
       `forceContextLoss()` — esses buffers passaram a durar a vida da ABA:
       720 KB por buffer numa malha de 60k nós, ~4,3 MB por passada de play.
       Nascendo com a geometria, o buffer é único e some com ela. */
    geo.setAttribute(
      "color",
      new THREE.BufferAttribute(new Float32Array(positions.length), 3),
    );

    // Build index from cell data (format: [3, i0, i1, i2, 3, i0, i1, i2, ...])
    const indices: number[] = [];
    let ptr = 0;
    while (ptr < cells.length) {
      const nVerts = cells[ptr];
      if (typeof nVerts !== "number" || nVerts <= 0) break;
      if (nVerts === 3) {
        indices.push(
          cells[ptr + 1],
          cells[ptr + 2],
          cells[ptr + 3],
        );
      }
      ptr += nVerts + 1;
    }
    if (indices.length > 0) {
      geo.setIndex(indices);
    }
    geo.computeVertexNormals();

    return geo;
  }, [meshData.vertices, meshData.cells]);

  // Pares de índices das arestas de elemento. Prefer the explicit edges emitted
  // by the generator (they reflect the element type — hex shows quad edges,
  // tet shows triangular faces). Legacy payloads retain all supplied surface edges.
  const edgePairs = useMemo(() => {
    const explicit = meshData.edges;
    if (explicit && explicit.length >= 2) return explicit;
    return surfaceEdges(meshData.cells ?? []);
  }, [meshData.cells, meshData.edges]);

  // Espaçamento médio em mundo (com o exagero em Z que a câmera vê).
  const meanEdge = useMemo(
    () => meanEdgeLength(meshData.vertices ?? [], edgePairs, zScale),
    [meshData.vertices, edgePairs, zScale],
  );
  // Espaçamento local por vértice (menor aresta incidente, no máximo a média).
  const vertexSpacing = useMemo(
    () => vertexMinEdgeLength(meshData.vertices ?? [], edgePairs, zScale, meanEdge),
    [meshData.vertices, edgePairs, zScale, meanEdge],
  );

  // Element-edge overlay so users can see the FE mesh.
  const wireframe = useMemo(() => {
    const verts = meshData.vertices ?? [];
    const count = Math.floor(edgePairs.length / 2);
    const positions = new Float32Array(count * 6);
    const spacing = new Float32Array(count * 2);
    for (let e = 0; e < count; e++) {
      spacing[2 * e] = vertexSpacing[edgePairs[2 * e]] ?? meanEdge;
      spacing[2 * e + 1] = vertexSpacing[edgePairs[2 * e + 1]] ?? meanEdge;
      const a = edgePairs[2 * e] * 3;
      const b = edgePairs[2 * e + 1] * 3;
      positions[6 * e] = verts[a];
      positions[6 * e + 1] = verts[a + 1];
      positions[6 * e + 2] = verts[a + 2];
      positions[6 * e + 3] = verts[b];
      positions[6 * e + 4] = verts[b + 1];
      positions[6 * e + 5] = verts[b + 2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("aSpacing", new THREE.BufferAttribute(spacing, 1));
    return g;
  }, [meshData.vertices, edgePairs, vertexSpacing, meanEdge]);

  // Nós das malhas quadráticas (Tet10/Hex27): posições num único Float32Array.
  const nodeGeometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const ids = meshData.node_indices ?? [];
    const verts = meshData.vertices ?? [];
    const positions = new Float32Array(ids.length * 3);
    const spacing = new Float32Array(ids.length);
    for (let k = 0; k < ids.length; k++) {
      spacing[k] = vertexSpacing[ids[k]] ?? meanEdge;
      positions[3 * k] = verts[3 * ids[k]];
      positions[3 * k + 1] = verts[3 * ids[k] + 1];
      positions[3 * k + 2] = verts[3 * ids[k] + 2];
    }
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("aSpacing", new THREE.BufferAttribute(spacing, 1));
    return g;
  }, [meshData.node_indices, meshData.vertices, vertexSpacing, meanEdge]);

  /* Materiais e textura criados aqui fora do JSX: o palco persistente nunca
     desmonta o `<Canvas>`, então tudo o que nasce em `useMemo` é descartado
     explicitamente quando é substituído ou quando a malha sai de cena. */
  const surfaceMaterial = useMemo(
    () => createFieldMaterial(showXray, clippingPlanes),
    [showXray, clippingPlanes],
  );
  const edgeMaterial = useMemo(() => {
    const m = new THREE.LineBasicMaterial({
      color: EDGE_COLOR,
      transparent: true,
      depthWrite: false,
      clippingPlanes: clippingPlanes ?? [],
    });
    m.onBeforeCompile = (shader) => applyDensityPatch(shader, "edge", density);
    m.customProgramCacheKey = () => "poro3d-edge-density";
    return m;
  }, [clippingPlanes, density]);
  const nodeSprite = useMemo(() => createNodeSprite(), []);
  const nodeMaterial = useMemo(() => {
    const m = new THREE.PointsMaterial({
      color: "#ffffff",
      map: nodeSprite,
      size: NODE_SIZE_PX,
      sizeAttenuation: false,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      clippingPlanes: clippingPlanes ?? [],
    });
    m.onBeforeCompile = (shader) => applyDensityPatch(shader, "node", density);
    m.customProgramCacheKey = () => "poro3d-node-density";
    return m;
  }, [nodeSprite, clippingPlanes, density]);

  useEffect(() => () => surfaceMaterial.dispose(), [surfaceMaterial]);
  useEffect(() => () => edgeMaterial.dispose(), [edgeMaterial]);
  useEffect(() => () => nodeMaterial.dispose(), [nodeMaterial]);
  useEffect(() => () => nodeSprite.dispose(), [nodeSprite]);
  useEffect(() => () => nodeGeometry.dispose(), [nodeGeometry]);

  // Dispose geometries on unmount or when they change
  useEffect(() => {
    return () => {
      geometry.dispose();
      wireframe.dispose();
    };
  }, [geometry, wireframe]);

  // Desligar a malha zera a entrada suave: religar volta a surgir devagar.
  useEffect(() => {
    if (!showWireframe) {
      reveal.current = 0;
      density.uReveal.value = 0;
    }
  }, [showWireframe, density]);

  const isQuadratic =
    meshData.element_type === "tet10" || meshData.element_type === "hex27";

  /* Densidade na tela: a CPU só calcula a constante de espaçamento e a
     entrada suave — escalares, nada alocado por quadro. A opacidade por
     vértice sai no shader (`applyDensityPatch`). */
  useFrame((state, delta) => {
    if (!showWireframe) return;
    const cam = state.camera as THREE.PerspectiveCamera;
    density.uSpacingK.value = pixelsPerWorldUnit(state.size.height, 1, cam.fov ?? 45);
    const k = 1 - Math.exp(-7 * Math.min(delta, 0.1));
    reveal.current += (1 - reveal.current) * k;
    density.uReveal.value = reveal.current;
  });

  const globalRange = useMemo(() => meshFieldRange(meshData, activeField), [meshData, activeField]);

  // Apply scalar field colors using the GLOBAL range (scale stays fixed, colors change)
  useEffect(() => {
    const fieldSteps = meshData.fields?.[activeField];
    if (!fieldSteps || !geometry) return;

    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return;

    // Mutação no lugar do buffer que nasceu com a geometria — nada de
    // `setAttribute` aqui: ver o comentário do memo de geometria.
    const colorAttr = geometry.getAttribute("color");
    if (!(colorAttr instanceof THREE.BufferAttribute)) return;
    const colors = colorAttr.array as Float32Array;

    const range = globalRange.max - globalRange.min || 1;

    const nodes = Math.min(fieldData.length, colors.length / 3);
    for (let i = 0; i < nodes; i++) {
      const t = (fieldData[i] - globalRange.min) / range;
      const [r, g, b] = scalarToColor(t);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    colorAttr.needsUpdate = true;
    coloredFrame.current = { step: currentStepIndex, field: activeField };
  }, [geometry, meshData.fields, activeField, currentStepIndex, globalRange]);

  return (
    <group>
      <mesh
        ref={meshRef}
        geometry={geometry}
        material={surfaceMaterial}
        onAfterRender={() => {
          if (coloredFrame.current?.step === currentStepIndex && coloredFrame.current.field === activeField)
            onFrameRendered?.();
        }}
      />
      {showWireframe && isQuadratic && (
        <points geometry={nodeGeometry} material={nodeMaterial} renderOrder={2} />
      )}
      {showWireframe && (
        <lineSegments geometry={wireframe} material={edgeMaterial} renderOrder={1} />
      )}
    </group>
  );
}

/* Convenção cartesiana X=vermelho / Y=verde / Z=azul (padrão de visualização
   científica: ParaView, Blender). Exceção documentada à paleta no DESIGN.md §4 —
   valores literais porque vão para materiais WebGL (não aceitam var(--...)).
   Fonte única (DESIGN.md): qualquer outro componente que precise da mesma
   tríade (ex.: FieldStage) importa daqui — nunca duplica os valores. */
export const AXIS_TRIAD = ["#e5484d", "#4ade80", "#60a5fa"] as const;
export const AXIS_LABEL_COLOR = "#f0f0f2"; /* = var(--text-primary) */

/** Axis label rendered as an HTML overlay in the 3D scene */
function AxisLabel({
  position,
  label,
  color,
}: {
  position: [number, number, number];
  label: string;
  color: string;
}) {
  return (
    <Html position={position} center distanceFactor={6} zIndexRange={[0, 0]}>
      <span
        style={{
          fontFamily: "var(--font-mono, monospace)",
          fontSize: 13,
          fontWeight: 700,
          color,
          textShadow: "0 0 4px rgba(0,0,0,0.8)",
          pointerEvents: "none",
          userSelect: "none",
        }}
      >
        {label}
      </span>
    </Html>
  );
}

/** BC label rendered as HTML overlay attached to a face */
function BCLabel({
  position,
  lines,
  borderColor,
}: {
  position: [number, number, number];
  lines: string[];
  borderColor: string;
}) {
  return (
    <Html position={position} center zIndexRange={[0, 0]} style={{ transform: 'none' }}>
      <div
        style={{
          background: "rgba(10,10,14,0.95)",
          backdropFilter: "blur(12px)",
          border: `2px solid ${borderColor}`,
          borderLeft: `4px solid ${borderColor}`,
          borderRadius: 10,
          padding: "12px 16px",
          pointerEvents: "none",
          userSelect: "none",
          whiteSpace: "nowrap",
          boxShadow: `0 8px 32px rgba(0,0,0,0.6), 0 0 20px ${borderColor}30`,
          minWidth: 140,
        }}
      >
        {lines.map((line, i) => (
          <div
            key={i}
            style={{
              fontFamily: "var(--font-mono, monospace)",
              fontSize: i === 0 ? 14 : 11,
              fontWeight: i === 0 ? 700 : 500,
              color: i === 0 ? borderColor : "#e8e8ec",
              lineHeight: 1.7,
              letterSpacing: "0.02em",
            }}
          >
            {line}
          </div>
        ))}
      </div>
    </Html>
  );
}

/* ── Condições de contorno ────────────────────────────────────────────────
 * DESIGN.md §4: base drenada em teal, topo engastado em vermelho, setas de
 * carga em âmbar. A informação fica; o peso visual sai: contorno fino,
 * preenchimento quase transparente, setas curtas proporcionais ao modelo. */

const BC_DRAINED = "#2dd4bf"; /* = var(--accent-primary) */
const BC_FIXED = "#e5484d"; /* vermelho de erro/engaste */
const LOAD_AMBER = "#fbbf24"; /* = var(--accent-warm) */
const BC_FILL_OPACITY = 0.05;
const BC_OUTLINE_OPACITY = 0.38;
/** Comprimento da seta como fração da maior dimensão lateral. */
export const ARROW_FRACTION = 0.055;

/**
 * Pontos de aplicação das setas de carga na BASE real do modelo.
 *
 * Alvos numa grade 3 × 3 sobre a caixa; cada um vai para a coluna de
 * superfície mais próxima em planta e, nela, para o vértice mais baixo — a
 * seta encosta na base que existe (reservatórios reais têm contorno irregular
 * e base inclinada), em vez de flutuar sob um buraco da máscara. Colunas
 * repetidas são descartadas.
 */
export function loadArrowAnchors(
  vertices: ArrayLike<number>,
  cells: ArrayLike<number>,
  grid = 3,
): [number, number, number][] {
  const used = new Uint8Array(Math.floor(vertices.length / 3));
  let ptr = 0;
  let any = false;
  while (ptr < cells.length) {
    const n = cells[ptr];
    if (typeof n !== "number" || n <= 0) break;
    for (let k = 1; k <= n; k++) {
      const v = cells[ptr + k];
      if (v >= 0 && v < used.length) {
        used[v] = 1;
        any = true;
      }
    }
    ptr += n + 1;
  }
  if (!any) return [];
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (let v = 0; v < used.length; v++) {
    if (!used[v]) continue;
    const x = vertices[3 * v], y = vertices[3 * v + 1];
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  const tol = Math.max(xMax - xMin, yMax - yMin, 1e-9) * 1e-6;
  const out: [number, number, number][] = [];
  const seen = new Set<string>();
  for (let ix = 0; ix < grid; ix++) {
    for (let iy = 0; iy < grid; iy++) {
      const tx = xMin + (xMax - xMin) * ((ix + 1) / (grid + 1));
      const ty = yMin + (yMax - yMin) * ((iy + 1) / (grid + 1));
      let best = Infinity;
      for (let v = 0; v < used.length; v++) {
        if (!used[v]) continue;
        const d = Math.hypot(vertices[3 * v] - tx, vertices[3 * v + 1] - ty);
        if (d < best) best = d;
      }
      let bx = 0, by = 0, bz = Infinity;
      for (let v = 0; v < used.length; v++) {
        if (!used[v]) continue;
        const x = vertices[3 * v], y = vertices[3 * v + 1], z = vertices[3 * v + 2];
        if (Math.hypot(x - tx, y - ty) <= best + tol && z < bz) {
          bx = x;
          by = y;
          bz = z;
        }
      }
      const key = `${bx}|${by}`;
      if (!seen.has(key) && Number.isFinite(bz)) {
        seen.add(key);
        out.push([bx, by, bz]);
      }
    }
  }
  return out;
}

/** Visual overlay showing boundary conditions on the mesh faces */
function BoundaryConditionOverlay({
  meshData,
  zScale,
  showLabels = true,
  showAxisLabels = true,
}: {
  meshData: MeshData;
  zScale: number;
  showLabels?: boolean;
  showAxisLabels?: boolean;
}) {
  const { xMin, xMax, yMin, yMax, zMin, zMax } = useMemo(() => {
    let xMin = Infinity,
      xMax = -Infinity;
    let yMin = Infinity,
      yMax = -Infinity;
    let zMin = Infinity,
      zMax = -Infinity;
    const verts = meshData.vertices ?? [];
    if (verts.length === 0) return { xMin: 0, xMax: 1, yMin: 0, yMax: 1, zMin: 0, zMax: 1 };
    for (let i = 0; i < verts.length; i += 3) {
      const x = verts[i],
        y = verts[i + 1],
        z = verts[i + 2];
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
    return { xMin, xMax, yMin, yMax, zMin, zMax };
  }, [meshData.vertices]);

  const sizeX = xMax - xMin;
  const sizeY = yMax - yMin;
  const centerX = (xMin + xMax) / 2;
  const centerY = (yMin + yMax) / 2;

  const anchors = useMemo(
    () => loadArrowAnchors(meshData.vertices ?? [], meshData.cells ?? []),
    [meshData.vertices, meshData.cells],
  );

  /* Setas de carga: a base é carregada (σ_zz = –P₀, compressão), então a seta
     vem de BAIXO e aponta para dentro do corpo (+z), com a ponta encostando na
     base — a mesma leitura do diagrama 2-D (`ui/bc-diagram.tsx`). O overlay
     vive dentro do grupo exagerado em Z; os deslocamentos verticais são
     divididos por `zScale` para a seta manter a proporção. */
  const arrowLen = Math.max(sizeX, sizeY, 1e-9) * ARROW_FRACTION;
  const coneLen = arrowLen * 0.34;
  const gap = arrowLen * 0.06;
  const zs = Math.max(zScale, 1e-9);

  const shaftGeo = useMemo(() => {
    const positions = new Float32Array(anchors.length * 6);
    anchors.forEach(([x, y, z], i) => {
      positions.set(
        [x, y, z - (gap + arrowLen) / zs, x, y, z - (gap + coneLen * 0.9) / zs],
        i * 6,
      );
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return g;
  }, [anchors, gap, arrowLen, coneLen, zs]);

  const coneGeo = useMemo(() => {
    // Cone apontando +Z com a ponta na origem local (rotação e translado
    // assados na geometria; a escala 1/zScale vai no objeto).
    const g = new THREE.ConeGeometry(arrowLen * 0.11, coneLen, 14, 1);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -coneLen / 2);
    return g;
  }, [arrowLen, coneLen]);

  // Bottom-face / top-face plane geometry (a 2 % da caixa, não 5 %).
  const planeGeo = useMemo(
    () => new THREE.PlaneGeometry(sizeX * 1.02, sizeY * 1.02),
    [sizeX, sizeY],
  );
  const planeEdgesGeo = useMemo(() => new THREE.EdgesGeometry(planeGeo), [planeGeo]);

  /* Descarte explícito das geometrias do overlay.
     Elas são montadas como props/`<primitive>`, e o React Three Fiber NUNCA
     descarta primitives ("their state may be kept outside of React").
     Enquanto o `<Canvas>` desmontava a cada troca de rota, o
     `forceContextLoss()` do desmonte limpava tudo; com o palco persistente do
     `ControlRoom` o canvas nunca desmonta, então cada troca de simulação
     vazaria buffers WebGL pela vida inteira da aba. */
  useEffect(() => () => shaftGeo.dispose(), [shaftGeo]);
  useEffect(() => () => coneGeo.dispose(), [coneGeo]);
  useEffect(() => {
    return () => {
      planeGeo.dispose();
      planeEdgesGeo.dispose();
    };
  }, [planeGeo, planeEdgesGeo]);

  const axisLen = Math.max(sizeX, sizeY, zMax - zMin) * 0.6 + 0.3;

  return (
    <group>
      {/* ---- Bottom face: z=zMin drained surface (teal) ----
          Preenchimento em fila OPACA (transparent=false) com mistura aditiva,
          desenhado ANTES da malha (renderOrder −1) e sem escrever depth: a
          malha opaca pinta por cima e o véu só aparece onde NÃO há dado. Um
          véu translúcido comum, desenhado depois, tingia a superfície vista
          através dele (medido: o topo roxo do Turbo virava grená sob o plano
          vermelho do topo). */}
      <mesh position={[centerX, centerY, zMin]} geometry={planeGeo} renderOrder={-1}>
        <meshBasicMaterial
          color={BC_DRAINED}
          transparent={false}
          blending={THREE.AdditiveBlending}
          opacity={BC_FILL_OPACITY}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments position={[centerX, centerY, zMin]} geometry={planeEdgesGeo}>
        <lineBasicMaterial color={BC_DRAINED} opacity={BC_OUTLINE_OPACITY} transparent depthWrite={false} />
      </lineSegments>

      {/* Load arrows under the loaded base, pointing into the body */}
      {anchors.length > 0 && (
        <lineSegments geometry={shaftGeo}>
          <lineBasicMaterial color={LOAD_AMBER} transparent opacity={0.8} depthWrite={false} />
        </lineSegments>
      )}
      {anchors.map(([x, y, z], i) => (
        <mesh
          key={i}
          geometry={coneGeo}
          position={[x, y, z - gap / zs]}
          scale={[1, 1, 1 / zs]}
        >
          <meshBasicMaterial color={LOAD_AMBER} transparent opacity={0.9} />
        </mesh>
      ))}

      {/* Bottom face label */}
      {showLabels && <BCLabel
        position={[centerX, yMax + sizeY * 0.15, zMin]}
        lines={["\u03C3_zz = \u2013P\u2080 (compression)", "p = 0 (drained)"]}
        borderColor={BC_DRAINED}
      />}

      {/* ---- Top face: z=H fixed surface (red) — mesmo véu que nunca cobre dado ---- */}
      <mesh position={[centerX, centerY, zMax]} geometry={planeGeo} renderOrder={-1}>
        <meshBasicMaterial
          color={BC_FIXED}
          transparent={false}
          blending={THREE.AdditiveBlending}
          opacity={BC_FILL_OPACITY}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments position={[centerX, centerY, zMax]} geometry={planeEdgesGeo}>
        <lineBasicMaterial color={BC_FIXED} opacity={BC_OUTLINE_OPACITY} transparent depthWrite={false} />
      </lineSegments>

      {/* Top face label */}
      {showLabels && <BCLabel
        position={[centerX, yMax + sizeY * 0.15, zMax]}
        lines={["Fixed (u = 0)"]}
        borderColor={BC_FIXED}
      />}

      {/* The orientation widget already labels X/Y/Z in the lower-right
          corner. Route viewers keep the model unobstructed; standalone scene
          consumers can still request these labels explicitly. */}
      {showAxisLabels && <>
        <AxisLabel position={[axisLen + 0.15, 0, 0]} label="X" color={AXIS_TRIAD[0]} />
        <AxisLabel position={[0, axisLen + 0.15, 0]} label="Y" color={AXIS_TRIAD[1]} />
        <AxisLabel position={[0, 0, axisLen + 0.15]} label="Z" color={AXIS_TRIAD[2]} />
      </>}
    </group>
  );
}

/* ── Grade de referência ──────────────────────────────────────────────────
 * Linhas neutras com esmaecimento radial (alfa por vértice): a grade dá chão
 * e escala sem desenhar uma borda dura no meio do quadro. Cada linha é
 * subdividida para o alfa variar ao longo dela. */

const GRID_SEGMENTS = 32;
const GRID_RGB = 0.34; /* cinza neutro (linear) */
const GRID_ALPHA_MINOR = 0.2;
const GRID_ALPHA_MAJOR = 0.38;

/** Alfa radial da grade (1 no centro → 0 na borda), `r` normalizado 0–1. */
export function gridFade(r: number): number {
  return 1 - smoothstep(0.2, 1, Math.max(0, r));
}

export function buildReferenceGrid(
  extent: number,
  divisions: number,
  majorEvery = 4,
): THREE.BufferGeometry {
  const lines = divisions + 1;
  const vertsPerLine = GRID_SEGMENTS * 2;
  const total = lines * 2 * vertsPerLine;
  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 4);
  const half = extent / 2;
  let v = 0;
  const put = (x: number, y: number, major: boolean) => {
    const a = gridFade(Math.hypot(x, y) / half) * (major ? GRID_ALPHA_MAJOR : GRID_ALPHA_MINOR);
    positions[3 * v] = x;
    positions[3 * v + 1] = y;
    positions[3 * v + 2] = 0;
    colors[4 * v] = GRID_RGB;
    colors[4 * v + 1] = GRID_RGB;
    colors[4 * v + 2] = GRID_RGB;
    colors[4 * v + 3] = a;
    v++;
  };
  for (let axis = 0; axis < 2; axis++) {
    for (let i = 0; i < lines; i++) {
      const c = -half + (extent * i) / divisions;
      const major = (i - divisions / 2) % majorEvery === 0;
      for (let s = 0; s < GRID_SEGMENTS; s++) {
        const t0 = -half + (extent * s) / GRID_SEGMENTS;
        const t1 = -half + (extent * (s + 1)) / GRID_SEGMENTS;
        if (axis === 0) {
          put(c, t0, major);
          put(c, t1, major);
        } else {
          put(t0, c, major);
          put(t1, c, major);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.BufferAttribute(colors, 4));
  return g;
}

/** Grade de referência horizontal (plano XY, mundo Z-up) com fade radial. */
export function ReferenceGrid({
  center,
  z,
  extent,
  divisions = 24,
}: {
  center: [number, number];
  z: number;
  extent: number;
  divisions?: number;
}) {
  const geometry = useMemo(
    () => buildReferenceGrid(Math.max(extent, 1e-6), divisions),
    [extent, divisions],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} position={[center[0], center[1], z]} renderOrder={-2}>
      <lineBasicMaterial vertexColors transparent depthWrite={false} />
    </lineSegments>
  );
}

/* ── Enquadramento ─────────────────────────────────────────────────────────
 * Direção de vista (mundo Z-up): azimute levemente fora dos 45° e elevação
 * de ~25°, próxima à do herói — mostra o topo e as paredes laterais sem
 * achatar o reservatório. */
export const VIEW_DIRECTION: readonly [number, number, number] = [1, -0.8, 0.62];
/** Fração da meia-altura/meia-largura do viewport que a caixa pode ocupar. */
export const FRAME_FILL = 0.86;

/**
 * Distância câmera→centro para que os 8 cantos da caixa `size` caibam no
 * frustum (perspectiva exata, não a esfera envolvente — que deixava um
 * reservatório achatado pequeno no meio do quadro).
 */
export function framingDistance(
  size: readonly [number, number, number],
  dir: readonly [number, number, number],
  vFovDeg: number,
  aspect: number,
  fill = FRAME_FILL,
): number {
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const d = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
  // right = forward × up, forward = −d, up = +Z
  let rx = -d[1], ry = d[0];
  const rl = Math.hypot(rx, ry) || 1;
  rx /= rl;
  ry /= rl;
  // camera up = right × forward
  const upx = -ry * d[2];
  const upy = rx * d[2];
  const upz = -rx * d[1] + ry * d[0];
  const tanV = Math.tan((vFovDeg * Math.PI) / 360) * fill;
  const tanH = tanV * Math.max(aspect, 1e-6);
  let dist = 0;
  for (const sx of [-0.5, 0.5]) {
    for (const sy of [-0.5, 0.5]) {
      for (const sz of [-0.5, 0.5]) {
        const ox = sx * size[0], oy = sy * size[1], oz = sz * size[2];
        const x = ox * rx + oy * ry;
        const y = ox * upx + oy * upy + oz * upz;
        const toward = ox * d[0] + oy * d[1] + oz * d[2];
        dist = Math.max(dist, toward + Math.abs(x) / tanH, toward + Math.abs(y) / tanV);
      }
    }
  }
  return Math.max(dist, 1e-3);
}

/**
 * Frames the camera on the mesh bounding box and keeps the near/far clipping
 * planes adapted to the camera distance every frame. This fixes large
 * geometries getting clipped ("disappearing") when zooming in or out: the
 * frustum always brackets the geometry instead of using fixed 0.1/1000 planes.
 */
function CameraRig({ bounds, fitKey }: { bounds: Bounds | null; fitKey: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const viewportSize = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as unknown as ControlsLike;

  // Target camera position/look-at we ease toward (instead of snapping). The
  // OrbitControls target is the physical thing we animate; the camera position
  // follows so the framing move reads as a smooth dolly, not a cut.
  const desiredPos = useRef<THREE.Vector3 | null>(null);
  const desiredTarget = useRef<THREE.Vector3 | null>(null);
  const reducedMotion = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion.current = mq.matches;
    const onChange = () => {
      reducedMotion.current = mq.matches;
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  // Compute the framing target whenever the mesh changes or the user clicks
  // "Fit model". prefers-reduced-motion snaps immediately; otherwise useFrame
  // eases toward the stored target over ~600ms.
  useEffect(() => {
    if (!bounds) return;
    const { center, radius, size } = bounds;
    const r = Math.max(radius, 1e-3);

    const aspect = viewportSize.width / Math.max(1, viewportSize.height);
    const dist = framingDistance(size, VIEW_DIRECTION, camera.fov, aspect);

    const dir = new THREE.Vector3(...VIEW_DIRECTION).normalize();
    const pos = new THREE.Vector3(
      center[0] + dir.x * dist,
      center[1] + dir.y * dist,
      center[2] + dir.z * dist,
    );
    const target = new THREE.Vector3(center[0], center[1], center[2]);

    camera.near = Math.max(r * 0.01, dist - r * 2);
    camera.far = dist + r * 4;
    camera.updateProjectionMatrix();

    if (reducedMotion.current) {
      camera.position.copy(pos);
      if (controls) {
        controls.target.copy(target);
        controls.update();
      } else {
        camera.lookAt(target);
      }
      desiredPos.current = null;
      desiredTarget.current = null;
    } else {
      desiredPos.current = pos;
      desiredTarget.current = target;
    }
  }, [bounds, fitKey, camera, controls, viewportSize.width, viewportSize.height]);

  // Ease the camera toward the framing target with an exponential-decay lerp
  // (frame-rate independent). Converges then releases control back to the user.
  useFrame((_, delta) => {
    if (desiredPos.current && desiredTarget.current) {
      const k = 1 - Math.exp(-6 * Math.min(delta, 0.1));
      camera.position.lerp(desiredPos.current, k);
      if (controls) {
        controls.target.lerp(desiredTarget.current, k);
        controls.update();
      } else {
        camera.lookAt(desiredTarget.current);
      }
      const settled =
        camera.position.distanceTo(desiredPos.current) < 1e-3 &&
        (!controls ||
          controls.target.distanceTo(desiredTarget.current) < 1e-3);
      if (settled) {
        camera.position.copy(desiredPos.current);
        if (controls) {
          controls.target.copy(desiredTarget.current);
          controls.update();
        }
        desiredPos.current = null;
        desiredTarget.current = null;
      }
    }

    if (!bounds) return;
    const r = Math.max(bounds.radius, 1e-3);
    const tx = controls?.target.x ?? bounds.center[0];
    const ty = controls?.target.y ?? bounds.center[1];
    const tz = controls?.target.z ?? bounds.center[2];
    const d = Math.hypot(
      camera.position.x - tx,
      camera.position.y - ty,
      camera.position.z - tz,
    );
    const near = Math.max(r * 0.001, d - r * 2.5);
    const far = d + r * 2.5;
    if (
      Math.abs(camera.near - near) > near * 0.05 ||
      Math.abs(camera.far - far) > far * 0.05
    ) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  });

  return null;
}

/** Props de `VtkScene` — exatamente os valores que os filhos do antigo
 *  `<Canvas>` já consumiam; nenhum tipo novo, nenhuma prop nova. */
export interface VtkSceneProps {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  onFrameRendered?: () => void;
  showWireframe: boolean;
  showBoundaryLabels?: boolean;
  showAxisLabels?: boolean;
  showXray: boolean;
  clippingPlanes: THREE.Plane[] | null;
  zScale: number;
  scaledBounds: Bounds | null;
  fitKey: number;
}

/**
 * Conteúdo da cena 3D — malha, overlay de condições de contorno, rig de
 * câmera, controles de órbita, grade de referência e gizmo de eixos.
 *
 * As LUZES não moram mais aqui: o palco (`FieldStage`) monta um único
 * `<Environment>` + luzes diretas no `<Canvas>` persistente, compartilhado
 * pela cena ociosa e por esta — trocar de simulação não regera o ambiente.
 */
export function VtkScene({
  showBoundaryLabels = true,
  showAxisLabels = true,
  meshData,
  activeField,
  currentStepIndex,
  onFrameRendered,
  showWireframe,
  showXray,
  clippingPlanes,
  zScale,
  scaledBounds,
  fitKey,
}: VtkSceneProps) {
  const lateral = scaledBounds
    ? Math.max(scaledBounds.size[0], scaledBounds.size[1], 1e-3)
    : 1;
  return (
    <>
      {/* Z exaggeration applies to the whole scene (mesh + BC overlay) —
          visualization only; field values and physics are untouched. */}
      <group scale={[1, 1, zScale]}>
        <SimulationMesh
          meshData={meshData}
          activeField={activeField}
          currentStepIndex={currentStepIndex}
          onFrameRendered={onFrameRendered}
          showWireframe={showWireframe}
          showXray={showXray}
          clippingPlanes={clippingPlanes}
          zScale={zScale}
        />
        <BoundaryConditionOverlay
          meshData={meshData}
          zScale={zScale}
          showLabels={showBoundaryLabels}
          showAxisLabels={showAxisLabels}
        />
      </group>
      <CameraRig bounds={scaledBounds} fitKey={fitKey} />
      <OrbitControls makeDefault enableDamping dampingFactor={0.1} />
      {scaledBounds && (
        <ReferenceGrid
          center={[scaledBounds.center[0], scaledBounds.center[1]]}
          // Abaixo das setas de carga (que ficam sob a base, em escala real).
          z={scaledBounds.min[2] - lateral * ARROW_FRACTION * 1.35}
          extent={lateral * 2.6}
        />
      )}
      {/* Orientation triad (replaces the raw axesHelper): clicking a face
          snaps the camera to that orthographic view. Colours match the
          HTML AxisLabel triad (X red, Y green, Z blue). */}
      <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
        <GizmoViewport
          axisColors={[AXIS_TRIAD[0], AXIS_TRIAD[1], AXIS_TRIAD[2]]}
          labelColor={AXIS_LABEL_COLOR}
        />
      </GizmoHelper>
    </>
  );
}
