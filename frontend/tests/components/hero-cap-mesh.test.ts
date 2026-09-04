import { describe, it, expect } from "vitest";
import { ShapeUtils, Vector2 } from "three";

import {
  CAP_CLEARANCE,
  CAP_SPACING,
  aspectRatio,
  buildCapMesh,
  delaunay,
  densifyContour,
  distanceToBoundary,
  pointInPolygon,
  radiusRatio,
  signedArea,
  type Point,
} from "@/components/hero/cap-mesh";
import { MARK_POINTS } from "@/lib/mark-silhouette";

/**
 * A tampa da marca, que era um leque e virou grade.
 *
 * O número que este arquivo defende é a **qualidade** dos triângulos, medida em
 * `R/2r` (raio circunscrito sobre o dobro do inscrito; 1 é equilátero). Ela não
 * é preciosismo: a etapa (c) da abertura existe para o dono ler *a mesma malha
 * ganhando volume*, e o campo é uma grade regular. Um leque de triângulos
 * compridos não se parece com uma grade, e a fusão perde a frase que a
 * justifica.
 */

const CONTORNO = (
  signedArea(MARK_POINTS as ReadonlyArray<Point>) < 0
    ? [...MARK_POINTS].reverse()
    : [...MARK_POINTS]
) as Point[];

/** Limite acordado na re-revisão. */
const LIMITE = 4;

function qualidade(pts: ReadonlyArray<Point>, tris: ReadonlyArray<readonly [number, number, number]>) {
  const rr: number[] = [];
  const ar: number[] = [];
  for (const [a, b, c] of tris) {
    rr.push(radiusRatio(pts[a], pts[b], pts[c]));
    ar.push(aspectRatio(pts[a], pts[b], pts[c]));
  }
  rr.sort((x, y) => x - y);
  ar.sort((x, y) => x - y);
  const q = (v: number[], p: number) => v[Math.min(v.length - 1, Math.floor(v.length * p))];
  return {
    n: rr.length,
    rrMediana: q(rr, 0.5),
    rrP90: q(rr, 0.9),
    rrMax: rr[rr.length - 1],
    acimaDoLimite: rr.filter((v) => v > LIMITE).length,
    arMax: ar[ar.length - 1],
  };
}

describe("malha da tampa da marca", () => {
  const malha = buildCapMesh(CONTORNO);
  const medida = qualidade(malha.points, malha.triangles);

  it("controle: o leque que ela substitui É ruim, e pela mesma régua", () => {
    // Sem este caso, o limite de 4 poderia ser frouxo o bastante para que o
    // leque antigo também passasse — e o teste não estaria medindo nada.
    const forma = CONTORNO.map(([x, y]) => new Vector2(x, y));
    const leque = ShapeUtils.triangulateShape(forma, []) as Array<
      [number, number, number]
    >;
    const antes = qualidade(CONTORNO, leque);

    expect(antes.n).toBe(19);
    expect(antes.rrMax).toBeGreaterThan(10);
    expect(antes.acimaDoLimite).toBeGreaterThanOrEqual(7);
    expect(antes.arMax).toBeGreaterThan(15);
  });

  it("nenhum triângulo passa de `R/2r` = 4", () => {
    expect(medida.acimaDoLimite).toBe(0);
    expect(medida.rrMax).toBeLessThan(LIMITE);
    // E a distribuição é de grade, não de leque: a mediana encosta no
    // equilátero.
    expect(medida.rrMediana).toBeLessThan(1.1);
    expect(medida.rrP90).toBeLessThan(1.5);
  });

  it("nenhum triângulo passa de 4 na razão entre o maior e o menor lado", () => {
    expect(medida.arMax).toBeLessThan(LIMITE);
  });

  it("todo vértice de `MARK_POINTS` continua presente", () => {
    // É o que garante que a silhueta em cena seja a silhueta da marca, e não
    // uma aproximação: subdividir não pode arredondar canto nenhum.
    const chaves = new Set(malha.points.map(([x, y]) => `${x.toFixed(6)}|${y.toFixed(6)}`));
    for (const [x, y] of MARK_POINTS) {
      expect(chaves.has(`${x.toFixed(6)}|${y.toFixed(6)}`), `(${x}, ${y})`).toBe(true);
    }
  });

  it("a área triangulada é a área do polígono", () => {
    // Prova de que a malha cobre o interior inteiro e não invade o exterior:
    // buracos deixariam a soma menor, triângulos fora deixariam maior.
    let soma = 0;
    for (const [ia, ib, ic] of malha.triangles) {
      const a = malha.points[ia];
      const b = malha.points[ib];
      const c = malha.points[ic];
      soma += ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    }
    expect(soma).toBeCloseTo(signedArea(CONTORNO), 6);
  });

  it("todo triângulo sai anti-horário", () => {
    for (const [ia, ib, ic] of malha.triangles) {
      const a = malha.points[ia];
      const b = malha.points[ib];
      const c = malha.points[ic];
      const cruz = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      expect(cruz).toBeGreaterThan(0);
    }
  });

  it("o custo é de centenas de triângulos, não de milhares", () => {
    // O argumento de custo da rodada anterior estava errado, mas o número
    // continua valendo a pena travar: o campo põe dezenas de milhares.
    expect(medida.n).toBeGreaterThan(200);
    expect(medida.n).toBeLessThan(900);
  });

  describe("as peças", () => {
    it("`pointInPolygon` acerta dentro, fora e o exterior do vão", () => {
      const quadrado: Point[] = [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ];
      expect(pointInPolygon(2, 2, quadrado)).toBe(true);
      expect(pointInPolygon(5, 2, quadrado)).toBe(false);
      expect(pointInPolygon(-1, 2, quadrado)).toBe(false);
      // Um "C": o ponto no vão está dentro do retângulo envolvente e fora do
      // polígono. É o caso que um teste de caixa envolvente passaria errado.
      const cee: Point[] = [
        [0, 0],
        [4, 0],
        [4, 1],
        [1, 1],
        [1, 3],
        [4, 3],
        [4, 4],
        [0, 4],
      ];
      expect(pointInPolygon(3, 2, cee)).toBe(false);
      expect(pointInPolygon(0.5, 2, cee)).toBe(true);
    });

    it("`distanceToBoundary` mede até a aresta, não até o vértice", () => {
      const quadrado: Point[] = [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ];
      expect(distanceToBoundary(5, 5, quadrado)).toBeCloseTo(5, 9);
      expect(distanceToBoundary(1, 5, quadrado)).toBeCloseTo(1, 9);
      // No vértice, zero.
      expect(distanceToBoundary(0, 0, quadrado)).toBeCloseTo(0, 9);
    });

    it("`densifyContour` quebra as arestas longas e preserva as curtas", () => {
      const linha: Point[] = [
        [0, 0],
        [10, 0],
        [10, 1],
      ];
      const denso = densifyContour(linha, 2.5);
      // Toda aresta do resultado tem no máximo o passo pedido.
      for (let i = 0; i < denso.length; i += 1) {
        const a = denso[i];
        const b = denso[(i + 1) % denso.length];
        expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThanOrEqual(2.5 + 1e-9);
      }
      // E os originais continuam lá.
      for (const [x, y] of linha) {
        expect(denso.some(([u, v]) => u === x && v === y)).toBe(true);
      }
    });

    it("`delaunay` de um quadrado dá dois triângulos, e nenhum é degenerado", () => {
      const quadrado: Point[] = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      const tris = delaunay(quadrado);
      expect(tris).toHaveLength(2);
      for (const [a, b, c] of tris) {
        expect(radiusRatio(quadrado[a], quadrado[b], quadrado[c])).toBeLessThan(1.3);
      }
    });

    it("`delaunay` devolve vazio com menos de três pontos", () => {
      expect(delaunay([])).toEqual([]);
      expect(delaunay([[0, 0]])).toEqual([]);
      expect(delaunay([[0, 0], [1, 1]])).toEqual([]);
    });

    it("controle: a folga de borda é o que evita as lascas", () => {
      // Com folga zero, pontos de rede colam na borda e reaparecem triângulos
      // ruins. É a prova de que o parâmetro faz o trabalho que o comentário
      // dele diz — e de que o valor escolhido não é decorativo.
      const semFolga = buildCapMesh(CONTORNO, { clearance: 0 });
      const comFolga = buildCapMesh(CONTORNO, { clearance: CAP_CLEARANCE });
      const a = qualidade(semFolga.points, semFolga.triangles);
      const b = qualidade(comFolga.points, comFolga.triangles);
      expect(a.rrMax).toBeGreaterThan(b.rrMax);
      expect(b.rrMax).toBeLessThan(LIMITE);
    });

    it("o passo padrão é o que o módulo usa quando ninguém pede outro", () => {
      const padrao = buildCapMesh(CONTORNO);
      const explicito = buildCapMesh(CONTORNO, {
        spacing: CAP_SPACING,
        clearance: CAP_CLEARANCE,
      });
      expect(padrao.triangles.length).toBe(explicito.triangles.length);
      expect(padrao.boundaryCount).toBe(explicito.boundaryCount);
    });

    it("polígono degenerado devolve malha vazia, e não lança", () => {
      expect(buildCapMesh([[0, 0], [1, 1]])).toEqual({
        points: [],
        triangles: [],
        boundaryCount: 0,
      });
    });
  });
});
