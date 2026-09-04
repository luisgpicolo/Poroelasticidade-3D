/**
 * # splat-field — o núcleo matemático do rastro de cursor
 *
 * ## O que é
 * A simulação, em CPU e em precisão dupla, do buffer ping-pong que pinta o
 * rastro do cursor: uma mancha que se PROPAGA sozinha pelos vizinhos, é
 * empurrada por ruído, decai a cada quadro e grava dois canais — `r`, o valor
 * da mancha, e `g`, o *rim*: quanto o valor SUBIU neste quadro. É o rim que o
 * olho lê como "uma onda percorrendo a superfície"; a mancha cheia atrás dele é
 * sutil de propósito.
 *
 * ## De onde veio
 * Do bundle do igloo.inc (`App3D-f554a111.js`, three.js + gsap), lido em
 * 2026-09-04 — não de memória, não de um vídeo. O mecanismo extraído está em
 * `.superpowers/sdd/2026-09-04-cinema-e-defeitos/igloo-hover-brief.md`:
 *
 *   - render target ping-pong 2 × 512², sem depth;
 *   - propagação por `max` dos vizinhos, 1 texel por quadro, deslocada por uma
 *     textura de ruído (`tAdvect`, escala 3.0) — é o que torna o espalhamento
 *     orgânico em vez de um losango geométrico;
 *   - pintura de um SEGMENTO entre a UV do quadro anterior e a atual, com
 *     `radius = 0.05 * smoothstep(0.1, 1.0, velocidade)`;
 *   - velocidade `v += e*6; v *= 0.88; clamp 0..1; ease power4.out; lerp 0.1`,
 *     atualizada a cada ≥ 15 ms e zerada quando o cursor para;
 *   - decaimento `*= 0.985`.
 *
 * ## Como o shader deve usar este módulo
 * Este arquivo é a REFERÊNCIA: é ele que os testes prendem. O GLSL não pode
 * divergir dele por descuido, então:
 *
 *   1. Toda constante do efeito é exportada AQUI e em nenhum outro lugar.
 *      `src/lib/glsl/splat.glsl.ts` interpola essas mesmas constantes na string
 *      do shader — mudar {@link SPLAT_DECAY} muda os dois lados de uma vez.
 *   2. O passo do shader precisa reproduzir {@link stepSplatField} na ORDEM
 *      exata: propaga (`max`), soma o splat, multiplica pelo decaimento,
 *      satura em 1, e só então calcula `rim = novo − anterior`.
 *   3. O raio entra no shader como uniform já calculado por
 *      {@link splatRadius} sobre a velocidade de {@link cursorVelocity} — a
 *      conta de velocidade é de CPU (depende de eventos de ponteiro), a de
 *      propagação é de GPU.
 *   4. O buffer da GPU é `RGBA` de 8 bits ou half-float; aqui os canais são
 *      `Float64Array` porque o objetivo é medir a ÁLGEBRA sem o ruído da
 *      precisão. Ao comparar shader com referência, espere a tolerância do
 *      formato do render target, não `1e-9`.
 *
 * ## Uma divergência consciente, e por quê
 * O bundle escreve o `max` das QUATRO taps vizinhas. Ali cada tap é uma
 * amostragem bilinear deslocada por menos de um texel MAIS o deslocamento da
 * advecção, então o valor do próprio texel está dentro de toda tap: o termo
 * central existe, só não aparece escrito. Numa grade de CPU com vizinhos
 * inteiros ele desaparece — e a mancha passa a piscar em xadrez (o texel aceso
 * apaga no quadro seguinte, e o rim troca de sinal em todo lugar em vez de
 * marcar só a frente). Por isso {@link propagateMax} inclui o texel central
 * explicitamente. É a mesma operação; o que muda é que aqui ela precisa ser
 * dita. O GLSL gerado inclui o mesmo termo, pelo mesmo motivo.
 */

/* ═══════════════════════════════════════════════════════════════════════════
   Constantes do efeito — fonte única, compartilhada com o GLSL
   ═══════════════════════════════════════════════════════════════════════════ */

/** Decaimento por quadro da mancha. Bundle: `nextVal *= 0.985`. */
export const SPLAT_DECAY = 0.985;

/** Raio máximo do splat, em UV do buffer, à velocidade cheia. */
export const SPLAT_RADIUS_MAX = 0.05;

/** Início do `smoothstep` do raio: abaixo disso o cursor não pinta nada. */
// 0,1 → 0,05 e 1,0 → 0,8: medido com ponteiro REAL na malha de Volve
// (1 UV = 861 px a 1440): a 280 px/s o raio ia a 69% do maximo; com este
// par vai a 91%, e 200 px/s (movimento calmo) a 70%. O botao dominante e o
// EDGE_HIGH, nao o LOW. Os valores do igloo (0,1/1,0) eram para o objeto deles.
export const SPLAT_RADIUS_EDGE_LOW = 0.05;

/** Fim do `smoothstep` do raio: daqui para cima o raio é o máximo. */
export const SPLAT_RADIUS_EDGE_HIGH = 0.8;

/** Escala da textura de ruído que advecta a propagação (`tAdvect`). */
export const SPLAT_ADVECT_SCALE = 3.0;

/** Ganho do deslocamento do cursor na velocidade bruta: `v += e * 6`. */
export const CURSOR_VELOCITY_GAIN = 6;

/** Atrito da velocidade bruta a cada atualização: `v *= 0.88`. */
export const CURSOR_VELOCITY_FRICTION = 0.88;

/** Suavização da velocidade exibida em direção ao valor suavizado (`lerp`). */
export const CURSOR_VELOCITY_LERP = 0.1;

/** A velocidade só é atualizada a cada ≥ 15 ms — o gate do bundle. */
export const CURSOR_UPDATE_MIN_MS = 15;

/** Parado por mais que isto (em segundos), a velocidade zera. */
export const CURSOR_IDLE_RESET_S = 0.15;

/**
 * Deslocamento grande demais para ser movimento contínuo (troca de janela,
 * salto do ponteiro): zera em vez de disparar um splat gigante.
 */
export const CURSOR_JUMP_RESET = 0.3;

/* ═══════════════════════════════════════════════════════════════════════════
   Funções escalares — as mesmas que o GLSL tem embutidas
   ═══════════════════════════════════════════════════════════════════════════ */

/** Satura em `[0, 1]`. Equivale ao `clamp(x, 0.0, 1.0)` do GLSL. */
export function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

/** `smoothstep` do GLSL: hermite entre `edge0` e `edge1`. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Interpolação linear, na ordem do GLSL (`mix`). */
export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** `cubicIn` do gsap: `x³`. É a queda do splat da borda para o centro. */
export function cubicIn(x: number): number {
  return x * x * x;
}

/** `power4.out` do gsap: `1 − (1 − x)⁴`. */
export function easeOutQuart(x: number): number {
  const inv = 1 - x;
  return 1 - inv * inv * inv * inv;
}

/**
 * Raio do splat em função da velocidade suavizada do cursor.
 * Bundle: `0.05 * smoothstep(0.1, 1.0, v)` — parado pinta nada, rápido pinta
 * o disco inteiro.
 */
export function splatRadius(velocity: number): number {
  return (
    SPLAT_RADIUS_MAX *
    smoothstep(SPLAT_RADIUS_EDGE_LOW, SPLAT_RADIUS_EDGE_HIGH, velocity)
  );
}

/**
 * O operador de propagação: o valor de um texel no próximo quadro, antes do
 * splat e do decaimento.
 *
 * Ver a nota "uma divergência consciente" no topo do arquivo para o porquê do
 * `center` estar aqui.
 */
export function propagateMax(
  center: number,
  left: number,
  right: number,
  top: number,
  bottom: number,
): number {
  return Math.max(center, left, right, top, bottom);
}

/** Distância de um ponto ao segmento `a→b`. Segmento degenerado vira ponto. */
export function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 0) {
    t = clamp01(((px - ax) * dx + (py - ay) * dy) / len2);
  }
  const qx = ax + dx * t;
  const qy = ay + dy * t;
  return Math.hypot(px - qx, py - qy);
}

/**
 * Quanto o splat deposita a uma distância `d` do traço, com raio `radius`.
 * Cheio no traço, zero na borda, com queda `cubicIn`.
 */
export function splatFalloff(distance: number, radius: number): number {
  if (!(radius > 0)) return 0;
  return cubicIn(clamp01(1 - distance / radius));
}

/* ═══════════════════════════════════════════════════════════════════════════
   O buffer
   ═══════════════════════════════════════════════════════════════════════════ */

/** Coordenada dentro do buffer, em UV `[0, 1]`. */
export interface SplatPoint {
  readonly u: number;
  readonly v: number;
}

/**
 * A advecção: para a UV de um texel, o deslocamento (em UV) aplicado às taps
 * da propagação. Na GPU vem de uma textura de ruído; aqui é uma função para
 * que o teste possa fixá-la. Ausente = propagação alinhada à grade.
 */
export type AdvectField = (u: number, v: number) => readonly [number, number];

/** O buffer ping-pong da mancha. */
export interface SplatField {
  /** Lado do buffer, em texels. Quadrado, como o render target. */
  readonly size: number;
  /** Canal `r`: o valor da mancha no quadro corrente, `size × size`. */
  value: Float64Array;
  /** Canal `g`: `valor_novo − valor_anterior`. Positivo só na frente da onda. */
  rim: Float64Array;
  /** O outro lado do ping-pong. Detalhe de implementação; não leia daqui. */
  back: Float64Array;
}

/** O que um passo da simulação precisa saber. */
export interface SplatStepOptions {
  /** UV do cursor no quadro anterior. */
  readonly prev: SplatPoint;
  /** UV do cursor neste quadro. O splat pinta o segmento `prev → curr`. */
  readonly curr: SplatPoint;
  /** Raio do splat em UV — normalmente {@link splatRadius} da velocidade. */
  readonly radius: number;
  /** Decaimento por quadro — normalmente {@link SPLAT_DECAY}. */
  readonly decay: number;
  /** Deslocamento das taps da propagação. Ausente = sem advecção. */
  readonly advect?: AdvectField;
}

/** Índice linear do texel `(x, y)` num buffer de lado `size`. */
export function texelIndex(size: number, x: number, y: number): number {
  return y * size + x;
}

/** Cria um buffer zerado de lado `size` texels. */
export function createSplatField(size: number): SplatField {
  if (!Number.isInteger(size) || size < 2) {
    throw new RangeError(
      `createSplatField: o lado do buffer precisa ser um inteiro ≥ 2, veio ${size}`,
    );
  }
  const cells = size * size;
  return {
    size,
    value: new Float64Array(cells),
    rim: new Float64Array(cells),
    back: new Float64Array(cells),
  };
}

/** Leitura com borda grampeada (`CLAMP_TO_EDGE`), por índice inteiro. */
function readClamped(
  buffer: Float64Array,
  size: number,
  x: number,
  y: number,
): number {
  const cx = x < 0 ? 0 : x >= size ? size - 1 : x;
  const cy = y < 0 ? 0 : y >= size ? size - 1 : y;
  return buffer[cy * size + cx];
}

/** Amostragem bilinear em UV, com borda grampeada — o `texture2D` do shader. */
function sampleBilinear(
  buffer: Float64Array,
  size: number,
  u: number,
  v: number,
): number {
  const fx = u * size - 0.5;
  const fy = v * size - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const c00 = readClamped(buffer, size, x0, y0);
  const c10 = readClamped(buffer, size, x0 + 1, y0);
  const c01 = readClamped(buffer, size, x0, y0 + 1);
  const c11 = readClamped(buffer, size, x0 + 1, y0 + 1);
  return mix(mix(c00, c10, tx), mix(c01, c11, tx), ty);
}

/**
 * Um quadro da simulação, exatamente na ordem do shader:
 *
 * 1. **propaga** — `max` do texel e das quatro taps vizinhas (deslocadas pela
 *    advecção, quando houver);
 * 2. **pinta** — soma o splat do segmento `prev → curr`;
 * 3. **decai** — multiplica por `decay`;
 * 4. **satura** — `min(valor, 1)`;
 * 5. **rim** — grava `valor_novo − valor_anterior` no canal `g`.
 *
 * Escreve no lado de trás do ping-pong e troca os lados, de modo que
 * `field.value` e `field.rim` já valem o quadro novo ao retornar. O mesmo
 * objeto é devolvido, sem alocar — isto roda a 60 Hz.
 */
export function stepSplatField(
  field: SplatField,
  options: SplatStepOptions,
): SplatField {
  const { size, value, back, rim } = field;
  const { prev, curr, radius, decay, advect } = options;
  const texel = 1 / size;

  // A caixa que o splat pode alcançar, em texels. Fora dela nem calculamos a
  // distância ao segmento — são 262 mil texels num buffer de 512².
  const painting = radius > 0;
  const uMin = Math.min(prev.u, curr.u) - radius;
  const uMax = Math.max(prev.u, curr.u) + radius;
  const vMin = Math.min(prev.v, curr.v) - radius;
  const vMax = Math.max(prev.v, curr.v) + radius;
  const bx0 = Math.floor(uMin * size - 0.5);
  const bx1 = Math.ceil(uMax * size - 0.5);
  const by0 = Math.floor(vMin * size - 0.5);
  const by1 = Math.ceil(vMax * size - 0.5);

  for (let y = 0; y < size; y += 1) {
    const v = (y + 0.5) * texel;
    const inRow = painting && y >= by0 && y <= by1;
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      const u = (x + 0.5) * texel;

      let propagated: number;
      if (advect) {
        // Com advecção as taps caem entre texels: amostragem bilinear, como
        // na GPU. `SPLAT_ADVECT_SCALE` é a escala do ruído, aplicada por quem
        // fornece o campo — aqui só somamos o deslocamento.
        const [ax, ay] = advect(u, v);
        const su = u + ax;
        const sv = v + ay;
        propagated = propagateMax(
          sampleBilinear(value, size, su, sv),
          sampleBilinear(value, size, su - texel, sv),
          sampleBilinear(value, size, su + texel, sv),
          sampleBilinear(value, size, su, sv + texel),
          sampleBilinear(value, size, su, sv - texel),
        );
      } else {
        propagated = propagateMax(
          value[i],
          readClamped(value, size, x - 1, y),
          readClamped(value, size, x + 1, y),
          readClamped(value, size, x, y + 1),
          readClamped(value, size, x, y - 1),
        );
      }

      let next = propagated;
      if (inRow && x >= bx0 && x <= bx1) {
        next += splatFalloff(
          distanceToSegment(u, v, prev.u, prev.v, curr.u, curr.v),
          radius,
        );
      }
      next *= decay;
      if (next > 1) next = 1;

      back[i] = next;
      rim[i] = next - value[i];
    }
  }

  field.value = back;
  field.back = value;
  return field;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Velocidade do cursor
   ═══════════════════════════════════════════════════════════════════════════ */

/** O estado que a conta de velocidade carrega entre quadros. */
export interface CursorVelocityState {
  /** Velocidade bruta acumulada, antes do easing. Já saturada em `[0, 1]`. */
  readonly raw: number;
  /** A velocidade que o efeito usa: a bruta com `power4.out` e `lerp 0.1`. */
  readonly value: number;
  /** Milissegundos represados desde a última atualização aceita pelo gate. */
  readonly pendingMs: number;
  /** Segundos parado. Passando de {@link CURSOR_IDLE_RESET_S}, zera tudo. */
  readonly idleS: number;
}

/** Estado inicial: parado. */
export function createCursorVelocity(): CursorVelocityState {
  return { raw: 0, value: 0, pendingMs: 0, idleS: 0 };
}

/**
 * Um passo da velocidade do cursor, na ordem do bundle:
 * `v += e*6; v *= 0.88; clamp 0..1; ease power4.out; lerp 0.1`.
 *
 * @param state  estado do quadro anterior — não é modificado.
 * @param delta  deslocamento do cursor desde a última atualização, em UV.
 * @param dtMs   milissegundos desde a última chamada.
 *
 * Duas guardas, ambas do bundle:
 * - o **gate de 15 ms**: chamadas mais próximas que isso só acumulam tempo, e
 *   o deslocamento delas entra na próxima atualização (não se perde);
 * - o **reset**: parado por mais de {@link CURSOR_IDLE_RESET_S}, ou um salto
 *   maior que {@link CURSOR_JUMP_RESET}, zera a velocidade em vez de deixá-la
 *   escorrer.
 */
export function cursorVelocity(
  state: CursorVelocityState,
  delta: number,
  dtMs: number,
): CursorVelocityState {
  const step = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const moved = Number.isFinite(delta) && delta > 0 ? delta : 0;
  const pendingMs = state.pendingMs + step;

  // Gate: ainda não deu 15 ms. O tempo e o movimento ficam represados.
  if (pendingMs < CURSOR_UPDATE_MIN_MS) {
    return {
      raw: state.raw,
      value: state.value,
      pendingMs,
      idleS: state.idleS,
    };
  }

  const idleS = moved > 0 ? 0 : state.idleS + pendingMs / 1000;

  if (idleS > CURSOR_IDLE_RESET_S || moved > CURSOR_JUMP_RESET) {
    return { raw: 0, value: 0, pendingMs: 0, idleS };
  }

  const raw = clamp01(
    (state.raw + moved * CURSOR_VELOCITY_GAIN) * CURSOR_VELOCITY_FRICTION,
  );
  const value = mix(state.value, easeOutQuart(raw), CURSOR_VELOCITY_LERP);

  return { raw, value, pendingMs: 0, idleS };
}
