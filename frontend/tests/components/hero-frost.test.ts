/**
 * Trava a MECÂNICA do efeito de ponteiro do herói — o mouseFrost e o plexus do
 * igloo.inc, ligados à cena em `ripple-material.ts`.
 *
 * A lei em si mora em `@/lib/splat-field` e `@/lib/plexus-front`, e já tem 44
 * casos de controle em `tests/lib/`. O que ESTE arquivo prova é a LIGAÇÃO:
 *
 *   • a UV planar derivada dos limites, porque a geometria não tem `uv`;
 *   • a solda da malha não indexada, sem a qual o grafo do plexus seria uma
 *     poeira de triângulos soltos e a frente morreria no primeiro salto;
 *   • que a lei do shader — tempo no uniform, distância no atributo — é
 *     EXATAMENTE `frontIntensity` de `plexus-front.ts`, e não uma segunda
 *     implementação parecida;
 *   • que o GLSL do buffer, rodado numa GPU de verdade, concorda com a
 *     referência em CPU num caso plantado (o arquivo de amostra em
 *     `tests/fixtures/`, gravado pelo arnês descrito no relatório).
 */

import { beforeEach, describe, expect, it } from "vitest";

import {
  PLEXUS_FADE_HOPS,
  PLEXUS_FAR,
  PLEXUS_LIFE_HOPS,
  PLEXUS_SLOTS,
  attachPlexusAttribute,
  buildAdvectNoise,
  buildMeshAdjacency,
  clearAdjacencyCache,
  meshAdjacency,
  nearestVertex,
  planarUv,
  plexusDistances,
  plexusFade,
  plexusIntensity,
  writePlexusSlot,
} from "@/components/hero/ripple-material";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import volve from "@/lib/reservoir-grids/volve.json";
import {
  PLEXUS_HOP_MS,
  PLEXUS_UNREACHED,
  advanceFront,
  createPlexusFront,
  frontIntensity,
  graphFromEdges,
} from "@/lib/plexus-front";
import {
  SPLAT_DECAY,
  createSplatField,
  stepSplatField,
  texelIndex,
} from "@/lib/splat-field";
import { BufferAttribute, BufferGeometry } from "three";

import fixture from "../fixtures/splat-gpu.json";
import { createHash } from "node:crypto";
import { SPLAT_PROPAGATION_FRAGMENT } from "@/lib/glsl/splat.glsl";

/* ═══════════════════════════════════════════════════════════════════════════
   UV planar — a geometria não tem `uv`, e este agente não pode dar um a ela
   ═══════════════════════════════════════════════════════════════════════════ */

describe("UV planar derivada dos limites", () => {
  it("leva os cantos da caixa a 0 e a 1", () => {
    expect(planarUv(-1, -2, -1, -2, 2, 4)).toEqual({ u: 0, v: 0 });
    expect(planarUv(1, 2, -1, -2, 2, 4)).toEqual({ u: 1, v: 1 });
    expect(planarUv(0, 0, -1, -2, 2, 4)).toEqual({ u: 0.5, v: 0.5 });
  });

  it("grampeia fora da caixa — o buffer é CLAMP_TO_EDGE dos dois lados", () => {
    expect(planarUv(-9, 9, -1, -2, 2, 4)).toEqual({ u: 0, v: 1 });
  });

  it("extensão zero não produz NaN", () => {
    const uv = planarUv(3, 3, 0, 0, 0, 0);
    expect(Number.isFinite(uv.u)).toBe(true);
    expect(Number.isFinite(uv.v)).toBe(true);
  });

  it("cobre a malha real de Volve de ponta a ponta, sem sobra", () => {
    const mesh = buildVolveMesh(volve, { zExaggeration: 1 });
    const { min, max } = mesh.bounds;
    const sizeX = max[0] - min[0];
    const sizeZ = max[2] - min[2];
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let v = 0; v < mesh.positions.length / 3; v += 1) {
      const uv = planarUv(
        mesh.positions[v * 3],
        mesh.positions[v * 3 + 2],
        min[0],
        min[2],
        sizeX,
        sizeZ,
      );
      minU = Math.min(minU, uv.u);
      maxU = Math.max(maxU, uv.u);
      minV = Math.min(minV, uv.v);
      maxV = Math.max(maxV, uv.v);
    }
    expect(minU).toBeCloseTo(0, 6);
    expect(maxU).toBeCloseTo(1, 6);
    expect(minV).toBeCloseTo(0, 6);
    expect(maxV).toBeCloseTo(1, 6);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   A solda — sem ela o grafo do plexus não existe
   ═══════════════════════════════════════════════════════════════════════════ */

describe("adjacência da malha não indexada", () => {
  beforeEach(() => clearAdjacencyCache());

  it("solda os vértices coincidentes de dois triângulos que dividem uma aresta", () => {
    // Quadrado partido em dois triângulos, sem índice: 6 vértices, 4 posições.
    const positions = new Float32Array([
      0, 0, 0, 1, 0, 0, 0, 0, 1, // A B C
      1, 0, 0, 1, 0, 1, 0, 0, 1, // B D C
    ]);
    const { graph, weld, points } = buildMeshAdjacency(positions);
    expect(points.length / 3).toBe(4);
    expect(Array.from(weld)).toEqual([0, 1, 2, 1, 3, 2]);
    // A aresta B–C é compartilhada: os dois lados chegaram ao mesmo par.
    expect(graph[1]).toContain(2);
    expect(graph[2]).toContain(1);
    // Nenhum vizinho repetido, nenhum laço.
    for (let v = 0; v < graph.length; v += 1) {
      expect(new Set(graph[v]).size).toBe(graph[v].length);
      expect(graph[v]).not.toContain(v);
    }
  });

  it("na malha real de Volve a solda produz um grafo de grau 6, quase todo conexo", () => {
    const mesh = buildVolveMesh(volve, { zExaggeration: 1 });
    const { graph, weld } = buildMeshAdjacency(mesh.positions);

    // A solda vale a pena: seis vértices não indexados por posição, em média.
    expect(weld.length).toBe(mesh.positions.length / 3);
    expect(graph.length).toBeLessThan(weld.length / 3);
    expect(graph.length).toBeGreaterThan(1000);

    // Grau médio 6: é a vizinhança de uma triangulação regular. Menos que isso
    // significaria solda incompleta — triângulos que deveriam dividir aresta e
    // não dividem.
    const grauMedio =
      graph.reduce((soma, vizinhos) => soma + vizinhos.length, 0) / graph.length;
    expect(grauMedio).toBeGreaterThan(5.5);
    expect(grauMedio).toBeLessThan(6.5);

    /* A máscara `active` de Volve tem ILHAS: o sólido são TRÊS componentes, de
       1978, 140 e 92 vértices. A frente do plexus não salta o vazio — ela cobre
       a ilha tocada, e isso é o certo: as ilhas são pedaços separados do
       reservatório, não um defeito da solda. O que este teste tranca é que a
       ilha principal é 89 % da malha, então tocar quase em qualquer lugar
       acende quase tudo. */
    const visto = new Int8Array(graph.length);
    const componentes: number[] = [];
    for (let semente = 0; semente < graph.length; semente += 1) {
      if (visto[semente]) continue;
      let tamanho = 0;
      const pilha = [semente];
      visto[semente] = 1;
      while (pilha.length > 0) {
        const v = pilha.pop() as number;
        tamanho += 1;
        for (const w of graph[v]) {
          if (!visto[w]) {
            visto[w] = 1;
            pilha.push(w);
          }
        }
      }
      componentes.push(tamanho);
    }
    componentes.sort((a, b) => b - a);
    expect(componentes[0] / graph.length).toBeGreaterThan(0.85);

    // E a frente, partindo de um vértice da ilha principal, alcança EXATAMENTE
    // a ilha principal: nem menos (a solda seria incompleta), nem mais (o grafo
    // teria uma aresta que a geometria não tem).
    const centro = nearestVertex(
      buildMeshAdjacency(mesh.positions).points,
      0,
      0,
      0,
    );
    const distances = plexusDistances(graph, centro);
    const alcancados = Array.from(distances).filter((d) => d !== PLEXUS_FAR);
    expect(alcancados).toHaveLength(componentes[0]);
  });

  it("a frente não salta o vazio — ilhas separadas ficam apagadas", () => {
    // Contra-prova da solda: dois triângulos que NÃO dividem aresta continuam
    // sendo duas ilhas, e a frente de uma não acende a outra.
    const soltos = graphFromEdges(
      9,
      [
        [0, 1],
        [1, 2],
        [2, 0],
        [3, 4],
        [4, 5],
        [5, 3],
      ],
    );
    const isolado = plexusDistances(soltos, 0);
    expect(Array.from(isolado).filter((d) => d === PLEXUS_FAR)).toHaveLength(6);
  });

  it("o cache devolve o MESMO objeto por campo, e some quando limpo", () => {
    const mesh = buildVolveMesh(volve, { zExaggeration: 1 });
    const primeiro = meshAdjacency("volve", mesh.positions);
    const segundo = meshAdjacency("volve", mesh.positions);
    expect(segundo).toBe(primeiro);
    clearAdjacencyCache();
    expect(meshAdjacency("volve", mesh.positions)).not.toBe(primeiro);
  });

  it("o vértice mais próximo é o próprio, quando se pede um vértice", () => {
    const points = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(nearestVertex(points, 0, 0, 0)).toBe(0);
    expect(nearestVertex(points, 0.9, 0.1, 0)).toBe(1);
    expect(nearestVertex(points, 0, 0.9, 0.1)).toBe(2);
    expect(nearestVertex(points, -5, -5, 5)).toBe(3);
    expect(nearestVertex(new Float32Array(0), 0, 0, 0)).toBe(-1);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   O plexus no shader É o plexus do módulo — não uma segunda implementação
   ═══════════════════════════════════════════════════════════════════════════ */

describe("a lei da frente, desmontada em uniform e atributo", () => {
  /** Grade 5×5 de vértices, vizinhança de 4 — um grafo com diâmetro conhecido. */
  function grade(n: number) {
    const edges: [number, number][] = [];
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) {
        const v = y * n + x;
        if (x + 1 < n) edges.push([v, v + 1]);
        if (y + 1 < n) edges.push([v, v + n]);
      }
    }
    return graphFromEdges(n * n, edges);
  }

  it("`plexusDistances` é a tabela de distâncias da própria `advanceFront`", () => {
    const graph = grade(5);
    const distances = plexusDistances(graph, 12); // o centro da grade

    let state = createPlexusFront(graph, 12);
    while (!state.done) state = advanceFront(state, PLEXUS_HOP_MS);

    for (let v = 0; v < graph.length; v += 1) {
      const esperado =
        state.distance[v] === PLEXUS_UNREACHED ? PLEXUS_FAR : state.distance[v];
      expect(distances[v]).toBe(esperado);
    }
    // Distância de Manhattan na grade: o canto está a 4 saltos do centro.
    expect(distances[0]).toBe(4);
    expect(distances[12]).toBe(0);
  });

  it("a intensidade do shader é IDÊNTICA a `frontIntensity`, quadro a quadro", () => {
    const graph = grade(5);
    const origin = 12;
    const distances = plexusDistances(graph, origin);

    let state = createPlexusFront(graph, origin);
    let comparados = 0;
    let maiorDesvio = 0;

    // 40 passos de 90 ms cobrem 10 saltos: a frente nasce, atravessa a grade,
    // esgota o grafo e o rastro apaga por completo.
    for (let quadro = 0; quadro < 40; quadro += 1) {
      state = advanceFront(state, 90);
      const idade = state.hops + state.elapsedMs / PLEXUS_HOP_MS;
      for (let v = 0; v < graph.length; v += 1) {
        const doModulo = frontIntensity(state, v);
        const doShader = plexusIntensity(idade, distances[v]);
        maiorDesvio = Math.max(maiorDesvio, Math.abs(doModulo - doShader));
        comparados += 1;
      }
    }

    expect(comparados).toBe(40 * 25);
    expect(maiorDesvio).toBeLessThan(1e-12);
  });

  it("um vértice inalcançável nunca acende, em tempo nenhum", () => {
    for (const idade of [0, 1, 5, 100, 1e5]) {
      expect(plexusIntensity(idade, PLEXUS_FAR)).toBe(0);
    }
  });

  it("o apagamento do pulso chega a zero ANTES de o lugar ser reciclado", () => {
    // É isto que impede o degrau: quando um pulso novo entra no lugar, o
    // anterior já está escuro há um salto inteiro.
    expect(plexusFade(0)).toBe(1);
    expect(plexusFade(PLEXUS_LIFE_HOPS - PLEXUS_FADE_HOPS)).toBe(1);
    expect(plexusFade(PLEXUS_LIFE_HOPS)).toBe(0);
    expect(plexusFade(PLEXUS_LIFE_HOPS + 1)).toBe(0);
    // Monótono não crescente no trecho de queda.
    let anterior = Infinity;
    for (let i = 0; i <= 100; i += 1) {
      const v = plexusFade((i / 100) * (PLEXUS_LIFE_HOPS + 1));
      expect(v).toBeLessThanOrEqual(anterior + 1e-15);
      anterior = v;
    }
  });
});

describe("o atributo das duas frentes", () => {
  function geometria(vertices: number): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array(vertices * 3), 3),
    );
    return geometry;
  }

  it("nasce apagado — nada acende antes do primeiro toque", () => {
    const attribute = attachPlexusAttribute(geometria(4));
    expect(attribute.itemSize).toBe(PLEXUS_SLOTS);
    expect(attribute.count).toBe(4);
    for (const value of attribute.array as Float32Array) {
      expect(value).toBe(PLEXUS_FAR);
      expect(plexusIntensity(PLEXUS_LIFE_HOPS, value)).toBe(0);
    }
  });

  it("escrever um lugar não toca no outro", () => {
    const attribute = attachPlexusAttribute(geometria(3));
    const weld = Int32Array.from([0, 1, 0]);
    writePlexusSlot(attribute, 1, weld, Float32Array.from([2, 7]));
    const data = attribute.array as Float32Array;
    expect(Array.from(data)).toEqual([
      PLEXUS_FAR, 2,
      PLEXUS_FAR, 7,
      PLEXUS_FAR, 2,
    ]);
    // `needsUpdate` é só escrita em três (o getter não existe): o que sobe é a
    // versão do atributo, e é ela que faz o buffer subir para a GPU.
    expect(attribute.version).toBeGreaterThan(0);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   O ruído da advecção
   ═══════════════════════════════════════════════════════════════════════════ */

describe("ruído que advecta a propagação", () => {
  it("é determinístico — a mesma textura em toda máquina", () => {
    expect(Array.from(buildAdvectNoise(32, 8, 1))).toEqual(
      Array.from(buildAdvectNoise(32, 8, 1)),
    );
    expect(Array.from(buildAdvectNoise(32, 8, 1))).not.toEqual(
      Array.from(buildAdvectNoise(32, 8, 2)),
    );
  });

  it("fecha no retículo: a emenda do RepeatWrapping não vira uma risca", () => {
    // A UV entra multiplicada por SPLAT_ADVECT_SCALE = 3, então a textura se
    // repete três vezes sobre o buffer. Um salto na emenda seria uma linha reta
    // atravessando o rastro.
    const size = 64;
    const data = buildAdvectNoise(size, 16, 7);
    let maiorSalto = 0;
    for (let y = 0; y < size; y += 1) {
      const esquerda = data[(y * size + 0) * 4];
      const direita = data[(y * size + size - 1) * 4];
      maiorSalto = Math.max(maiorSalto, Math.abs(esquerda - direita));
      const topo = data[(0 * size + y) * 4 + 1];
      const base = data[((size - 1) * size + y) * 4 + 1];
      maiorSalto = Math.max(maiorSalto, Math.abs(topo - base));
    }
    // Um texel de passo dentro de uma célula de 16: a emenda é contínua.
    expect(maiorSalto).toBeLessThan(24);
  });

  it("os dois canais são independentes — o empurrão não é diagonal", () => {
    const data = buildAdvectNoise(64, 16, 3);
    let iguais = 0;
    for (let i = 0; i < 64 * 64; i += 1) {
      if (data[i * 4] === data[i * 4 + 1]) iguais += 1;
    }
    expect(iguais / (64 * 64)).toBeLessThan(0.1);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   O ALCANCE do rastro, medido com a referência em CPU
   ═══════════════════════════════════════════════════════════════════════════ */

describe("alcance do rastro — a propagação cresce, mas apagando", () => {
  it("a mancha é um platô que se expande enquanto escurece", () => {
    // Um único splat, e depois só propagação e decaimento. É o pior caso: o
    // cursor parado depois de um toque.
    const size = 128;
    const meio = Math.floor(size / 2);
    const field = createSplatField(size);
    const centro = { u: 0.5, v: 0.5 };
    stepSplatField(field, { prev: centro, curr: centro, radius: 0.05, decay: SPLAT_DECAY });
    const picoInicial = field.value[texelIndex(size, meio, meio)];
    expect(picoInicial).toBeGreaterThan(0.5);

    const raioVisivel = (limiar: number): number => {
      let maior = 0;
      for (let x = meio; x < size; x += 1) {
        if (field.value[texelIndex(size, x, meio)] >= limiar) maior = x - meio;
      }
      return maior / size;
    };

    for (let quadro = 0; quadro < 120; quadro += 1) {
      stepSplatField(field, { prev: centro, curr: centro, radius: 0, decay: SPLAT_DECAY });
    }

    // Depois de 2 s (120 quadros a 60 Hz) o platô é o valor inicial vezes
    // 0,985^120 — o decaimento não depende de onde o texel está, porque dentro
    // do platô o `max` dos vizinhos é o próprio valor.
    const pico = field.value[texelIndex(size, meio, meio)];
    expect(pico).toBeCloseTo(picoInicial * Math.pow(SPLAT_DECAY, 120), 6);
    expect(pico).toBeLessThan(0.17);

    // E o gradiente — que é o que comanda a refração — é praticamente nulo
    // DENTRO do platô: o que se vê é o anel, não a mancha.
    const dentro = Math.abs(
      field.value[texelIndex(size, meio + 20, meio)] -
        field.value[texelIndex(size, meio + 21, meio)],
    );
    const naBorda = raioVisivel(1e-3);
    expect(dentro).toBeLessThan(1e-6);
    expect(naBorda).toBeGreaterThan(0.1);
    expect(naBorda).toBeLessThan(1);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   GPU × CPU — a garantia de que o GLSL reproduz a referência
   ═══════════════════════════════════════════════════════════════════════════ */

describe("o shader do buffer concorda com a referência em CPU", () => {
  it("mesmo splat, mesmos quadros: a saída bate dentro da tolerância do formato", () => {
    // A amostra foi gravada numa GPU de verdade pelo arnês descrito no
    // relatório: WebGL2, RGBA16F, o MESMO `SPLAT_PROPAGATION_FRAGMENT` que a
    // cena usa, com `uAdvect = 0` para que as taps caiam exatamente no centro
    // dos texels e a comparação meça a LEI, e não a interpolação bilinear.
    const { size, radius, path, value, rim } = fixture;
    expect(fixture.advect).toBe(0);
    expect(path.length).toBeGreaterThan(1);

    const field = createSplatField(size);
    for (let quadro = 1; quadro < path.length; quadro += 1) {
      stepSplatField(field, {
        prev: { u: path[quadro - 1][0], v: path[quadro - 1][1] },
        curr: { u: path[quadro][0], v: path[quadro][1] },
        radius,
        decay: SPLAT_DECAY,
      });
    }

    expect(value).toHaveLength(size * size);

    let maiorDesvioValor = 0;
    let maiorDesvioRim = 0;
    let acesos = 0;
    for (let i = 0; i < size * size; i += 1) {
      maiorDesvioValor = Math.max(maiorDesvioValor, Math.abs(field.value[i] - value[i]));
      maiorDesvioRim = Math.max(maiorDesvioRim, Math.abs(field.rim[i] - rim[i]));
      if (field.value[i] > 0.01) acesos += 1;
    }

    // Guarda contra um teste que passa por comparar dois buffers vazios.
    expect(acesos).toBeGreaterThan(size * 2);

    // Meia precisão tem 10 bits de mantissa: 2^-11 ≈ 4,9e-4 de erro relativo por
    // quadro, e o buffer é reescrito 7 vezes no caso plantado — 3,4e-3 de erro
    // relativo acumulado. É a tolerância do FORMATO, não da lei: 3416 dos 4096
    // texels batem EXATAMENTE, e o desvio máximo medido foi 2,222e-3 (3,3e-3
    // relativo) num texel de valor 0,678.
    expect(maiorDesvioValor).toBeLessThan(3e-3);
    expect(maiorDesvioRim).toBeLessThan(3e-3);
  });

  it("a advecção está viva: ligá-la muda a saída da GPU", () => {
    // Sem isto, um `uAdvect` morto (otimizado para fora, uniform não escrito)
    // passaria despercebido — e o espalhamento voltaria a ser o losango
    // geométrico do `max` alinhado à grade.
    expect(fixture.advectedDiffers).toBe(true);
    expect(fixture.advectedMaxDiff).toBeGreaterThan(1e-3);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   D1 da revisão: o fixture de paridade GLSL×CPU foi gravado numa GPU real a
   partir de UM texto de shader. Se alguém editar o fragmento, o fixture fica
   obsoleto e o teste de paridade continuaria verde por acidente (a mutação
   max→média no GLSL não moveu a paridade; quem a pegou foi um toContain).
   Prender o hash do fragmento ao fixture fecha isso: shader mudou → regrave.
   ═══════════════════════════════════════════════════════════════════════════ */
describe("fixture de paridade preso ao texto do shader (D1)", () => {
  it("o sha256 do fragmento é o mesmo que gerou o fixture", () => {
    const h = createHash("sha256").update(SPLAT_PROPAGATION_FRAGMENT, "utf8").digest("hex");
    expect(h).toBe((fixture as { fragmentSha256: string }).fragmentSha256);
  });
});
