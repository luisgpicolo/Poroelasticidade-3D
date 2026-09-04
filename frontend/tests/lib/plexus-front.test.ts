/**
 * Casos de controle da frente que percorre a malha.
 *
 * Duas afirmações que o efeito inteiro depende: a frente anda UMA aresta a cada
 * 0,35 s (não uma distância, não um tempo qualquer), e o que ficou para trás
 * apaga. Se um dos dois falhar, a rede acende toda de uma vez ou nunca apaga —
 * os dois defeitos que o brief do igloo.inc descreve como "não é isso".
 */
import { describe, it, expect } from "vitest";
import {
  PLEXUS_HOP_MS,
  PLEXUS_TRAIL_HOPS,
  PLEXUS_UNREACHED,
  advanceFront,
  createPlexusFront,
  frontIntensity,
  graphFromEdges,
  type PlexusGraph,
} from "@/lib/plexus-front";

/** Caminho 0 — 1 — 2 — 3 — 4 — 5: distância em arestas é o próprio índice. */
const CAMINHO: PlexusGraph = [[1], [0, 2], [1, 3], [2, 4], [3, 5], [4]];

describe("avanço da frente", () => {
  it("não anda antes de 350 ms", () => {
    let estado = createPlexusFront(CAMINHO, 0);
    estado = advanceFront(estado, 349);
    expect(estado.hops).toBe(0);
    expect(estado.distance[1]).toBe(PLEXUS_UNREACHED);
  });

  it("salta exatamente uma aresta a cada 350 ms", () => {
    let estado = createPlexusFront(CAMINHO, 0);
    for (let salto = 1; salto <= 5; salto += 1) {
      estado = advanceFront(estado, PLEXUS_HOP_MS);
      expect(estado.hops).toBe(salto);
      expect(estado.distance[salto]).toBe(salto);
      // O vértice seguinte ainda não foi alcançado.
      if (salto < 5) expect(estado.distance[salto + 1]).toBe(PLEXUS_UNREACHED);
    }
  });

  it("o tempo represado atravessa quadros curtos sem se perder", () => {
    let estado = createPlexusFront(CAMINHO, 0);
    for (let i = 0; i < 22; i += 1) estado = advanceFront(estado, 16);
    // 22 × 16 ms = 352 ms: um salto, com 2 ms de sobra.
    expect(estado.hops).toBe(1);
    expect(estado.elapsedMs).toBeCloseTo(2, 9);
  });

  it("um quadro longo dá vários saltos de uma vez", () => {
    const estado = advanceFront(createPlexusFront(CAMINHO, 0), 3 * PLEXUS_HOP_MS);
    expect(estado.hops).toBe(3);
    expect(estado.distance[3]).toBe(3);
  });

  it("a origem no meio do caminho avança para os dois lados", () => {
    const estado = advanceFront(createPlexusFront(CAMINHO, 3), 2 * PLEXUS_HOP_MS);
    expect(estado.distance[1]).toBe(2);
    expect(estado.distance[5]).toBe(2);
    expect(estado.distance[0]).toBe(PLEXUS_UNREACHED);
  });

  it("marca `done` ao esgotar o grafo, e o tempo continua correndo", () => {
    let estado = createPlexusFront(CAMINHO, 0);
    estado = advanceFront(estado, 5 * PLEXUS_HOP_MS);
    expect(estado.done).toBe(false);
    estado = advanceFront(estado, PLEXUS_HOP_MS);
    expect(estado.done).toBe(true);
    const saltosNoFim = estado.hops;
    estado = advanceFront(estado, 10 * PLEXUS_HOP_MS);
    expect(estado.hops).toBe(saltosNoFim + 10);
  });

  it("é pura: nem o estado nem as distâncias recebidas mudam", () => {
    const estado = createPlexusFront(CAMINHO, 0);
    const antes = Int32Array.from(estado.distance);
    const seguinte = advanceFront(estado, 2 * PLEXUS_HOP_MS);
    expect(Array.from(estado.distance)).toEqual(Array.from(antes));
    expect(estado.hops).toBe(0);
    expect(seguinte.hops).toBe(2);
  });

  it("vértice desconectado nunca é alcançado", () => {
    const grafo: PlexusGraph = [[1], [0], []];
    const estado = advanceFront(createPlexusFront(grafo, 0), 20 * PLEXUS_HOP_MS);
    expect(estado.distance[2]).toBe(PLEXUS_UNREACHED);
    expect(frontIntensity(estado, 2)).toBe(0);
  });

  it("recusa origem fora do grafo", () => {
    expect(() => createPlexusFront(CAMINHO, 9)).toThrow(RangeError);
    expect(() => createPlexusFront(CAMINHO, -1)).toThrow(RangeError);
  });
});

describe("intensidade", () => {
  it("sobe de 0 a 1 ao longo do salto em que a frente chega", () => {
    let estado = createPlexusFront(CAMINHO, 0);
    expect(frontIntensity(estado, 0)).toBe(0);

    estado = advanceFront(estado, PLEXUS_HOP_MS / 2);
    expect(frontIntensity(estado, 0)).toBeCloseTo(0.5, 9);

    estado = advanceFront(estado, PLEXUS_HOP_MS / 2);
    expect(frontIntensity(estado, 0)).toBe(1);
  });

  it("decai atrás: cada salto que a frente dá apaga um pouco o que ficou", () => {
    let estado = advanceFront(createPlexusFront(CAMINHO, 0), PLEXUS_HOP_MS);
    let anterior = frontIntensity(estado, 0);
    expect(anterior).toBe(1);

    for (let salto = 2; salto <= PLEXUS_TRAIL_HOPS; salto += 1) {
      estado = advanceFront(estado, PLEXUS_HOP_MS);
      const agora = frontIntensity(estado, 0);
      expect(agora).toBeLessThan(anterior);
      anterior = agora;
    }
  });

  it("apaga por completo depois do rastro inteiro", () => {
    const saltos = 1 + PLEXUS_TRAIL_HOPS;
    const estado = advanceFront(
      createPlexusFront(CAMINHO, 0),
      saltos * PLEXUS_HOP_MS,
    );
    expect(frontIntensity(estado, 0)).toBe(0);
  });

  it("a frente é o ponto mais aceso do grafo", () => {
    const estado = advanceFront(createPlexusFront(CAMINHO, 0), 3 * PLEXUS_HOP_MS);
    // Distância 2 está no pico (idade 1); o que veio antes já caiu.
    expect(frontIntensity(estado, 2)).toBe(1);
    expect(frontIntensity(estado, 1)).toBeLessThan(1);
    expect(frontIntensity(estado, 0)).toBeLessThan(frontIntensity(estado, 1));
    // Distância 3 acabou de chegar e ainda está subindo.
    expect(frontIntensity(estado, 3)).toBe(0);
  });

  it("vértice fora do grafo devolve 0, nunca NaN", () => {
    const estado = createPlexusFront(CAMINHO, 0);
    expect(frontIntensity(estado, 99)).toBe(0);
    expect(frontIntensity(estado, -1)).toBe(0);
    expect(frontIntensity(estado, 1.5)).toBe(0);
  });
});

describe("graphFromEdges", () => {
  it("monta adjacência simétrica e descarta laço e repetição", () => {
    const grafo = graphFromEdges(3, [
      [0, 1],
      [1, 0],
      [1, 2],
      [2, 2],
    ]);
    expect(grafo[0]).toEqual([1]);
    expect(grafo[1]).toEqual([0, 2]);
    expect(grafo[2]).toEqual([1]);
  });

  it("a frente percorre uma grade construída por arestas", () => {
    // Grade 3×3, índice = y·3 + x.
    const arestas: [number, number][] = [];
    for (let y = 0; y < 3; y += 1) {
      for (let x = 0; x < 3; x += 1) {
        const i = y * 3 + x;
        if (x < 2) arestas.push([i, i + 1]);
        if (y < 2) arestas.push([i, i + 3]);
      }
    }
    const estado = advanceFront(
      createPlexusFront(graphFromEdges(9, arestas), 0),
      2 * PLEXUS_HOP_MS,
    );
    // Distância de Manhattan a partir do canto (0, 0).
    expect(estado.distance[1]).toBe(1);
    expect(estado.distance[3]).toBe(1);
    expect(estado.distance[4]).toBe(2);
    expect(estado.distance[8]).toBe(PLEXUS_UNREACHED);
  });
});
