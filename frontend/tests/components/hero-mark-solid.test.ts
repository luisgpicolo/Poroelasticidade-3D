import { describe, it, expect } from "vitest";

import {
  buildMarkSolid,
  createMarkSolidGeometry,
  signedArea,
} from "@/components/hero/mark-solid";
import {
  MARK_DEPTH,
  MARK_POINTS,
  MARK_TURBO_RANGE,
} from "@/lib/mark-silhouette";
import { NORMALIZED_SPAN, buildVolveMesh } from "@/components/hero/volve-geometry";
import volve from "@/lib/reservoir-grids/volve.json";

/**
 * A marca virou sólido dentro do palco.
 *
 * O que estes casos protegem: o ícone e o campo têm de ocupar o MESMO lugar e o
 * MESMO tamanho em cena, senão a fusão entre os dois é um salto de escala
 * disfarçado de transição. E a silhueta tem de ser a de `MARK_POINTS`, não uma
 * aproximação — a marca é dado.
 */
describe("sólido da marca", () => {
  const solido = buildMarkSolid();

  it("controle: `signedArea` distingue os dois sentidos do contorno", () => {
    // Sem este caso, a normalização de sentido dentro de `buildMarkSolid`
    // poderia estar invertida e ninguém veria — o `triangulateShape` do three
    // devolve ZERO triângulos com o sentido errado, calado.
    const quadrado: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    expect(signedArea(quadrado)).toBeCloseTo(1, 9);
    expect(signedArea([...quadrado].reverse())).toBeCloseTo(-1, 9);
  });

  it("gera um sólido fechado, não vazio, sem `NaN`", () => {
    expect(solido.triangleCount).toBeGreaterThan(0);
    expect(solido.positions.length).toBe(solido.triangleCount * 9);
    expect(solido.barycentric.length).toBe(solido.triangleCount * 9);
    expect(solido.depth.length).toBe(solido.triangleCount * 3);

    let naoFinitos = 0;
    for (const v of solido.positions) if (!Number.isFinite(v)) naoFinitos += 1;
    expect(naoFinitos).toBe(0);
  });

  it("tem topo, base e uma parede por aresta do contorno", () => {
    // 21 vértices → 19 triângulos por face de tampa (n − 2), ×2 tampas,
    // + 2 triângulos por aresta lateral, ×21 arestas.
    const n = MARK_POINTS.length;
    expect(n).toBe(21);
    const esperado = (n - 2) * 2 + n * 2;
    expect(solido.triangleCount).toBe(esperado);
  });

  it("ocupa o mesmo vão horizontal do campo — é o que faz a fusão não saltar", () => {
    const campo = buildVolveMesh(volve, { zExaggeration: 1 });
    const vaoCampo = Math.max(
      campo.bounds.max[0] - campo.bounds.min[0],
      campo.bounds.max[2] - campo.bounds.min[2],
    );
    const vaoMarca = Math.max(
      solido.bounds.max[0] - solido.bounds.min[0],
      solido.bounds.max[2] - solido.bounds.min[2],
    );
    expect(vaoCampo).toBeCloseTo(NORMALIZED_SPAN, 6);
    expect(vaoMarca).toBeCloseTo(NORMALIZED_SPAN, 6);
  });

  it("está centrado na origem, como o campo", () => {
    for (const eixo of [0, 1, 2] as const) {
      const centro = (solido.bounds.min[eixo] + solido.bounds.max[eixo]) / 2;
      expect(Math.abs(centro)).toBeLessThan(1e-6);
    }
  });

  it("a espessura em cena vem de `MARK_DEPTH`, e o bloco é achatado como o campo", () => {
    const altura = solido.bounds.max[1] - solido.bounds.min[1];
    const vao = solido.bounds.max[0] - solido.bounds.min[0];
    // A escala é a mesma nos três eixos, então a razão espessura/vão do sólido
    // tem de ser a razão MARK_DEPTH/largura do contorno em viewBox.
    let minX = Infinity;
    let maxX = -Infinity;
    for (const [x] of MARK_POINTS) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    expect(altura / vao).toBeCloseTo(MARK_DEPTH / (maxX - minX), 6);

    // E o resultado é um bloco achatado, não um cubo: a leitura de "lasca de
    // reservatório" depende disso.
    expect(altura).toBeLessThan(vao / 3);
  });

  it("a rampa Turbo é a mesma do ícone SVG", () => {
    let min = Infinity;
    let max = -Infinity;
    for (const d of solido.depth) {
      if (d < min) min = d;
      if (d > max) max = d;
    }
    expect(min).toBeCloseTo(MARK_TURBO_RANGE.from, 6);
    expect(max).toBeCloseTo(MARK_TURBO_RANGE.to, 6);
  });

  it("a silhueta em cena é a de `MARK_POINTS` — todo vértice do contorno aparece", () => {
    // Prova de que é o MESMO contorno, não uma aproximação: cada ponto do
    // `MARK_POINTS`, levado pela mesma transformação, tem de existir entre as
    // posições emitidas.
    let minX = Infinity;
    let maxX = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const [x, v] of MARK_POINTS) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const cx = (minX + maxX) / 2;
    const cz = (minV + maxV) / 2;
    const escala = NORMALIZED_SPAN / Math.max(maxX - minX, maxV - minV);

    const emitidos = new Set<string>();
    for (let i = 0; i < solido.positions.length; i += 3) {
      emitidos.add(
        `${solido.positions[i].toFixed(4)}|${solido.positions[i + 2].toFixed(4)}`,
      );
    }

    for (const [x, v] of MARK_POINTS) {
      const chave = `${((x - cx) * escala).toFixed(4)}|${((v - cz) * escala).toFixed(4)}`;
      expect(emitidos.has(chave), `vértice (${x}, ${v})`).toBe(true);
    }
  });

  it("polígono degenerado devolve sólido vazio, e não lança", () => {
    const vazio = buildMarkSolid([[0, 0], [1, 1]]);
    expect(vazio.triangleCount).toBe(0);
    expect(vazio.positions.length).toBe(0);
  });

  it("a geometria carrega os três atributos que o material do campo espera", () => {
    // Nomes divergentes não quebram a compilação do shader: o atributo chega
    // zerado e a marca sai preta. Por isso a asserção é sobre os nomes.
    const g = createMarkSolidGeometry(solido);
    expect(g.getAttribute("position").itemSize).toBe(3);
    expect(g.getAttribute("aBarycentric").itemSize).toBe(3);
    expect(g.getAttribute("aDepth").itemSize).toBe(1);
    expect(g.index).toBeNull(); // não indexada → normais por face
    expect(g.getAttribute("normal")).toBeDefined();
    g.dispose();
  });
});
