/**
 * plexus-front — a frente que percorre a malha a partir do toque.
 *
 * O segundo sistema do efeito do igloo.inc (bundle `App3D-f554a111.js`, lido em
 * 2026-09-04): a rede de linhas que NASCE no ponto tocado e cresce ponto a
 * ponto pela vizinhança, apagando atrás de si. No bundle cada ponto tem uma
 * lista `_connections` e um `_displayVar` que tweena 0→1 em 0,35 s ao ganhar
 * conexão, e 1→0 ao ficar órfão.
 *
 * Aqui a rede é a própria malha do reservatório: o grafo é a adjacência de
 * vértices e a frente avança UMA aresta a cada {@link PLEXUS_HOP_MS}. Não há
 * DOM, não há three, não há tempo global — só um estado imutável e uma função
 * que o empurra `dtMs` adiante. Quem desenha lê {@link frontIntensity} por
 * vértice e usa isso como intensidade do traço da aresta.
 *
 * O que é extraído do bundle: o passo de 0,35 s por salto e o formato do tween
 * (sobe 0→1 no primeiro salto). O comprimento do rastro
 * ({@link PLEXUS_TRAIL_HOPS}) é escolha nossa — no bundle ele é consequência de
 * pontos ficarem órfãos quando o cursor se afasta, o que não tem análogo direto
 * numa malha fixa.
 */

/** Tempo de um salto da frente, em milissegundos. Bundle: 0,35 s. */
export const PLEXUS_HOP_MS = 350;

/**
 * Quantos saltos o rastro leva para apagar depois de acender por completo.
 * Com {@link PLEXUS_HOP_MS}, 4 saltos são 1,4 s de queda.
 */
export const PLEXUS_TRAIL_HOPS = 4;

/** Marca de vértice ainda não alcançado pela frente. */
export const PLEXUS_UNREACHED = -1;

/**
 * O grafo: para cada vértice (o índice), a lista de vizinhos. É exatamente a
 * adjacência que sai das arestas da malha.
 */
export type PlexusGraph = readonly (readonly number[])[];

/** O estado da frente. Imutável: {@link advanceFront} devolve um novo. */
export interface PlexusFrontState {
  /** O grafo percorrido. Compartilhado entre estados; nunca copiado. */
  readonly graph: PlexusGraph;
  /** Vértice onde a frente nasceu. */
  readonly origin: number;
  /**
   * Distância em arestas de cada vértice até {@link origin}, ou
   * {@link PLEXUS_UNREACHED} para quem a frente ainda não alcançou.
   */
  readonly distance: Int32Array;
  /** Vértices alcançados no último salto — a borda que avança. */
  readonly frontier: readonly number[];
  /**
   * Saltos dados. Continua crescendo depois que a frente esgota o grafo, para
   * que o rastro termine de apagar em vez de congelar aceso.
   */
  readonly hops: number;
  /** Milissegundos decorridos dentro do salto corrente, em `[0, 350)`. */
  readonly elapsedMs: number;
  /** A frente já alcançou tudo que era alcançável a partir da origem. */
  readonly done: boolean;
}

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

/**
 * Acende o grafo a partir de `origin`. A frente começa parada no vértice de
 * origem, com intensidade zero — ela SOBE ao longo do primeiro salto, que é o
 * tween 0→1 do bundle.
 */
export function createPlexusFront(
  graph: PlexusGraph,
  origin: number,
): PlexusFrontState {
  if (!Number.isInteger(origin) || origin < 0 || origin >= graph.length) {
    throw new RangeError(
      `createPlexusFront: origem ${origin} fora do grafo de ${graph.length} vértices`,
    );
  }
  const distance = new Int32Array(graph.length).fill(PLEXUS_UNREACHED);
  distance[origin] = 0;
  return {
    graph,
    origin,
    distance,
    frontier: [origin],
    hops: 0,
    elapsedMs: 0,
    done: false,
  };
}

/** Um salto: os vizinhos inéditos da fronteira viram a fronteira nova. */
function hopOnce(state: PlexusFrontState): PlexusFrontState {
  const hops = state.hops + 1;
  if (state.frontier.length === 0) {
    // Grafo esgotado: o tempo continua correndo só para o rastro apagar.
    return { ...state, hops, done: true };
  }
  const distance = Int32Array.from(state.distance);
  const frontier: number[] = [];
  for (const vertex of state.frontier) {
    const neighbours = state.graph[vertex];
    if (!neighbours) continue;
    for (const neighbour of neighbours) {
      if (
        neighbour >= 0 &&
        neighbour < distance.length &&
        distance[neighbour] === PLEXUS_UNREACHED
      ) {
        distance[neighbour] = hops;
        frontier.push(neighbour);
      }
    }
  }
  return {
    ...state,
    distance,
    frontier,
    hops,
    done: frontier.length === 0,
  };
}

/**
 * Empurra a frente `dtMs` adiante. Função pura: o estado recebido não é tocado,
 * e os arrays só são copiados nos quadros em que um salto de fato aconteceu.
 *
 * Um `dtMs` grande dá vários saltos de uma vez — a frente não "perde" avanço
 * quando a aba fica em segundo plano.
 */
export function advanceFront(
  state: PlexusFrontState,
  dtMs: number,
): PlexusFrontState {
  const step = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  let elapsedMs = state.elapsedMs + step;
  if (elapsedMs < PLEXUS_HOP_MS) {
    return { ...state, elapsedMs };
  }

  let next = state;
  while (elapsedMs >= PLEXUS_HOP_MS && !next.done) {
    next = hopOnce(next);
    elapsedMs -= PLEXUS_HOP_MS;
  }
  if (elapsedMs >= PLEXUS_HOP_MS) {
    // Já esgotado: o resto do tempo vira saltos vazios, em aritmética, para
    // que um `dtMs` de minutos não vire um laço de milhões de iterações.
    const extra = Math.floor(elapsedMs / PLEXUS_HOP_MS);
    next = { ...next, hops: next.hops + extra };
    elapsedMs -= extra * PLEXUS_HOP_MS;
  }
  return { ...next, elapsedMs };
}

/**
 * Intensidade `[0, 1]` do vértice: 0 antes de a frente chegar, subindo até 1
 * ao longo do salto em que ela chega, e caindo a 0 nos
 * {@link PLEXUS_TRAIL_HOPS} saltos seguintes.
 *
 * Vértice fora do grafo, ou ainda não alcançado, devolve 0 — nunca `NaN`.
 */
export function frontIntensity(
  state: PlexusFrontState,
  vertex: number,
): number {
  if (!Number.isInteger(vertex) || vertex < 0 || vertex >= state.distance.length) {
    return 0;
  }
  const reached = state.distance[vertex];
  if (reached === PLEXUS_UNREACHED) return 0;

  const progress = clamp01(state.elapsedMs / PLEXUS_HOP_MS);
  const age = state.hops - reached + progress;
  const rise = clamp01(age);
  const fall = clamp01(1 - (age - 1) / PLEXUS_TRAIL_HOPS);
  return rise * fall;
}

/**
 * Constrói a adjacência a partir de uma lista de arestas `(a, b)`. Atalho para
 * quem tem a malha em índices e não em vizinhança; arestas repetidas e laços
 * são descartados.
 */
export function graphFromEdges(
  vertexCount: number,
  edges: readonly (readonly [number, number])[],
): PlexusGraph {
  const graph: number[][] = Array.from({ length: vertexCount }, () => []);
  for (const [a, b] of edges) {
    if (a === b) continue;
    if (a < 0 || b < 0 || a >= vertexCount || b >= vertexCount) continue;
    if (!graph[a].includes(b)) graph[a].push(b);
    if (!graph[b].includes(a)) graph[b].push(a);
  }
  return graph;
}
