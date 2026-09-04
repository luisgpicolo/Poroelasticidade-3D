/**
 * Material do reservatório: vidro escuro tingido por profundidade em Turbo, com
 * as arestas das facetas desenhadas no fragment shader e um realce translúcido
 * que segue o cursor.
 *
 * O nome do arquivo é histórico. Não há mais "ripple": a versão anterior emitia
 * anéis de luz teal em disparos discretos e somava `uAccent` sobre a cor de
 * campo — três defeitos medidos, e todos foram removidos:
 *
 * 1. Somar teal (`#2dd4bf`) sobre Turbo desloca o matiz de tudo que o efeito
 *    toca. Turbo é o único colormap do sistema (restrição 6): um efeito que
 *    injeta cor mente sobre o campo que a cor representa. Agora o efeito é
 *    ACROMÁTICO — modula luminância, especular, Fresnel e aresta, nunca matiz.
 * 2. `RIPPLE_LIFE` 2,2 s × `RIPPLE_SPEED` 1,15 u/s dava 2,53 unidades de
 *    percurso, contra 2,75 de diagonal da malha inteira: cada onda atravessava
 *    o reservatório de ponta a ponta. Agora o realce é LOCAL, ancorado no
 *    cursor, com alcance de {@link CORE_RADIUS} / {@link WAKE_RADIUS}.
 * 3. As ondas nasciam em disparos discretos (intervalo + passo mínimo), então o
 *    efeito piscava em degraus. Agora não há emissão: dois centros perseguem a
 *    posição atual do ponteiro por suavização exponencial, quadro a quadro.
 *
 * A referência visual é o bloco de gelo do igloo.inc: luz e facetas, não cor.
 *
 * O shader entra por `onBeforeCompile` em cima de um `MeshPhysicalMaterial`.
 * Detalhe que custa caro se ignorado: o material clona `shader.uniforms` na
 * compilação, então os uniforms que o componente atualiza precisam ser criados
 * FORA e enxertados com `Object.assign` — assim o objeto guardado aqui é
 * exatamente o objeto que o programa lê a cada frame.
 *
 * O núcleo matemático (decaimento, realce combinado, mistura acromática) vive
 * em funções exportadas e testadas; o GLSL interpola as MESMAS constantes, de
 * modo que shader e teste não podem divergir por descuido.
 */

import { DoubleSide, MeshPhysicalMaterial, Vector3 } from "three";

/* ═══════════════════════════════════════════════════════════════════════════
   Constantes do efeito

   Escala de referência, medida sobre a malha real de Volve
   (`buildVolveMesh(volve, { zExaggeration: 1 })`):

     extensão .............. 2,000 × 0,367 × 1,851 unidades locais
     diagonal .............. 2,750
     aresta média do triângulo  0,0491  (≈ 40 triângulos por travessia)

   O alcance abaixo é escolhido contra esses números, não arredondado a olho.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Teal do design system (`--accent-primary`). Usado pelas luzes da cena — o
 *  efeito de ponteiro NÃO usa cor nenhuma. */
export const ACCENT_FALLBACK = "#2dd4bf";

/**
 * Alcance do núcleo do realce, em unidades locais. 0,36 dá diâmetro 0,72 —
 * 36 % da maior extensão horizontal (2,0) e ≈ 15 arestas de triângulo, o que
 * garante triângulos suficientes dentro do halo para a malha se ler. A meia
 * altura do perfil cai por volta de d = 0,13, então a mancha que se enxerga é
 * bem menor que o alcance nominal.
 */
export const CORE_RADIUS = 0.36;

/** Expoente do núcleo: `smoothstep` ao quadrado, para o centro dominar. */
export const CORE_POWER = 2;

/**
 * Alcance da esteira — o segundo centro, que persegue o cursor com atraso maior
 * e desenha o rastro. 0,50 mantém o diâmetro (1,00) abaixo da menor extensão
 * horizontal da malha (1,851): a esteira também não atravessa o objeto. É o
 * alcance máximo do efeito inteiro; além dele o realce é exatamente zero.
 */
export const WAKE_RADIUS = 0.5;

/** Expoente da esteira: cubo, cauda mais longa e muito mais fraca. */
export const WAKE_POWER = 3;

/** Peso da esteira dentro do campo de realce. */
export const WAKE_WEIGHT = 0.35;

/** Clareamento máximo no centro do realce. */
export const LUMA_GAIN = 0.22;

/** Ganho do termo de Fresnel — as facetas de perfil acendem primeiro. */
export const RIM_GAIN = 0.34;

/** Expoente do Fresnel. */
export const RIM_POWER = 3;

/** Ganho do brilho especular por faceta. */
export const SPEC_GAIN = 0.55;

/** Dureza do lóbulo especular. Alto de propósito: só um punhado de facetas
 *  acende de cada vez, e é isso que produz a cintilação de gelo. */
export const SPEC_POWER = 48;

/**
 * Direção da luz-chave do especular, em espaço de VISTA — `(0,35; 0,55; 0,75)`
 * normalizada. Fixa em relação à câmera de propósito: quando o objeto gira, as
 * facetas atravessam o lóbulo uma a uma e a malha cintila.
 */
export const SPEC_LIGHT: readonly [number, number, number] = [
  0.352208, 0.55347, 0.754732,
];

/** Triangulação de repouso — o que se vê sem cursor nenhum. */
export const EDGE_BASE = 0.21;

/** Triangulação revelada pelo realce: perto do cursor a malha aparece. */
export const EDGE_GAIN = 0.55;

/** Espessura da aresta, em múltiplos de `fwidth`. */
export const EDGE_WIDTH = 1.5;

/**
 * Piso do ganho por faceta. Um valor pseudoaleatório constante dentro de cada
 * triângulo multiplica o realce nessa faixa, de modo que a borda da região
 * acesa quebra ao longo das arestas da malha em vez de descrever um círculo
 * liso — é o "se propaga naturalmente com a malha triangulada". Sendo um
 * multiplicador escalar sobre um realce já acromático, não pode mexer no matiz.
 */
export const FACET_MIN = 0.8;

/* ═══════════════════════════════════════════════════════════════════════════
   Núcleo matemático — mesma conta do GLSL, chamável de teste
   ═══════════════════════════════════════════════════════════════════════════ */

/** Cor linear RGB, cada canal em `[0, 1]`. */
export type Rgb = readonly [number, number, number];

/**
 * Potência inteira por multiplicação repetida. `Math.pow` não garante o mesmo
 * resultado bit a bit que `x * x`, e o GLSL usa multiplicação explícita — esta
 * versão faz shader e teste concordarem.
 */
function ipow(x: number, n: number): number {
  let out = 1;
  for (let i = 0; i < n; i += 1) out *= x;
  return out;
}

/**
 * Perfil de decaimento do realce. Vale exatamente 1 no cursor, exatamente 0 no
 * alcance, e é monótono decrescente entre os dois. É `smoothstep(radius, 0, d)`
 * elevado a `power` — a mesma expressão do GLSL, escrita aberta.
 */
export function highlightFalloff(
  distance: number,
  radius: number,
  power: number,
): number {
  if (!(radius > 0)) return 0;
  const t = Math.min(Math.max(1 - distance / radius, 0), 1);
  return ipow(t * t * (3 - 2 * t), power);
}

export interface HighlightFieldInput {
  /** Distância do fragmento ao centro rápido (o cursor suavizado). */
  distanceToCursor: number;
  /** Distância do fragmento ao centro lento (a esteira). */
  distanceToWake: number;
  /** Presença do ponteiro sobre o objeto, em `[0, 1]`. 0 = sem cursor. */
  presence: number;
  /** Ganho por faceta, em `[FACET_MIN, 1]`. Padrão 1. */
  facetGain?: number;
}

/**
 * Campo de realce combinado, em `[0, 1]`. Zera fora de `WAKE_RADIUS` e zera com
 * `presence = 0` — as duas garantias que sustentam "o efeito não atravessa a
 * malha" e "sai suave quando o mouse deixa o objeto".
 */
export function highlightField(input: HighlightFieldInput): number {
  const core = highlightFalloff(input.distanceToCursor, CORE_RADIUS, CORE_POWER);
  const wake = highlightFalloff(input.distanceToWake, WAKE_RADIUS, WAKE_POWER);
  const raw = core + WAKE_WEIGHT * wake;
  const gain = input.facetGain ?? 1;
  return Math.min(Math.max(raw, 0), 1) * input.presence * gain;
}

export interface HighlightLiftInput {
  /** Campo de realce, saída de {@link highlightField}. */
  halo: number;
  /** Termo de Fresnel do fragmento, em `[0, 1]`. */
  rim: number;
  /** Termo especular do fragmento, em `[0, 1]`. */
  spec: number;
  /** Cobertura da aresta baricêntrica, em `[0, 1]`. */
  edge: number;
}

/**
 * Realce acromático resultante, em `[0, 1)`.
 *
 * A soma bruta dos termos pode passar de 1; em vez de cortar (`clamp`, que
 * produziria branco chapado e leitura "brusca"), aplica-se a compressão de
 * Reinhard `x / (1 + x)`. Ela é monótona, suave e nunca chega a 1, então o
 * realce clareia sem jamais estourar para branco puro.
 */
export function highlightLift(input: HighlightLiftInput): number {
  const raw =
    LUMA_GAIN * input.halo +
    RIM_GAIN * input.halo * input.rim +
    SPEC_GAIN * input.halo * input.spec +
    input.edge * (EDGE_BASE + EDGE_GAIN * input.halo);
  const positive = Math.max(raw, 0);
  return positive / (1 + positive);
}

/**
 * Mistura "screen" com um cinza: `c' = c + lift * (1 - c)`.
 *
 * É a única operação de cor do efeito, e a razão de o matiz ficar intacto. Ela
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
 * Fator de aproximação exponencial independente da taxa de quadros:
 * `1 - exp(-dt / tau)`. Com ele, `x += (alvo - x) * fator` converge no mesmo
 * tempo real a 30, 60 ou 144 fps — é o que faz o realce acompanhar o ponteiro
 * sem degraus e sem depender do hardware.
 */
export function approachFactor(deltaSeconds: number, tau: number): number {
  if (!(tau > 0)) return 1;
  if (deltaSeconds <= 0) return 0;
  return 1 - Math.exp(-deltaSeconds / tau);
}

/* ═══════════════════════════════════════════════════════════════════════════
   Uniforms
   ═══════════════════════════════════════════════════════════════════════════ */

export interface HighlightUniforms {
  /** Centro rápido do realce, em espaço LOCAL da malha. */
  uCursor: { value: Vector3 };
  /** Centro lento — a esteira, também em espaço local. */
  uWake: { value: Vector3 };
  /** Presença do ponteiro sobre o objeto, em `[0, 1]`. */
  uPresence: { value: number };
  /** Espessura da aresta, em múltiplos de `fwidth`. */
  uEdge: { value: number };
}

/* ═══════════════════════════════════════════════════════════════════════════
   Trechos de shader
   ═══════════════════════════════════════════════════════════════════════════ */

const VERTEX_PARS = /* glsl */ `
attribute vec3 aBarycentric;
attribute float aDepth;
varying vec3 vBary;
varying float vDepth;
varying vec3 vLocal;
varying vec3 vFacetNormal;
varying vec3 vViewRay;
varying float vFacet;
`;

/**
 * `normal`, `normalMatrix` e `modelViewMatrix` são declarados pelo prefixo que
 * o three injeta em todo material não-bruto, então este trecho não depende de
 * nenhum chunk interno.
 *
 * `vFacet` é calculado AQUI, não no fragment: a geometria é não indexada e
 * `computeVertexNormals` dá a cada vértice a normal da própria face, de modo
 * que os três vértices de um triângulo produzem o mesmo valor e o varying chega
 * constante dentro da face. Calcular o mesmo hash no fragment amplificaria o
 * ruído de interpolação por 43758 e o resultado viraria chuvisco.
 */
const VERTEX_MAIN = /* glsl */ `
vBary = aBarycentric;
vDepth = aDepth;
vLocal = position;
vFacetNormal = normalize(normalMatrix * normal);
vViewRay = -(modelViewMatrix * vec4(position, 1.0)).xyz;
vFacet = fract(sin(dot(normal, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
`;

/**
 * Turbo (Anton Mikhailov, Google AI Blog 2019) — aproximação polinomial de grau
 * 5, a mesma família de cor do `d3-scale-chromatic`. Vai de roxo escuro a
 * vermelho escuro passando por azul, ciano, verde, amarelo e laranja. Turbo é o
 * único colormap do sistema (restrição 6).
 *
 * `hSmooth` é `smoothstep(r, 0.0, d)` escrito aberto, e `hScreen` é a mistura
 * acromática documentada em {@link screenLift}. As potências são multiplicação
 * explícita: `pow` com base 0 é território de comportamento definido pelo
 * driver, e o resultado tem de bater com o do teste.
 */
const FRAGMENT_PARS = /* glsl */ `
uniform vec3 uCursor;
uniform vec3 uWake;
uniform float uPresence;
uniform float uEdge;
varying vec3 vBary;
varying float vDepth;
varying vec3 vLocal;
varying vec3 vFacetNormal;
varying vec3 vViewRay;
varying float vFacet;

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

float hSmooth(float d, float r) {
  float t = clamp(1.0 - d / r, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

vec3 hScreen(vec3 c, float lift) {
  return c + lift * (1.0 - c);
}
`;

/**
 * Todo o efeito de ponteiro cabe em UM escalar (`lift`) aplicado aos três
 * canais pela mesma conta. Não existe caminho no shader que trate um canal
 * diferente do outro depois de `tint`, e é por isso que o matiz da cor de campo
 * atravessa o efeito intacto.
 *
 * Ordem, na sequência em que aparece abaixo:
 *
 *   1. `tint`  — a cor de campo em Turbo, como sempre foi. Nada abaixo daqui
 *      mexe no matiz dela.
 *   2. `halo`  — o campo de realce: núcleo rápido mais esteira lenta, ambos
 *      ancorados no cursor, multiplicados pela presença e pelo ganho da faceta.
 *   3. `rim`   — Fresnel. As facetas de perfil acendem primeiro; é o que dá a
 *      leitura de vidro/gelo em vez de tinta.
 *   4. `spec`  — especular por faceta. A malha é não indexada, então cada
 *      triângulo tem a própria normal: vizinhos respondem com intensidades
 *      diferentes e a triangulação aparece como cintilação, não como contorno
 *      pintado.
 *   5. `edge`  — arestas baricêntricas: fracas em repouso, realçadas sob o
 *      cursor. É o "perto do cursor a malha aparece, longe ela some".
 *   6. `lift`  — soma comprimida por Reinhard e aplicada uma única vez.
 *
 * Duas regras de escrita, ambas com motivo:
 *
 * • O bloco inteiro vive dentro de chaves. O trecho é colado no fim do `main`
 *   do `meshphysical_frag`, onde já existem dezenas de locais declarados pelos
 *   chunks do three; isolar o escopo impede que uma colisão de nome numa versão
 *   futura da biblioteca derrube a compilação, e não custa nada.
 * • O GLSL é ASCII puro, comentários inclusive. A especificação do WebGL 1
 *   manda `shaderSource` gerar `INVALID_VALUE` diante de qualquer caractere
 *   fora do conjunto do GLSL ES 1.00, e isso vale ATÉ DENTRO DE COMENTÁRIO —
 *   um acento aqui apagaria a cena inteira na máquina que cair no WebGL 1.
 */
const FRAGMENT_MAIN = /* glsl */ `
{
vec3 tint = turbo(vDepth);
gl_FragColor.rgb = mix(gl_FragColor.rgb, tint, 0.55);

// Highlight field: fast core plus slow wake, both anchored at the cursor.
float core = hSmooth(distance(vLocal, uCursor), ${CORE_RADIUS.toFixed(2)});
core = core * core;
float wake = hSmooth(distance(vLocal, uWake), ${WAKE_RADIUS.toFixed(2)});
wake = wake * wake * wake;
float facetGain = mix(${FACET_MIN.toFixed(2)}, 1.0, vFacet);
float halo = clamp(core + ${WAKE_WEIGHT.toFixed(2)} * wake, 0.0, 1.0) *
  uPresence * facetGain;

// Light, not colour.
vec3 N = normalize(vFacetNormal);
vec3 V = normalize(vViewRay);

// Fresnel rim.
float rim = 1.0 - clamp(dot(N, V), 0.0, 1.0);
rim = rim * rim * rim;

// Per-facet specular against a view-space key light.
vec3 H = normalize(V + vec3(
  ${SPEC_LIGHT[0].toFixed(6)},
  ${SPEC_LIGHT[1].toFixed(6)},
  ${SPEC_LIGHT[2].toFixed(6)}
));
float specBase = max(dot(N, H), 0.0);
float spec = pow(specBase, ${SPEC_POWER.toFixed(1)});

// Barycentric wireframe: weak at rest, revealed under the cursor.
float bary = min(min(vBary.x, vBary.y), vBary.z);
float edge = 1.0 - smoothstep(0.0, fwidth(bary) * uEdge, bary);

// One scalar, three channels. Reinhard compression instead of a hard clamp.
float rawLift =
  ${LUMA_GAIN.toFixed(2)} * halo +
  ${RIM_GAIN.toFixed(2)} * halo * rim +
  ${SPEC_GAIN.toFixed(2)} * halo * spec +
  edge * (${EDGE_BASE.toFixed(2)} + ${EDGE_GAIN.toFixed(2)} * halo);
rawLift = max(rawLift, 0.0);
float lift = rawLift / (1.0 + rawLift);

gl_FragColor.rgb = hScreen(gl_FragColor.rgb, lift);
}
`;

/** Exposto para teste: garante que o GLSL carrega as constantes deste módulo. */
export const FRAGMENT_SOURCE = `${FRAGMENT_PARS}\n${FRAGMENT_MAIN}`;

/** Exposto para teste. */
export const VERTEX_SOURCE = `${VERTEX_PARS}\n${VERTEX_MAIN}`;

/* ═══════════════════════════════════════════════════════════════════════════
   Fábrica
   ═══════════════════════════════════════════════════════════════════════════ */

export function createHighlightMaterial(): {
  material: MeshPhysicalMaterial;
  uniforms: HighlightUniforms;
} {
  const uniforms: HighlightUniforms = {
    uCursor: { value: new Vector3() },
    uWake: { value: new Vector3() },
    uPresence: { value: 0 },
    uEdge: { value: EDGE_WIDTH },
  };

  const material = new MeshPhysicalMaterial({
    color: 0x0a0a0c,
    transmission: 0.72,
    thickness: 0.9,
    roughness: 0.18,
    metalness: 0,
    ior: 1.34,
    clearcoat: 0.5,
    clearcoatRoughness: 0.3,
    transparent: true,
    side: DoubleSide,
  });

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
        "#include <dithering_fragment>",
        `#include <dithering_fragment>\n${FRAGMENT_MAIN}`,
      );
  };

  // Sem isto o three recompila o programa a cada mudança de material.
  material.customProgramCacheKey = () => "volve-highlight";

  return { material, uniforms };
}
