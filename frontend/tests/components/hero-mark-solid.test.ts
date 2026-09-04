import { describe, it, expect } from "vitest";

import {
  MARK_SOLID_DEPTH,
  buildMarkSolid,
  createMarkSolidGeometry,
  signedArea,
} from "@/components/hero/mark-solid";
import { aspectRatio, radiusRatio, type Point } from "@/components/hero/cap-mesh";
import { MARK_DEPTH, MARK_POINTS } from "@/lib/mark-silhouette";
import { NORMALIZED_SPAN, buildVolveMesh } from "@/components/hero/volve-geometry";
import volve from "@/lib/reservoir-grids/volve.json";

/**
 * A marca virou sólido dentro do palco.
 *
 * O que estes casos protegem: o ícone e o campo têm de ocupar o MESMO lugar, o
 * MESMO tamanho e ter malhas parecidas, senão a fusão entre os dois é um salto
 * disfarçado de transição. E a silhueta tem de ser a de `MARK_POINTS`, não uma
 * aproximação — a marca é dado.
 */
describe("sólido da marca", () => {
  const solido = buildMarkSolid();

  /** Triângulos do sólido, em 3D, como ternas de pontos. */
  const triangulos3d = (dados: typeof solido) => {
    const saida: Array<[number[], number[], number[]]> = [];
    for (let t = 0; t < dados.triangleCount; t += 1) {
      const p = (k: number) => [
        dados.positions[(t * 3 + k) * 3],
        dados.positions[(t * 3 + k) * 3 + 1],
        dados.positions[(t * 3 + k) * 3 + 2],
      ];
      saida.push([p(0), p(1), p(2)]);
    }
    return saida;
  };

  it("controle: `signedArea` distingue os dois sentidos do contorno", () => {
    const quadrado: Point[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    expect(signedArea(quadrado)).toBeCloseTo(1, 9);
    expect(signedArea([...quadrado].reverse())).toBeCloseTo(-1, 9);
  });

  it("a guarda de sentido é EXERCITADA: contorno horário produz o mesmo sólido", () => {
    // A mutação que a re-revisão encontrou: remover a guarda passava 10/10,
    // porque `MARK_POINTS` já é anti-horário (área +227,99) e nenhum caso
    // alimentava o sentido contrário. Este caso alimenta.
    expect(signedArea(MARK_POINTS as ReadonlyArray<Point>)).toBeGreaterThan(0);

    const horario = buildMarkSolid([...MARK_POINTS].reverse() as Point[]);
    expect(horario.triangleCount).toBe(solido.triangleCount);

    // Mesmo sólido, vértice a vértice: sem a guarda, as tampas saem com a
    // normal invertida e as paredes viradas para dentro — o objeto renderiza
    // pelo avesso, sem erro nenhum no console.
    expect(horario.positions.length).toBe(solido.positions.length);
    let maiorDesvio = 0;
    for (let i = 0; i < solido.positions.length; i += 1) {
      const d = Math.abs(horario.positions[i] - solido.positions[i]);
      if (d > maiorDesvio) maiorDesvio = d;
    }
    expect(maiorDesvio).toBeLessThan(1e-6);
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

  it("a malha inteira é de grade: nenhum triângulo passa de `R/2r` = 4", () => {
    // Vale para tampas E paredes. As paredes são divididas em degraus da
    // altura do passo da tampa justamente por isto: uma faixa inteira de 4,8
    // de altura por 0,52 de largura no degrau mais estreito da silhueta seria
    // nove por um.
    let piorRR = 0;
    let piorAR = 0;
    let acima = 0;
    for (const [a, b, c] of triangulos3d(solido)) {
      // Cada triângulo é plano; medir em 2D no plano dele dá o mesmo número
      // que medir em 3D, e `radiusRatio` já é invariante a rotação — basta
      // projetar nos dois eixos de maior variação.
      const rr = radiusRatio3d(a, b, c);
      const ar = aspectRatio3d(a, b, c);
      if (rr > piorRR) piorRR = rr;
      if (ar > piorAR) piorAR = ar;
      if (rr > 4) acima += 1;
    }
    expect(acima).toBe(0);
    expect(piorRR).toBeLessThan(4);
    expect(piorAR).toBeLessThan(4);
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

  it("a espessura é a do ÍCONE: duas camadas, não uma", () => {
    // O SVG empilha `MARK_DEPTH` e `2 × MARK_DEPTH`, então o bloco aparente
    // dele mede `2 × MARK_DEPTH` sobre a altura da silhueta. Extrudar uma
    // camada só dava metade da leitura: a marca sólida saía placa, o ícone
    // continuava bloco.
    expect(MARK_SOLID_DEPTH).toBe(2 * MARK_DEPTH);

    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of MARK_POINTS) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const alturaSilhueta = maxY - minY;
    const proporcaoDoIcone = (2 * MARK_DEPTH) / alturaSilhueta;

    const altura = solido.bounds.max[1] - solido.bounds.min[1];
    const profundidade = solido.bounds.max[2] - solido.bounds.min[2];
    expect(altura / profundidade).toBeCloseTo(proporcaoDoIcone, 6);
    expect(proporcaoDoIcone).toBeGreaterThan(0.33);
    expect(proporcaoDoIcone).toBeLessThan(0.35);

    // E continua um bloco achatado, não um cubo.
    const vao = solido.bounds.max[0] - solido.bounds.min[0];
    expect(altura).toBeLessThan(vao / 3);
  });

  it("a rampa Turbo é a mesma do ícone SVG", () => {
    let min = Infinity;
    let max = -Infinity;
    for (const d of solido.depth) {
      if (d < min) min = d;
      if (d > max) max = d;
    }
    // A rampa vai de ponta a ponta da faixa do ícone; os extremos são
    // atingidos nos vértices mais raso e mais profundo do contorno.
    expect(min).toBeCloseTo(0.32, 6);
    expect(max).toBeCloseTo(0.86, 6);
  });

  it("a silhueta em cena é a de `MARK_POINTS` — todo vértice do contorno aparece", () => {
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
    const vazio = buildMarkSolid([
      [0, 0],
      [1, 1],
    ]);
    expect(vazio.triangleCount).toBe(0);
    expect(vazio.positions.length).toBe(0);
  });

  it("a geometria carrega os três atributos que o material do campo espera", () => {
    const g = createMarkSolidGeometry(solido);
    expect(g.getAttribute("position").itemSize).toBe(3);
    expect(g.getAttribute("aBarycentric").itemSize).toBe(3);
    expect(g.getAttribute("aDepth").itemSize).toBe(1);
    expect(g.index).toBeNull(); // não indexada → normais por face
    expect(g.getAttribute("normal")).toBeDefined();
    g.dispose();
  });
});

/* ── Qualidade em 3D ──────────────────────────────────────────────────────
 * Um triângulo é plano por definição, então basta uma base ortonormal do plano
 * dele para reduzir a medida ao caso 2D que `cap-mesh` já implementa. */

function base2d(a: number[], b: number[], c: number[]): [Point, Point, Point] {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const lu = Math.hypot(u[0], u[1], u[2]);
  if (lu === 0) return [[0, 0], [0, 0], [0, 0]];
  const e1 = [u[0] / lu, u[1] / lu, u[2] / lu];
  const dot = w[0] * e1[0] + w[1] * e1[1] + w[2] * e1[2];
  const v = [w[0] - dot * e1[0], w[1] - dot * e1[1], w[2] - dot * e1[2]];
  const lv = Math.hypot(v[0], v[1], v[2]);
  return [
    [0, 0],
    [lu, 0],
    [dot, lv],
  ];
}

function radiusRatio3d(a: number[], b: number[], c: number[]): number {
  const [p, q, r] = base2d(a, b, c);
  return radiusRatio(p, q, r);
}

function aspectRatio3d(a: number[], b: number[], c: number[]): number {
  const [p, q, r] = base2d(a, b, c);
  return aspectRatio(p, q, r);
}
