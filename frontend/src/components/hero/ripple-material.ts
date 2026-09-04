/**
 * Material do reservatório: vidro escuro tingido por profundidade, com as
 * arestas das facetas desenhadas no fragment shader e ondas de luz teal que
 * nascem sob o cursor e se abrem pela superfície.
 *
 * O shader entra por `onBeforeCompile` em cima de um `MeshPhysicalMaterial`.
 * Detalhe que custa caro se ignorado: o material clona `shader.uniforms` na
 * compilação, então os uniforms que o componente atualiza precisam ser criados
 * FORA e enxertados com `Object.assign` — assim o objeto guardado aqui é
 * exatamente o objeto que o programa lê a cada frame.
 */

import { Color, DoubleSide, MeshPhysicalMaterial } from "three";

/* ═══════════════════════════════════════════════════════════════════════════
   Constantes do efeito (spec §2 — valores escolhidos, não arredondar)
   ═══════════════════════════════════════════════════════════════════════════ */

/** Teal do design system (`--accent-primary`). */
export const ACCENT_FALLBACK = "#2dd4bf";

/** Ripples simultâneos — buffer circular do lado do componente. */
export const MAX_RIPPLES = 8;

/** Vida de um ripple, em segundos. */
export const RIPPLE_LIFE = 2.2;

/** Velocidade da frente de onda, em unidades locais por segundo. */
export const RIPPLE_SPEED = 1.15;

/** Largura da banda: quanto maior, mais fino o anel. */
export const RIPPLE_SHARPNESS = 6;

/** Espessura da aresta, em múltiplos de `fwidth`. */
export const EDGE_WIDTH = 1.5;

/* ═══════════════════════════════════════════════════════════════════════════
   Uniforms
   ═══════════════════════════════════════════════════════════════════════════ */

export interface RippleUniforms {
  uTime: { value: number };
  /** 8 ripples × vec4(x, y, z, tempoDeInício) — em espaço LOCAL da malha. */
  uRipples: { value: Float32Array };
  uRippleCount: { value: number };
  uAccent: { value: Color };
  uEdge: { value: number };
}

/**
 * Lê o teal do token CSS quando há DOM; cai no literal do design system fora do
 * browser (SSR, testes). A restrição 3 pede que a cor venha do token — no
 * shader não dá para referenciar `var()`, então lemos o valor computado.
 */
function readAccent(): Color {
  if (typeof document !== "undefined" && document.documentElement) {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--accent-primary")
      .trim();
    if (raw) {
      try {
        return new Color(raw);
      } catch {
        // Token ausente ou em formato que o three não lê: usa o literal.
      }
    }
  }
  return new Color(ACCENT_FALLBACK);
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
`;

const VERTEX_MAIN = /* glsl */ `
vBary = aBarycentric;
vDepth = aDepth;
vLocal = position;
`;

/**
 * Turbo (Anton Mikhailov, Google AI Blog 2019) — aproximação polinomial de grau
 * 5, a mesma família de cor do `d3-scale-chromatic`. Vai de roxo escuro a
 * vermelho escuro passando por azul, ciano, verde, amarelo e laranja. Turbo é o
 * único colormap do sistema (restrição 6).
 */
const FRAGMENT_PARS = /* glsl */ `
uniform float uTime;
uniform vec4 uRipples[${MAX_RIPPLES}];
uniform int uRippleCount;
uniform vec3 uAccent;
uniform float uEdge;
varying vec3 vBary;
varying float vDepth;
varying vec3 vLocal;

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
`;

/**
 * `exp(-pow(q, 2.0))` está escrito como `exp(-(q * q))`: `pow` com base
 * negativa é indefinido em GLSL e `q` fica negativo dentro da frente de onda.
 * Mesma matemática, sem comportamento indefinido — os números (6.0 de nitidez,
 * expoente 2, 1.15 de velocidade, 2.2 s de vida) são os da spec.
 */
const FRAGMENT_MAIN = /* glsl */ `
vec3 tint = turbo(vDepth);
gl_FragColor.rgb = mix(gl_FragColor.rgb, tint, 0.55);

float bary = min(min(vBary.x, vBary.y), vBary.z);
float edge = 1.0 - smoothstep(0.0, fwidth(bary) * uEdge, bary);
gl_FragColor.rgb += vec3(edge * 0.18);

float ripple = 0.0;
for (int i = 0; i < ${MAX_RIPPLES}; i++) {
  if (i >= uRippleCount) break;
  vec4 r = uRipples[i];
  float age = uTime - r.w;
  if (age < 0.0 || age > ${RIPPLE_LIFE.toFixed(1)}) continue;
  float dist = distance(vLocal, r.xyz);
  float front = age * ${RIPPLE_SPEED.toFixed(2)};
  float q = (dist - front) * ${RIPPLE_SHARPNESS.toFixed(1)};
  float band = exp(-(q * q));
  float fade = 1.0 - age / ${RIPPLE_LIFE.toFixed(1)};
  ripple += band * fade;
}

gl_FragColor.rgb += uAccent * ripple * 0.9;
gl_FragColor.rgb += uAccent * edge * ripple * 0.6;
`;

/* ═══════════════════════════════════════════════════════════════════════════
   Fábrica
   ═══════════════════════════════════════════════════════════════════════════ */

export function createRippleMaterial(): {
  material: MeshPhysicalMaterial;
  uniforms: RippleUniforms;
} {
  const uniforms: RippleUniforms = {
    uTime: { value: 0 },
    uRipples: { value: new Float32Array(MAX_RIPPLES * 4) },
    uRippleCount: { value: 0 },
    uAccent: { value: readAccent() },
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
    // componente consegue escrever em `uniforms.uTime.value` e o shader ler.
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
  material.customProgramCacheKey = () => "volve-ripple";

  return { material, uniforms };
}
