/**
 * O texto GLSL do passo de propagação do rastro de cursor.
 *
 * Este arquivo NÃO liga nada: ele só monta a string do shader. Quem cria o
 * `WebGLRenderTarget` e o ping-pong é outro módulo — aqui mora apenas o texto,
 * para que ele possa ser lido, difado e testado sem uma GPU por perto.
 *
 * ## Regra dura: ASCII puro dentro do GLSL
 * O compilador do WebGL 1 (GLSL ES 1.00) rejeita qualquer caractere fora do
 * conjunto da especificação — inclusive DENTRO de comentário. Um "ç" ou um "—"
 * num comentário já derrubou uma cena inteira neste projeto: o programa falha
 * na compilação e o canvas fica preto, sem erro visível na página. Por isso os
 * comentários do shader abaixo estão em português SEM acento, e há um teste que
 * falha se um byte não-ASCII entrar aqui.
 *
 * ## Fonte única das constantes
 * Nada de número solto: {@link SPLAT_DECAY} e {@link SPLAT_ADVECT_SCALE} vêm de
 * `src/lib/splat-field.ts`, o mesmo módulo que os testes prendem. Mudar a
 * constante lá muda o shader aqui, sem chance de os dois divergirem.
 *
 * O passo implementado é exatamente o de `stepSplatField`, na mesma ordem:
 * propaga por `max`, soma o splat do segmento, decai, satura, e grava
 * `rim = novo − anterior` no canal `g`.
 */

import { SPLAT_ADVECT_SCALE, SPLAT_DECAY } from "@/lib/splat-field";

/**
 * Um número em literal float do GLSL — sempre com ponto decimal, porque
 * `float x = 3;` é erro de compilação em GLSL ES 1.00.
 */
function glslFloat(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`glslFloat: valor não finito (${value})`);
  }
  const text = String(value);
  return text.includes(".") || text.includes("e") ? text : `${text}.0`;
}

/** Vertex shader do quad de tela cheia. Só repassa a UV. */
export const SPLAT_QUAD_VERTEX = `
precision highp float;

attribute vec3 position;
attribute vec2 uv;

varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`.trim();

/**
 * Fragment shader do passo de propagação.
 *
 * Uniforms esperados:
 * - `tBuffer` — o lado lido do ping-pong (`r` = valor, `g` = rim);
 * - `tAdvect` — ruído que desloca as taps;
 * - `uTexel` — `1 / tamanho` do render target;
 * - `uSplatPrevCoords` / `uSplatCoords` — extremos do segmento pintado, em UV;
 * - `uRadius` — raio do splat, já calculado na CPU por `splatRadius()`;
 * - `uAdvect` — força da advecção, em texels (0 desliga).
 */
export const SPLAT_PROPAGATION_FRAGMENT = `
precision highp float;

// Passo de propagacao do rastro de cursor (igloo.inc, bundle lido em
// 2026-09-04). A referencia testavel em CPU esta em src/lib/splat-field.ts;
// este shader tem de reproduzi-la na mesma ordem.
//
// ATENCAO: comentario aqui e ASCII puro. GLSL ES 1.00 recusa byte fora da
// especificacao ate dentro de comentario, e a cena inteira falha em silencio.

uniform sampler2D tBuffer;
uniform sampler2D tAdvect;
uniform vec2 uTexel;
uniform vec2 uSplatPrevCoords;
uniform vec2 uSplatCoords;
uniform float uRadius;
uniform float uAdvect;

varying vec2 vUv;

const float DECAY = ${glslFloat(SPLAT_DECAY)};
const float ADVECT_SCALE = ${glslFloat(SPLAT_ADVECT_SCALE)};

// Queda do splat: cheio no traco, zero na borda. cubicIn do gsap.
float cubicIn(float x) {
  return x * x * x;
}

// Distancia de um ponto ao segmento a->b. Segmento degenerado vira ponto.
float distanceToSegment(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  float len2 = dot(ab, ab);
  float t = len2 > 0.0 ? clamp(dot(p - a, ab) / len2, 0.0, 1.0) : 0.0;
  return distance(p, a + ab * t);
}

void main() {
  // Advecao: o ruido empurra as taps, e o espalhamento deixa de ser um losango
  // geometrico. uAdvect = 0.0 volta a propagacao alinhada a grade.
  vec2 noise = texture2D(tAdvect, vUv * ADVECT_SCALE).rg * 2.0 - 1.0;
  vec2 uv = vUv + noise * uTexel * uAdvect;

  // Propagacao: max do proprio texel e das quatro taps vizinhas. O termo
  // central e explicito de proposito -- sem ele o texel aceso apaga no quadro
  // seguinte e o rastro pisca em xadrez.
  float c = texture2D(tBuffer, uv).r;
  float l = texture2D(tBuffer, uv - vec2(uTexel.x, 0.0)).r;
  float r = texture2D(tBuffer, uv + vec2(uTexel.x, 0.0)).r;
  float t = texture2D(tBuffer, uv + vec2(0.0, uTexel.y)).r;
  float b = texture2D(tBuffer, uv - vec2(0.0, uTexel.y)).r;
  float next = max(max(max(c, l), max(r, t)), b);

  // Splat: pinta o SEGMENTO entre a UV do quadro anterior e a atual, para que
  // um cursor rapido deixe traco continuo em vez de bolinhas separadas.
  if (uRadius > 0.0) {
    float d = distanceToSegment(vUv, uSplatPrevCoords, uSplatCoords);
    next += cubicIn(clamp(1.0 - d / uRadius, 0.0, 1.0));
  }

  next = min(next * DECAY, 1.0);

  // Canal g: o rim, quanto o valor SUBIU neste quadro. E ele que o olho le
  // como onda percorrendo a superficie; a mancha cheia atras e sutil.
  float previous = texture2D(tBuffer, vUv).r;

  gl_FragColor = vec4(next, next - previous, 0.0, 1.0);
}
`.trim();
