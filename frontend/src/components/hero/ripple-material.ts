/**
 * Material do reservatório e o efeito de ponteiro do herói — o mecanismo do
 * igloo.inc, lido no bundle deles (`App3D-f554a111.js`) e traduzido para a
 * nossa malha.
 *
 * O nome do arquivo é histórico (havia um "ripple" aqui em 2026-09-03; depois
 * um realce por luminosidade, rejeitado pelo dono com "agora você colocou
 * apenas um lightning, que vai clareando onde o usuário passa o mouse").
 * Renomear o arquivo mexeria em import de terceiros numa árvore com outros
 * agentes ativos, então ele fica.
 *
 * ## O que o efeito é agora — dois sistemas somados, como no igloo
 *
 * 1. **mouseFrost** — um buffer ping-pong 512² onde o cursor pinta o SEGMENTO
 *    `prev → atual`, e a mancha se propaga sozinha pelos vizinhos (`max` das
 *    taps), é empurrada por ruído e decai 0,985 por quadro. O buffer grava dois
 *    canais: `r` = a mancha, `g` = o *rim*, quanto o valor subiu neste quadro —
 *    a frente de onda. A lei está em `@/lib/splat-field` (referência em CPU,
 *    testada) e o GLSL em `@/lib/glsl/splat.glsl`; este módulo apenas os LIGA à
 *    GPU, não os reimplementa.
 *
 *    O material lê esse buffer e **não pinta cor com ele**: ele PERTURBA a
 *    normal em dois pontos distintos do `meshphysical_frag`:
 *
 *      • depois de `<normal_fragment_maps>`, pelo **rim** — muda a iluminação,
 *        o Fresnel e o reflexo do ambiente: a crista da onda ondula a
 *        superfície;
 *      • depois de `<aomap_fragment>`, isto é, imediatamente antes de
 *        `<transmission_fragment>`, pelo **valor** — e aí a perturbação entra
 *        só em `getIBLVolumeRefraction(n, ...)`, que deriva a UV de onde o
 *        fundo refratado é amostrado. É literalmente o `uv += (r*2-1) * k2` do
 *        bundle: neste material a UV da refração É a normal.
 *
 * 2. **plexus** — a rede que nasce no ponto tocado e cresce vértice a vértice
 *    pelo grafo da malha, apagando atrás. A lei está em `@/lib/plexus-front`
 *    (também testada); aqui ela vira UM atributo `vec2 aPlexusHop` (a distância
 *    em saltos até a origem de cada uma das DUAS frentes vivas) e dois uniforms
 *    `vec2`. O tempo anda no uniform, não no atributo: por isso a animação não
 *    custa upload de buffer por quadro — só quando um pulso novo nasce.
 *
 *    Quem acende é a ARESTA baricêntrica, em traço neutro. Zero cor.
 *
 * ## Por que duas frentes e não uma
 * Uma frente de BFS não morre: ela se expande até esgotar o grafo. Trocar a
 * origem "no meio" apagaria de uma vez todas as arestas ainda acesas — um
 * degrau. Com dois lugares alternados, cada pulso vive
 * {@link PLEXUS_LIFE_HOPS} saltos e é desligado por `uPlexusFade` no último
 * salto de vida, de modo que o lugar já está escuro quando é reciclado.
 *
 * ## A regra que não se negocia
 * Turbo é o único colormap do sistema. O efeito **não injeta cor**: a única
 * operação de cor dele é {@link screenLift}, `c' = c + lift·(1 − c)`, idêntica
 * nos três canais — a mesma prova de matiz do `a4-report.md`, refeita.
 */

import {
  BufferAttribute,
  type BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  NoColorSpace,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  RawShaderMaterial,
  RepeatWrapping,
  Scene,
  type Texture,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";

import {
  SPLAT_PROPAGATION_FRAGMENT,
  SPLAT_QUAD_VERTEX,
} from "@/lib/glsl/splat.glsl";
import {
  PLEXUS_HOP_MS,
  PLEXUS_TRAIL_HOPS,
  PLEXUS_UNREACHED,
  advanceFront,
  createPlexusFront,
  graphFromEdges,
  type PlexusGraph,
} from "@/lib/plexus-front";
import { type SplatPoint, clamp01 } from "@/lib/splat-field";

/* ═══════════════════════════════════════════════════════════════════════════
   Constantes
   ═══════════════════════════════════════════════════════════════════════════ */

/** Teal do design system (`--accent-primary`). Usado pelas LUZES da cena — o
 *  efeito de ponteiro não usa cor nenhuma. */
export const ACCENT_FALLBACK = "#2dd4bf";

/** Lado do buffer de rastro, em texels. É o do bundle: 512². */
export const FROST_SIZE = 512;

/** Lado da textura de ruído que advecta a propagação. */
export const FROST_NOISE_SIZE = 128;

/** Célula do ruído, em texels da textura. Define o comprimento de onda. */
export const FROST_NOISE_CELL = 16;

/**
 * Força da advecção, em TEXELS. Não confundir com `SPLAT_ADVECT_SCALE` (3.0),
 * que é a escala da BUSCA no ruído — a preocupação (4) do `splat-core-report`.
 * Um texel de empurrão é o bastante para o espalhamento deixar de ser o losango
 * geométrico do `max` alinhado à grade.
 */
export const FROST_ADVECT_STRENGTH = 1;

/**
 * Ganho da inclinação de normal comandada pelo **rim** (a crista da onda).
 * Multiplica o gradiente da mancha, que perto da frente vale ~0,2 por texel;
 * 4,0 dá uma inclinação de ~0,8 no pico — visível como ondulação, longe de
 * virar a normal do avesso.
 */
// 4 → 6: a revisao viu a frente percorrer a malha (aba a 88 fps) mas a
// refracao na superficie nao se separava do ruido das facetas no preto.
// Amplitude da inclinacao da normal pelo rim; nao toca em cor (prova de
// matiz vale para qualquer valor: a unica operacao de cor e c + lift*(1-c)).
export const FROST_RIM_TILT = 6;

/**
 * Ganho da inclinação de normal comandada pelo **valor** da mancha. Entra só
 * antes de `<transmission_fragment>`: é o deslocamento da UV da refração.
 */
export const FROST_REFRACT_TILT = 1.6;

/** Triangulação de repouso — o que se vê sem cursor nenhum. */
export const EDGE_BASE = 0.21;

/** Triangulação acesa pela frente do plexus. Traço neutro, sem cor. */
export const EDGE_GAIN = 0.62;

/** Espessura da aresta, em múltiplos de `fwidth`. */
export const EDGE_WIDTH = 1.5;

/**
 * Piso do ganho por faceta. Um valor pseudoaleatório constante dentro de cada
 * triângulo multiplica a ondulação nessa faixa, de modo que a frente quebra ao
 * longo das arestas da malha em vez de descrever um círculo liso. Sendo um
 * multiplicador escalar sobre uma perturbação GEOMÉTRICA, não toca em matiz.
 */
export const FACET_MIN = 0.8;

/** View-space upward key light for stable, achromatic diamond facets. */
export const SPEC_LIGHT: readonly [number, number, number] = [0.119976, 0.879824, -0.459908];

/** A second fixed key breaks sparse facets apart as the solid turns. */
export const SPEC_SECONDARY_LIGHT: readonly [number, number, number] = [-0.38, 0.8, -0.46];

/** Visible resting brilliance; Reinhard compression keeps it below white. */
export const DIAMOND_GAIN = 0.7;

/** Extra brilliance arrives only with a live topology front from pointer motion. */
export const DIAMOND_MOTION_GAIN = 0.65;

/** Quantas frentes do plexus vivem ao mesmo tempo. Ver o cabeçalho. */
export const PLEXUS_SLOTS = 2;

/** Saltos entre um pulso e o próximo. Com 350 ms por salto, 1,05 s. */
export const PLEXUS_PULSE_HOPS = 3;

/** Vida de um pulso, em saltos: dois períodos, porque os lugares alternam. */
export const PLEXUS_LIFE_HOPS = PLEXUS_PULSE_HOPS * PLEXUS_SLOTS;

/** Saltos de apagamento no fim da vida do pulso, antes de reciclar o lugar. */
export const PLEXUS_FADE_HOPS = 1;

/**
 * Marca de "a frente nunca chega aqui", no atributo. Grande o bastante para
 * `age − hop` ficar profundamente negativo em qualquer tempo de sessão, e
 * pequeno o bastante para caber com folga num `float` de 32 bits sem perder o
 * bit de unidade.
 */
export const PLEXUS_FAR = 1e6;

/* ═══════════════════════════════════════════════════════════════════════════
   Núcleo matemático — as mesmas contas do GLSL, chamáveis de teste
   ═══════════════════════════════════════════════════════════════════════════ */

/** Cor linear RGB, cada canal em `[0, 1]`. */
export type Rgb = readonly [number, number, number];

/**
 * Mistura "screen" com um cinza: `c' = c + lift * (1 - c)`.
 *
 * É a ÚNICA operação de cor do efeito, e a razão de o matiz ficar intacto. Ela
 * é a aplicação afim `c ↦ (1 - lift) * c + lift`, IDÊNTICA nos três canais, com
 * coeficiente angular `1 - lift ≥ 0`. Logo:
 *
 *   • `max' - min' = (1 - lift) * (max - min)` e `g' - b' = (1 - lift) * (g - b)`
 *     — o matiz do HSL, que é razão entre essas diferenças, não muda;
 *   • qual canal é o máximo não muda, porque a aplicação é crescente;
 *   • `c' = c * (1 - lift) + lift ∈ [lift, 1]` para `c, lift ∈ [0, 1]` — nunca
 *     passa de 1, então NÃO existe corte por canal, que é o único jeito de essa
 *     conta deslocar matiz.
 */
export function screenLift(channel: number, lift: number): number {
  return channel + lift * (1 - channel);
}

/** {@link screenLift} nos três canais. */
export function applyHighlight(color: Rgb, lift: number): Rgb {
  return [
    screenLift(color[0], lift),
    screenLift(color[1], lift),
    screenLift(color[2], lift),
  ];
}

/**
 * O traço da aresta, antes da compressão: repouso mais a frente do plexus.
 * `front` é o máximo entre os lugares vivos, `presence` é a fusão de entrada e
 * saída do ponteiro.
 */
export function edgeTrace(
  edge: number,
  front: number,
  presence: number,
): number {
  return edge * (EDGE_BASE + EDGE_GAIN * front * presence);
}

/**
 * Compressão de Reinhard `x / (1 + x)`. Monótona, suave e nunca chega a 1:
 * o traço clareia sem estourar para branco chapado — foi o corte duro que o
 * dono leu como "brusco" na rodada anterior.
 */
export function compressLift(raw: number): number {
  const positive = Math.max(raw, 0);
  return positive / (1 + positive);
}

/**
 * Intensidade do vértice sob uma frente do plexus, escrita em função do TEMPO
 * (em saltos) e da distância do vértice à origem (também em saltos).
 *
 * É {@link frontIntensity} com o estado desmontado nos dois escalares que o
 * shader tem: o uniform `uPlexusAge` e o atributo `aPlexusHop`. A igualdade
 * entre as duas está travada em teste — é ela que autoriza o tempo a andar no
 * uniform, sem upload de atributo por quadro.
 */
export function plexusIntensity(ageHops: number, hop: number): number {
  const age = ageHops - hop;
  const rise = clamp01(age);
  const fall = clamp01(1 - (age - 1) / PLEXUS_TRAIL_HOPS);
  return rise * fall;
}

/**
 * O apagamento do lugar no fim da vida do pulso, em `[0, 1]`. Cai de 1 a 0 nos
 * {@link PLEXUS_FADE_HOPS} saltos finais, de modo que o lugar está escuro no
 * instante em que é reciclado por um pulso novo.
 */
export function plexusFade(ageHops: number): number {
  return clamp01((PLEXUS_LIFE_HOPS - ageHops) / PLEXUS_FADE_HOPS);
}

/**
 * UV planar a partir de X/Z e dos limites da malha.
 *
 * A geometria do reservatório é NÃO INDEXADA e não traz atributo `uv`
 * (`volve-geometry.ts` grava `position`, `aBarycentric` e `aDepth`, e este
 * agente não pode tocar naquele arquivo). Como o sólido é um relevo sobre o
 * plano XZ, a UV planar normalizada pelos limites é a derivação natural — e ela
 * é calculada no VERTEX SHADER a partir de `position`, sem atributo novo.
 *
 * Consequência declarada: topo, base e paredes de uma mesma coluna XZ
 * compartilham a UV. A parede vertical recebe o valor da coluna, o que faz a
 * onda descer pela lateral em vez de parar na quina — que é o que se quer.
 */
export function planarUv(
  x: number,
  z: number,
  minX: number,
  minZ: number,
  sizeX: number,
  sizeZ: number,
): SplatPoint {
  const sx = sizeX > 0 ? sizeX : 1;
  const sz = sizeZ > 0 ? sizeZ : 1;
  return { u: clamp01((x - minX) / sx), v: clamp01((z - minZ) / sz) };
}

/**
 * Fator de aproximação exponencial independente da taxa de quadros:
 * `1 - exp(-dt / tau)`. Com ele, `x += (alvo - x) * fator` converge no mesmo
 * tempo real a 30, 60 ou 144 fps.
 */
export function approachFactor(deltaSeconds: number, tau: number): number {
  if (!(tau > 0)) return 1;
  if (deltaSeconds <= 0) return 0;
  return 1 - Math.exp(-deltaSeconds / tau);
}

/* ═══════════════════════════════════════════════════════════════════════════
   Adjacência da malha — o grafo por onde a frente do plexus anda
   ═══════════════════════════════════════════════════════════════════════════ */

export interface MeshAdjacency {
  /** Adjacência dos vértices SOLDADOS. */
  readonly graph: PlexusGraph;
  /** Para cada vértice não indexado, o índice do vértice soldado dele. */
  readonly weld: Int32Array;
  /** Posições dos vértices soldados, 3 floats cada. */
  readonly points: Float32Array;
}

/**
 * Solda os vértices coincidentes e monta a adjacência a partir dos triângulos.
 *
 * A malha do reservatório é não indexada de propósito (as normais precisam sair
 * planas por face), então cada triângulo carrega três vértices só dele e a
 * "vizinhança" não existe no buffer: dois triângulos que dividem uma aresta têm
 * quatro vértices distintos na mesma posição. Sem soldar, o grafo seria uma
 * poeira de triângulos soltos e a frente do plexus morreria no primeiro salto.
 *
 * O `quantum` é a resolução da solda. As coordenadas saem normalizadas em
 * `[-1, 1]` e os cantos coincidentes são o MESMO número em ponto flutuante
 * (vêm do mesmo `grid.top[j][i]`), então qualquer quantum abaixo da aresta do
 * triângulo serve; 1e-5 é folgado nos dois lados.
 */
export function buildMeshAdjacency(
  positions: Float32Array,
  quantum = 1e-5,
): MeshAdjacency {
  const count = Math.floor(positions.length / 3);
  const weld = new Int32Array(count);
  const index = new Map<string, number>();
  const points: number[] = [];
  const inv = 1 / quantum;

  for (let v = 0; v < count; v += 1) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    const key = `${Math.round(x * inv)}|${Math.round(y * inv)}|${Math.round(z * inv)}`;
    let id = index.get(key);
    if (id === undefined) {
      id = points.length / 3;
      index.set(key, id);
      points.push(x, y, z);
    }
    weld[v] = id;
  }

  const edges: [number, number][] = [];
  for (let t = 0; t + 2 < count; t += 3) {
    const a = weld[t];
    const b = weld[t + 1];
    const c = weld[t + 2];
    edges.push([a, b], [b, c], [c, a]);
  }

  return {
    graph: graphFromEdges(points.length / 3, edges),
    weld,
    points: new Float32Array(points),
  };
}

/**
 * Cache da adjacência, uma entrada por campo. Trocar de campo (a seta) desmonta
 * a malha e monta outra; sem o cache, voltar ao campo anterior pagaria a solda
 * de novo. Chaveado pelo nome do campo, que é o mesmo `key` do React.
 */
const ADJACENCY_CACHE = new Map<string, MeshAdjacency>();

/** A adjacência do campo, construída na primeira vez e reusada depois. */
export function meshAdjacency(
  fieldKey: string,
  positions: Float32Array,
): MeshAdjacency {
  const cached = ADJACENCY_CACHE.get(fieldKey);
  if (cached && cached.weld.length === positions.length / 3) return cached;
  const built = buildMeshAdjacency(positions);
  ADJACENCY_CACHE.set(fieldKey, built);
  return built;
}

/** Só para teste: esvazia o cache entre casos. */
export function clearAdjacencyCache(): void {
  ADJACENCY_CACHE.clear();
}

/** O vértice soldado mais próximo de um ponto, em espaço local da malha. */
export function nearestVertex(
  points: Float32Array,
  x: number,
  y: number,
  z: number,
): number {
  let best = -1;
  let bestDistance = Infinity;
  const count = Math.floor(points.length / 3);
  for (let v = 0; v < count; v += 1) {
    const dx = points[v * 3] - x;
    const dy = points[v * 3 + 1] - y;
    const dz = points[v * 3 + 2] - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < bestDistance) {
      bestDistance = d;
      best = v;
    }
  }
  return best;
}

/**
 * Distância em saltos de cada vértice até `origin`, completa.
 *
 * Sai de `plexus-front` — a frente é empurrada até esgotar o grafo e a tabela
 * de distâncias dela é a resposta. Não há BFS reimplementado aqui: a lei é a do
 * módulo testado, e o que este arquivo faz é apenas adiantá-la, porque o tempo
 * do shader anda no uniform e não no atributo.
 *
 * Vértice inalcançável (malha com ilhas) recebe {@link PLEXUS_FAR}.
 */
export function plexusDistances(
  graph: PlexusGraph,
  origin: number,
): Float32Array {
  let state = createPlexusFront(graph, origin);
  let guard = graph.length + 2;
  while (!state.done && guard > 0) {
    state = advanceFront(state, PLEXUS_HOP_MS);
    guard -= 1;
  }
  const out = new Float32Array(graph.length);
  for (let v = 0; v < graph.length; v += 1) {
    const d = state.distance[v];
    out[v] = d === PLEXUS_UNREACHED ? PLEXUS_FAR : d;
  }
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   O atributo do plexus
   ═══════════════════════════════════════════════════════════════════════════ */

/** Nome do atributo, compartilhado entre a geometria e o vertex shader. */
export const PLEXUS_ATTRIBUTE = "aPlexusHop";

/**
 * Enxerta em `geometry` o atributo `vec2` das duas frentes, cheio de
 * {@link PLEXUS_FAR} — isto é, tudo apagado. Chamado uma vez, junto com a
 * criação do material; depois só o conteúdo muda, quando um pulso nasce.
 */
export function attachPlexusAttribute(geometry: BufferGeometry): BufferAttribute {
  const count = geometry.getAttribute("position").count;
  const data = new Float32Array(count * PLEXUS_SLOTS).fill(PLEXUS_FAR);
  const attribute = new BufferAttribute(data, PLEXUS_SLOTS);
  attribute.setUsage(DynamicDrawUsage);
  geometry.setAttribute(PLEXUS_ATTRIBUTE, attribute);
  return attribute;
}

/**
 * Escreve, no lugar `slot`, a distância em saltos de cada vértice não indexado.
 * Uma passada sobre `weld`, só quando um pulso nasce — não por quadro.
 */
export function writePlexusSlot(
  attribute: BufferAttribute,
  slot: number,
  weld: Int32Array,
  distances: Float32Array,
): void {
  const data = attribute.array as Float32Array;
  for (let v = 0; v < weld.length; v += 1) {
    data[v * PLEXUS_SLOTS + slot] = distances[weld[v]];
  }
  attribute.needsUpdate = true;
}

/* ═══════════════════════════════════════════════════════════════════════════
   O ruído da advecção
   ═══════════════════════════════════════════════════════════════════════════ */

/** PRNG determinístico — o ruído precisa ser o mesmo em toda máquina. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothFade(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Ruído de valor bilinear e PERIÓDICO, em dois canais independentes (`r` e
 * `g`), que é o que o shader lê como deslocamento `(x, y)`.
 *
 * Periódico porque a textura entra com `RepeatWrapping` e a UV é multiplicada
 * por `SPLAT_ADVECT_SCALE = 3`: uma emenda visível viraria uma linha reta
 * atravessando o rastro. A célula divide o lado, então o retículo fecha.
 */
export function buildAdvectNoise(
  size = FROST_NOISE_SIZE,
  cell = FROST_NOISE_CELL,
  seed = 0x5eed,
): Uint8Array {
  const cells = Math.max(1, Math.round(size / cell));
  const random = mulberry32(seed);
  const lattice = new Float32Array(cells * cells * 2);
  for (let i = 0; i < lattice.length; i += 1) lattice[i] = random();

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const x0 = Math.floor(fx) % cells;
      const y0 = Math.floor(fy) % cells;
      const x1 = (x0 + 1) % cells;
      const y1 = (y0 + 1) % cells;
      const tx = smoothFade(fx - Math.floor(fx));
      const ty = smoothFade(fy - Math.floor(fy));
      const at = (cx: number, cy: number, c: number): number =>
        lattice[(cy * cells + cx) * 2 + c];
      for (let c = 0; c < 2; c += 1) {
        const top = at(x0, y0, c) + (at(x1, y0, c) - at(x0, y0, c)) * tx;
        const bottom = at(x0, y1, c) + (at(x1, y1, c) - at(x0, y1, c)) * tx;
        const value = top + (bottom - top) * ty;
        data[(y * size + x) * 4 + c] = Math.round(clamp01(value) * 255);
      }
      data[(y * size + x) * 4 + 2] = 0;
      data[(y * size + x) * 4 + 3] = 255;
    }
  }
  return data;
}

function createAdvectTexture(): DataTexture {
  const texture = new DataTexture(
    buildAdvectNoise(),
    FROST_NOISE_SIZE,
    FROST_NOISE_SIZE,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Textura 1×1 preta: o valor de `uFrost` antes de existir buffer nenhum. */
function createEmptyFrost(): DataTexture {
  const texture = new DataTexture(
    new Uint8Array([0, 0, 0, 255]),
    1,
    1,
    RGBAFormat,
    UnsignedByteType,
  );
  texture.colorSpace = NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/* ═══════════════════════════════════════════════════════════════════════════
   O buffer ping-pong
   ═══════════════════════════════════════════════════════════════════════════ */

export interface FrostSplat {
  /** UV do cursor no quadro anterior. */
  readonly prev: SplatPoint;
  /** UV do cursor neste quadro. O splat pinta o segmento `prev → curr`. */
  readonly curr: SplatPoint;
  /** Raio em UV — de `splatRadius(velocidade)`, calculado na CPU. */
  readonly radius: number;
}

/**
 * O ping-pong do rastro: dois render targets, um quad de tela cheia e o GLSL de
 * `@/lib/glsl/splat.glsl`.
 *
 * ## Meia precisão não é enfeite
 * Em `RGBA8` o passo do formato é 1/255 ≈ 0,0039. O decaimento de 0,985 por
 * quadro tira `0,015 · valor` — e para `valor < 0,26` isso já é MENOS que meio
 * passo do formato: o arredondamento devolve o mesmo byte, a conta empata e a
 * mancha GRUDA na tela em vez de apagar. É a preocupação (2) do
 * `splat-core-report.md`, e é a armadilha mais provável desta integração.
 * Por isso o alvo é `HalfFloatType`; se a máquina não puder renderizar em meia
 * precisão, {@link FrostBuffer.supported} passa a `false` e quem chama desliga
 * o efeito de rastro em vez de mostrar uma mancha presa.
 */
export class FrostBuffer {
  readonly size: number;
  readonly texel: Vector2;

  private read: WebGLRenderTarget | null = null;
  private write: WebGLRenderTarget | null = null;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh;
  private readonly material: RawShaderMaterial;
  private readonly advect: DataTexture;
  private readonly empty: DataTexture;
  private probed = false;
  private ok = false;

  constructor(size = FROST_SIZE) {
    this.size = size;
    this.texel = new Vector2(1 / size, 1 / size);
    this.advect = createAdvectTexture();
    this.empty = createEmptyFrost();

    this.material = new RawShaderMaterial({
      vertexShader: SPLAT_QUAD_VERTEX,
      fragmentShader: SPLAT_PROPAGATION_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tBuffer: { value: this.empty as Texture },
        tAdvect: { value: this.advect as Texture },
        uTexel: { value: this.texel },
        uSplatPrevCoords: { value: new Vector2(0.5, 0.5) },
        uSplatCoords: { value: new Vector2(0.5, 0.5) },
        uRadius: { value: 0 },
        uAdvect: { value: FROST_ADVECT_STRENGTH },
      },
    });

    this.quad = new Mesh(new PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** A textura que o material do campo deve ler NESTE quadro. */
  get texture(): Texture {
    return this.read ? this.read.texture : this.empty;
  }

  /** Falso quando a máquina não renderiza em meia precisão — ver o cabeçalho. */
  get supported(): boolean {
    return this.ok;
  }

  private target(): WebGLRenderTarget {
    return new WebGLRenderTarget(this.size, this.size, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
      colorSpace: NoColorSpace,
    });
  }

  /**
   * Cria os dois alvos, uma vez, quando houver renderizador. A capacidade é
   * consultada aqui e não no construtor porque o construtor roda no `useMemo`,
   * antes de existir contexto.
   */
  private ensure(renderer: WebGLRenderer): boolean {
    if (this.probed) return this.ok;
    this.probed = true;
    const extensions = renderer.extensions;
    const renderable =
      extensions.has("EXT_color_buffer_float") ||
      extensions.has("EXT_color_buffer_half_float");
    if (!renderable) {
      this.ok = false;
      return false;
    }
    this.read = this.target();
    this.write = this.target();
    this.ok = true;
    this.clear(renderer);
    return true;
  }

  /**
   * Um quadro do rastro. Devolve a textura a ler, ou `null` quando o efeito
   * não pôde ser ligado nesta máquina.
   *
   * O alvo corrente do renderizador é guardado e devolvido: este passo roda no
   * meio do laço de quadro do R3F, e deixar o alvo trocado apagaria a cena.
   */
  step(renderer: WebGLRenderer, splat: FrostSplat): Texture | null {
    if (!this.ensure(renderer)) return null;
    const read = this.read;
    const write = this.write;
    if (!read || !write) return null;

    const uniforms = this.material.uniforms;
    uniforms.tBuffer.value = read.texture;
    (uniforms.uSplatPrevCoords.value as Vector2).set(splat.prev.u, splat.prev.v);
    (uniforms.uSplatCoords.value as Vector2).set(splat.curr.u, splat.curr.v);
    uniforms.uRadius.value = splat.radius;

    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(write);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previous);

    this.read = write;
    this.write = read;
    return this.read.texture;
  }

  /** Zera os dois lados. É o que a troca de campo chama. */
  clear(renderer: WebGLRenderer): void {
    if (!this.read || !this.write) return;
    const previousTarget = renderer.getRenderTarget();
    const previousColor = renderer.getClearColor(new Color());
    const previousAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const target of [this.read, this.write]) {
      renderer.setRenderTarget(target);
      renderer.clear(true, false, false);
    }
    renderer.setRenderTarget(previousTarget);
    renderer.setClearColor(previousColor, previousAlpha);
  }

  dispose(): void {
    this.read?.dispose();
    this.write?.dispose();
    this.read = null;
    this.write = null;
    this.quad.geometry.dispose();
    this.material.dispose();
    this.advect.dispose();
    this.empty.dispose();
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   Uniforms do material
   ═══════════════════════════════════════════════════════════════════════════ */

export interface HighlightUniforms {
  /** O buffer do rastro: `r` = mancha, `g` = rim. */
  uFrost: { value: Texture };
  /** `1 / lado` do buffer — o passo das taps do gradiente. */
  uFrostTexel: { value: Vector2 };
  /** Canto mínimo da malha, em espaço local. Base da UV planar. */
  uBoundsMin: { value: Vector3 };
  /** Extensão da malha, em espaço local. Escala da UV planar. */
  uBoundsSize: { value: Vector3 };
  /** Presença do ponteiro sobre o objeto, em `[0, 1]`. */
  uPresence: { value: number };
  /** Espessura da aresta, em múltiplos de `fwidth`. */
  uEdge: { value: number };
  /** Idade, em saltos, de cada uma das duas frentes do plexus. */
  uPlexusAge: { value: Vector2 };
  /** Apagamento de cada frente no fim da vida dela. */
  uPlexusFade: { value: Vector2 };
}

/* ═══════════════════════════════════════════════════════════════════════════
   Trechos de shader

   TODO o GLSL abaixo é ASCII puro, comentários inclusive. A especificação do
   WebGL 1 manda `shaderSource` gerar `INVALID_VALUE` diante de qualquer
   caractere fora do conjunto do GLSL ES 1.00, e isso vale ATE DENTRO DE
   COMENTARIO — um acento aqui apagaria a cena inteira na maquina que cair no
   WebGL 1. Ha teste que falha se um byte nao-ASCII entrar.
   ═══════════════════════════════════════════════════════════════════════════ */

const VERTEX_PARS = /* glsl */ `
attribute vec3 aBarycentric;
attribute float aDepth;
attribute float aFacetSeed;
attribute vec2 aPlexusHop;

uniform vec3 uBoundsMin;
uniform vec3 uBoundsSize;
uniform vec2 uPlexusAge;
uniform vec2 uPlexusFade;

varying vec3 vBary;
varying float vDepth;
varying vec3 vFacetNormal;
varying vec3 vViewRay;
varying float vFacet;
varying vec2 vFrostUv;
varying vec2 vPlexus;
varying vec3 vTangentU;
varying vec3 vTangentV;
`;

/**
 * `normal`, `normalMatrix` e `modelViewMatrix` são declarados pelo prefixo que
 * o three injeta em todo material não-bruto, então este trecho não depende de
 * nenhum chunk interno.
 *
 * Três coisas nascem aqui, e nenhuma poderia nascer no fragment:
 *
 * • **`vFrostUv`** — a UV planar derivada de `position` e dos limites. Não há
 *   atributo `uv` na geometria (ver {@link planarUv}), e derivá-la aqui é o que
 *   evita tocar em `volve-geometry.ts`.
 * • **`vPlexus`** — a lei de {@link plexusIntensity} para as duas frentes, com
 *   o tempo vindo do uniform e a distância do atributo. Calculada por VÉRTICE
 *   de propósito: interpolada dentro do triângulo, ela acende a ARESTA de forma
 *   contínua entre dois vértices que a frente já alcançou — que é o "ponto a
 *   ponto" do bundle.
 * • **`vFacet`** — o hash da normal. A geometria é não indexada e
 *   `computeVertexNormals` dá a cada vértice a normal da própria face, então o
 *   varying chega constante dentro da face. Calculado no fragment, o mesmo hash
 *   amplificaria o ruído de interpolação por 43758 e viraria chuvisco.
 */
const VERTEX_MAIN = /* glsl */ `
vBary = aBarycentric;
vDepth = aDepth;
vFacetNormal = normalize(normalMatrix * normal);
vViewRay = -(modelViewMatrix * vec4(position, 1.0)).xyz;
// Stable, geometry-authored per-triangle seed. No time oscillator means no shimmer.
vFacet = aFacetSeed;

// UV planar XZ, normalizada pelos limites da malha. uBoundsSize nunca chega
// zerado: quem escreve o uniform substitui zero por um.
vFrostUv = clamp((position.xz - uBoundsMin.xz) / uBoundsSize.xz, 0.0, 1.0);

// Base tangente do relevo, em espaco de vista. E ao longo dela que a normal e
// inclinada pelo gradiente da mancha, no fragment.
vTangentU = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
vTangentV = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));

// A frente do plexus: frontIntensity() de plexus-front.ts, com o estado
// desmontado em uniform (tempo) e atributo (distancia em saltos).
vec2 plexusAge = uPlexusAge - aPlexusHop;
vec2 plexusRise = clamp(plexusAge, 0.0, 1.0);
vec2 plexusFall = clamp(1.0 - (plexusAge - 1.0) / ${PLEXUS_TRAIL_HOPS.toFixed(1)}, 0.0, 1.0);
vPlexus = plexusRise * plexusFall * uPlexusFade;
`;

/**
 * Turbo (Anton Mikhailov, Google AI Blog 2019) — aproximação polinomial de grau
 * 5, a mesma família de cor do `d3-scale-chromatic`. Turbo é o único colormap
 * do sistema (restrição 6).
 *
 * `hFrostTilt` devolve a INCLINAÇÃO da normal, não uma cor: é o gradiente da
 * mancha projetado na base tangente, com o ganho que o chamador escolhe.
 */
const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uFrost;
uniform vec2 uFrostTexel;
uniform float uPresence;
uniform float uEdge;

varying vec3 vBary;
varying float vDepth;
varying vec3 vFacetNormal;
varying vec3 vViewRay;
varying float vFacet;
varying vec2 vFrostUv;
varying vec2 vPlexus;
varying vec3 vTangentU;
varying vec3 vTangentV;

vec3 turbo(float t) {
  t = clamp(t, 0.0, 1.0);
  vec4 poly = vec4(1.0, t, t * t, t * t * t);
  vec2 tail = vec2(poly.z * poly.z, poly.z * poly.w);
  vec3 rgb = vec3(
    dot(poly, vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234)) +
      dot(tail, vec2(-152.94239396, 59.28637943)),
    dot(poly, vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333)) +
      dot(tail, vec2(4.27729857, 2.82956604)),
    dot(poly, vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771)) +
      dot(tail, vec2(-89.90310912, 27.34824973))
  );
  return clamp(rgb, 0.0, 1.0);
}

// Gradiente central da mancha (canal r), em UV. Quatro taps.
vec2 hFrostGradient() {
  vec2 tx = uFrostTexel;
  float l = texture2D(uFrost, vFrostUv - vec2(tx.x, 0.0)).r;
  float r = texture2D(uFrost, vFrostUv + vec2(tx.x, 0.0)).r;
  float d = texture2D(uFrost, vFrostUv - vec2(0.0, tx.y)).r;
  float u = texture2D(uFrost, vFrostUv + vec2(0.0, tx.y)).r;
  return vec2(r - l, u - d) * 0.5;
}

// A inclinacao aplicada a normal. Escalar de ganho vezes o gradiente, na base
// tangente do relevo. Geometria, nao cor: nenhum canal e tratado diferente
// de outro em lugar nenhum deste bloco.
vec3 hFrostTilt(float gain) {
  vec2 g = hFrostGradient();
  float facet = mix(${FACET_MIN.toFixed(2)}, 1.0, vFacet);
  return (vTangentU * g.x + vTangentV * g.y) * (gain * facet * uPresence);
}

vec3 hScreen(vec3 c, float lift) {
  return c + lift * (1.0 - c);
}
`;

/**
 * Bloco 1 — a normal da ILUMINAÇÃO, comandada pelo **rim** (canal `g`).
 *
 * Colado logo depois de `<normal_fragment_maps>`, onde `normal` já é a normal
 * final do fragmento e ainda faltam o Fresnel, o ambiente e a transmissão. A
 * crista da onda (e só ela: o `rim` é positivo apenas onde o valor SUBIU neste
 * quadro) inclina a superfície, e o que o olho lê é a onda percorrendo o
 * sólido — sem que uma única componente de cor tenha sido escrita.
 */
const FRAGMENT_NORMAL = /* glsl */ `
{
  float frostRim = max(texture2D(uFrost, vFrostUv).g, 0.0);
  normal = normalize(normal - hFrostTilt(${FROST_RIM_TILT.toFixed(2)} * frostRim));
}
`;

/**
 * Bloco 2 — a normal da REFRAÇÃO, comandada pelo **valor** (canal `r`).
 *
 * Colado depois de `<aomap_fragment>`, isto é, imediatamente antes de
 * `<transmission_fragment>`. Ali a única coisa que ainda lê `normal` é
 * `getIBLVolumeRefraction(n, ...)`, que calcula `refract()` e converte o raio
 * em UV de tela para amostrar o alvo de transmissão. Inclinar a normal AQUI é,
 * ponto a ponto, o `uv += (r*2-1) * k2` do bundle: o fundo visto através do
 * sólido escorrega por onde a mancha passou.
 *
 * `r*2-1` do bundle vira `r` centrado da mesma forma: o gradiente de `r` já é a
 * derivada, então o termo constante `-1` desaparece na conta e o que sobra é o
 * ganho vezes o valor local.
 */
const FRAGMENT_REFRACTION = /* glsl */ `
{
  float frostValue = texture2D(uFrost, vFrostUv).r;
  normal = normalize(normal - hFrostTilt(${FROST_REFRACT_TILT.toFixed(2)} * frostValue));
}
`;

/**
 * Bloco 3 — a cor de campo e o TRAÇO.
 *
 * Aqui existe exatamente uma operação de cor: `hScreen`, o
 * {@link screenLift} — a mesma aplicação afim nos três canais, com a mesma
 * prova de matiz do `a4-report.md`. O que ela recebe é o traço da aresta
 * baricêntrica, aceso pela frente do plexus (`vPlexus`) e comprimido por
 * Reinhard. Não há halo, não há especular somado, não há Fresnel somado: o
 * "lightning que vai clareando onde o mouse passa" saiu inteiro.
 *
 * O bloco vive dentro de chaves: ele é colado no fim do `main` do
 * `meshphysical_frag`, onde já existem dezenas de locais dos chunks do three, e
 * isolar o escopo impede que uma colisão de nome numa versão futura da
 * biblioteca derrube a compilação.
 */
const FRAGMENT_MAIN = /* glsl */ `
{
vec3 tint = turbo(vDepth);
gl_FragColor.rgb = mix(gl_FragColor.rgb, tint, 0.55);

// Aresta baricentrica: o traco da triangulacao, sem segunda passada de desenho.
float bary = min(min(vBary.x, vBary.y), vBary.z);
float edge = 1.0 - smoothstep(0.0, fwidth(bary) * uEdge, bary);

// A frente do plexus: o maximo entre as duas frentes vivas.
float front = max(vPlexus.x, vPlexus.y);

float rawTrace = edge * (${EDGE_BASE.toFixed(2)} + ${EDGE_GAIN.toFixed(2)} * front * uPresence);
rawTrace = max(rawTrace, 0.0);

// Diamond facets follow only the view and the physical normal. They add one
// achromatic scalar to hScreen, so the data colormap's hue remains intact.
vec3 N = normalize(normal);
vec3 V = normalize(vViewRay);
vec3 H = normalize(V + vec3(
  ${SPEC_LIGHT[0].toFixed(6)},
  ${SPEC_LIGHT[1].toFixed(6)},
  ${SPEC_LIGHT[2].toFixed(6)}
));
float facetAngle = vFacet * 6.2831853;
vec3 crystalTilt = mat3(viewMatrix) * vec3(cos(facetAngle), 0.0, sin(facetAngle));
vec3 crystalN = normalize(N + crystalTilt * 0.16);
float diamond = pow(max(dot(crystalN, H), 0.0), 100.0);
vec3 crystalH = normalize(V + vec3(
  ${SPEC_SECONDARY_LIGHT[0].toFixed(6)},
  ${SPEC_SECONDARY_LIGHT[1].toFixed(6)},
  ${SPEC_SECONDARY_LIGHT[2].toFixed(6)}
));
diamond += 0.75 * pow(max(dot(crystalN, crystalH), 0.0), 130.0);
diamond *= mix(0.15, 1.0, smoothstep(0.45, 0.92, vFacet));

float diamondGain = ${DIAMOND_GAIN.toFixed(2)} +
  ${DIAMOND_MOTION_GAIN.toFixed(2)} * front * uPresence;
float rawLift = rawTrace + diamondGain * diamond;
float lift = rawLift / (1.0 + rawLift);

gl_FragColor.rgb = hScreen(gl_FragColor.rgb, lift);
}
`;

/** Exposto para teste: garante que o GLSL carrega as constantes deste módulo. */
export const FRAGMENT_SOURCE = `${FRAGMENT_PARS}\n${FRAGMENT_NORMAL}\n${FRAGMENT_REFRACTION}\n${FRAGMENT_MAIN}`;

/** Exposto para teste. */
export const VERTEX_SOURCE = `${VERTEX_PARS}\n${VERTEX_MAIN}`;

/* Expostos para o arnês de GPU do relatório: a prova de matiz compila SÓ o
   bloco de traço, e a medição de custo precisa dos três blocos separados para
   montar um programa mínimo com exatamente o código que a cena injeta. */
export const FRAGMENT_PARS_BLOCK = FRAGMENT_PARS;
export const FRAGMENT_NORMAL_BLOCK = FRAGMENT_NORMAL;
export const FRAGMENT_REFRACTION_BLOCK = FRAGMENT_REFRACTION;
export const FRAGMENT_TRACE_BLOCK = FRAGMENT_MAIN;
export const VERTEX_PARS_BLOCK = VERTEX_PARS;
export const VERTEX_MAIN_BLOCK = VERTEX_MAIN;

/* ═══════════════════════════════════════════════════════════════════════════
   Fábrica
   ═══════════════════════════════════════════════════════════════════════════ */

export function createHighlightMaterial(): {
  material: MeshPhysicalMaterial;
  uniforms: HighlightUniforms;
} {
  const fallbackFrost = createEmptyFrost();
  const uniforms: HighlightUniforms = {
    uFrost: { value: fallbackFrost },
    uFrostTexel: { value: new Vector2(1 / FROST_SIZE, 1 / FROST_SIZE) },
    uBoundsMin: { value: new Vector3(-1, -1, -1) },
    uBoundsSize: { value: new Vector3(2, 2, 2) },
    uPresence: { value: 0 },
    uEdge: { value: EDGE_WIDTH },
    uPlexusAge: { value: new Vector2(0, 0) },
    uPlexusFade: { value: new Vector2(0, 0) },
  };

  const material = new MeshPhysicalMaterial({
    color: 0x0a0a0c,
    transmission: 0.72,
    thickness: 0.9,
    roughness: 0.12,
    metalness: 0,
    ior: 1.46,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    transparent: true,
    side: DoubleSide,
  });

  // The live uniform may become a render-target texture owned by FrostBuffer.
  // Release only this factory's fallback, including the opening mark's copy.
  const releaseFallback = () => {
    fallbackFrost.dispose();
    material.removeEventListener("dispose", releaseFallback);
  };
  material.addEventListener("dispose", releaseFallback);

  // A marca sólida da abertura usa este mesmo material e NÃO tem o atributo do
  // plexus (é outra geometria, de outro arquivo, que este agente não pode
  // tocar). Sem um valor padrão o atributo chegaria indefinido; com ele chega
  // zero — e `uPlexusAge` também é zero lá, então a frente vale exatamente 0.
  // `defaultAttributeValues` existe em todo material em tempo de execução (o
  // `WebGLBindingStates` do three o consulta para qualquer material), mas só a
  // declaração de `ShaderMaterial` o expõe nos tipos — daí o estreitamento.
  (
    material as unknown as {
      defaultAttributeValues?: Record<string, readonly number[]>;
    }
  ).defaultAttributeValues = {
    [PLEXUS_ATTRIBUTE]: [PLEXUS_FAR, PLEXUS_FAR],
    aFacetSeed: [0.5],
  };

  material.onBeforeCompile = (shader) => {
    // Enxertar (não substituir): o material clona `shader.uniforms`, mas as
    // referências dos objetos sobrevivem ao clone raso — é por isso que o
    // componente consegue escrever em `uniforms.uPresence.value` e o shader ler.
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERTEX_PARS}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${VERTEX_MAIN}`);

    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FRAGMENT_PARS}`)
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>\n${FRAGMENT_NORMAL}`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>\n${FRAGMENT_REFRACTION}`,
      )
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>\n${FRAGMENT_MAIN}`,
      );
  };

  // Sem isto o three recompila o programa a cada mudança de material.
  material.customProgramCacheKey = () => "volve-frost";

  return { material, uniforms };
}
