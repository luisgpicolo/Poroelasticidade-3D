/**
 * Trava o realce de ponteiro do herói.
 *
 * Shader não se testa em jsdom, então o que está aqui é a MATEMÁTICA do efeito,
 * extraída em funções puras que o GLSL espelha literalmente (as mesmas
 * constantes são interpoladas na fonte do shader, e há teste para isso).
 *
 * Os três defeitos que o dono do projeto relatou têm um teste cada:
 *
 *   • "essa cor verde polui as cores do reservatório" → o bloco de MATIZ prova
 *     que o efeito não desloca o H do HSL em nenhum ponto do Turbo, e mostra o
 *     contraexemplo: somar o acento, como antes, desloca.
 *   • "propaga numa distância muito longa de uma vez" → o bloco de ALCANCE mede
 *     a fração da malha real coberta pelo realce.
 *   • "muito bruscos" → o bloco de CONTINUIDADE trava a aproximação exponencial
 *     independente de taxa de quadros, que substituiu a emissão em disparos.
 */

import { describe, expect, it } from "vitest";

import {
  CORE_POWER,
  CORE_RADIUS,
  EDGE_BASE,
  EDGE_GAIN,
  FACET_MIN,
  FRAGMENT_SOURCE,
  LUMA_GAIN,
  RIM_GAIN,
  SPEC_GAIN,
  VERTEX_SOURCE,
  WAKE_POWER,
  WAKE_RADIUS,
  WAKE_WEIGHT,
  applyHighlight,
  approachFactor,
  highlightFalloff,
  highlightField,
  highlightLift,
  screenLift,
  type Rgb,
} from "@/components/hero/ripple-material";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import volve from "@/lib/reservoir-grids/volve.json";

/* ═══════════════════════════════════════════════════════════════════════════
   Utilidades de cor
   ═══════════════════════════════════════════════════════════════════════════ */

/** Matiz do HSL, em graus `[0, 360)`. `null` quando a cor é acromática. */
function hue(color: Rgb): number | null {
  const [r, g, b] = color;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const chroma = max - min;
  if (chroma === 0) return null;

  let h: number;
  if (max === r) h = ((g - b) / chroma) % 6;
  else if (max === g) h = (b - r) / chroma + 2;
  else h = (r - g) / chroma + 4;

  h *= 60;
  return h < 0 ? h + 360 : h;
}

/** Luminância relativa, só para provar que o efeito de fato clareia. */
function luma(color: Rgb): number {
  return 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
}

/**
 * Turbo em TypeScript — a MESMA aproximação polinomial do shader, para poder
 * amostrar a escala de cor de campo dentro do teste.
 */
function turbo(t: number): Rgb {
  const x = Math.min(Math.max(t, 0), 1);
  const p = [1, x, x * x, x * x * x] as const;
  const tail = [p[2] * p[2], p[2] * p[3]] as const;
  const channel = (c: readonly number[], d: readonly number[]): number =>
    Math.min(
      Math.max(
        p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] * c[3] +
          tail[0] * d[0] + tail[1] * d[1],
        0,
      ),
      1,
    );
  return [
    channel([0.13572138, 4.6153926, -42.66032258, 132.13108234], [-152.94239396, 59.28637943]),
    channel([0.09140261, 2.19418839, 4.84296658, -14.18503333], [4.27729857, 2.82956604]),
    channel([0.1066733, 12.64194608, -60.58204836, 110.36276771], [-89.90310912, 27.34824973]),
  ];
}

/** 64 amostras de Turbo — cobre roxo, azul, ciano, verde, amarelo e vermelho. */
const TURBO_SAMPLES: Rgb[] = Array.from({ length: 64 }, (_, i) => turbo(i / 63));

/* ═══════════════════════════════════════════════════════════════════════════
   MATIZ — o defeito da "cor verde que polui as cores do reservatório"
   ═══════════════════════════════════════════════════════════════════════════ */

describe("realce acromático — o matiz da cor de campo não se desloca", () => {
  /** Realces de 0 a 1 em passos de 1/32, cobrindo o intervalo inteiro. */
  const LIFTS = Array.from({ length: 33 }, (_, i) => i / 32);

  it("preserva o matiz de toda a escala Turbo, em todo realce", () => {
    let comparados = 0;

    for (const base of TURBO_SAMPLES) {
      const hBase = hue(base);
      if (hBase === null) continue; // cinza puro não tem matiz a preservar
      for (const lift of LIFTS) {
        const out = applyHighlight(base, lift);
        const hOut = hue(out);
        if (lift === 1) {
          // Realce máximo leva ao branco, que é acromático por definição.
          expect(hOut).toBeNull();
          continue;
        }
        expect(hOut).not.toBeNull();
        expect(hOut as number).toBeCloseTo(hBase, 9);
        comparados += 1;
      }
    }

    // Guarda contra um teste que passa por não comparar nada: toda amostra do
    // Turbo tem matiz, e cada uma foi conferida nos 32 realces abaixo de 1.
    const comCor = TURBO_SAMPLES.filter((c) => hue(c) !== null).length;
    expect(comCor).toBe(TURBO_SAMPLES.length);
    expect(comparados).toBe(comCor * 32);
  });

  it("preserva também a razão exata entre as diferenças de canal", () => {
    // O matiz é razão entre diferenças de canal. Provar que as diferenças
    // escalam por um MESMO fator é mais forte que comparar o ângulo.
    const base: Rgb = [0.12, 0.63, 0.87];
    for (const lift of LIFTS.slice(0, 32)) {
      const out = applyHighlight(base, lift);
      const escala = 1 - lift;
      expect(out[1] - out[0]).toBeCloseTo((base[1] - base[0]) * escala, 12);
      expect(out[2] - out[1]).toBeCloseTo((base[2] - base[1]) * escala, 12);
      expect(out[2] - out[0]).toBeCloseTo((base[2] - base[0]) * escala, 12);
    }
  });

  it("clareia de verdade e nunca estoura o canal", () => {
    for (const base of TURBO_SAMPLES) {
      const out = applyHighlight(base, 0.4);
      expect(luma(out)).toBeGreaterThan(luma(base) - 1e-12);
      for (const c of out) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
    // Sem realce, a cor sai exatamente como entrou.
    for (const base of TURBO_SAMPLES) {
      expect(applyHighlight(base, 0)).toEqual([base[0], base[1], base[2]]);
    }
  });

  it("contraexemplo: somar o acento teal, como antes, DESLOCA o matiz", () => {
    // `#2dd4bf` era o `uAccent` somado sobre a cor de campo.
    const acento: Rgb = [0x2d / 255, 0xd4 / 255, 0xbf / 255];
    const somaAcento = (base: Rgb, k: number): Rgb => [
      Math.min(base[0] + acento[0] * k, 1),
      Math.min(base[1] + acento[1] * k, 1),
      Math.min(base[2] + acento[2] * k, 1),
    ];

    let deslocados = 0;
    for (const base of TURBO_SAMPLES) {
      const hBase = hue(base);
      const hOut = hue(somaAcento(base, 0.9));
      if (hBase === null || hOut === null) continue;
      const delta = Math.abs(hOut - hBase);
      if (Math.min(delta, 360 - delta) > 1) deslocados += 1;
    }

    // A maior parte da escala Turbo saía com outro matiz. É o defeito relatado.
    expect(deslocados).toBeGreaterThan(TURBO_SAMPLES.length / 2);
  });

  it("nenhum caminho do fragment shader trata um canal diferente do outro", () => {
    // O efeito inteiro é um escalar aplicado pela mesma conta aos três canais.
    // Se alguém reintroduzir um `uAccent`, este teste cai.
    expect(FRAGMENT_SOURCE).not.toMatch(/uAccent/);
    expect(FRAGMENT_SOURCE).toContain("gl_FragColor.rgb = hScreen(gl_FragColor.rgb, lift);");
    // Exatamente duas escritas em `gl_FragColor.rgb`: a tinta Turbo e o realce.
    const escritas = FRAGMENT_SOURCE.match(/gl_FragColor\.rgb\s*[+*-]?=/g) ?? [];
    expect(escritas).toHaveLength(2);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   ALCANCE — o defeito da "distância muito longa de uma vez"
   ═══════════════════════════════════════════════════════════════════════════ */

describe("decaimento do realce", () => {
  it("vale 1 no cursor e 0 no alcance", () => {
    expect(highlightFalloff(0, CORE_RADIUS, CORE_POWER)).toBe(1);
    expect(highlightFalloff(CORE_RADIUS, CORE_RADIUS, CORE_POWER)).toBe(0);
    expect(highlightFalloff(0, WAKE_RADIUS, WAKE_POWER)).toBe(1);
    expect(highlightFalloff(WAKE_RADIUS, WAKE_RADIUS, WAKE_POWER)).toBe(0);
  });

  it("a meia distância cai a 1/4 no núcleo e a 1/8 na esteira", () => {
    // `smoothstep` vale exatamente 1/2 no meio; o expoente faz o resto.
    expect(highlightFalloff(CORE_RADIUS / 2, CORE_RADIUS, CORE_POWER)).toBeCloseTo(0.25, 12);
    expect(highlightFalloff(WAKE_RADIUS / 2, WAKE_RADIUS, WAKE_POWER)).toBeCloseTo(0.125, 12);
  });

  it("é monótono decrescente e zera para todo lado além do alcance", () => {
    let anterior = Infinity;
    for (let i = 0; i <= 200; i += 1) {
      const d = (i / 200) * CORE_RADIUS;
      const v = highlightFalloff(d, CORE_RADIUS, CORE_POWER);
      expect(v).toBeLessThanOrEqual(anterior + 1e-15);
      anterior = v;
    }
    for (const d of [WAKE_RADIUS, 1, 2, 2.75, 1e6]) {
      expect(highlightField({ distanceToCursor: d, distanceToWake: d, presence: 1 })).toBe(0);
    }
  });

  it("zera com o ponteiro fora do objeto, a qualquer distância", () => {
    expect(highlightField({ distanceToCursor: 0, distanceToWake: 0, presence: 0 })).toBe(0);
  });

  it("o ganho por faceta só escala o realce, dentro de [FACET_MIN, 1]", () => {
    const cheio = highlightField({ distanceToCursor: 0.1, distanceToWake: 0.1, presence: 1 });
    const minimo = highlightField({
      distanceToCursor: 0.1,
      distanceToWake: 0.1,
      presence: 1,
      facetGain: FACET_MIN,
    });
    expect(minimo).toBeCloseTo(cheio * FACET_MIN, 12);
    expect(minimo).toBeGreaterThan(0);
  });
});

describe("alcance medido contra a malha real de Volve", () => {
  const mesh = buildVolveMesh(volve, { zExaggeration: 1 });
  const { min, max } = mesh.bounds;
  const extensao: Rgb = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const diagonal = Math.hypot(extensao[0], extensao[1], extensao[2]);
  const menorVaoHorizontal = Math.min(extensao[0], extensao[2]);

  it("o realce inteiro cabe dentro do objeto, sem atravessá-lo", () => {
    // A regressão que isto tranca: a versão anterior percorria
    // RIPPLE_LIFE(2,2 s) × RIPPLE_SPEED(1,15 u/s) = 2,53 unidades, contra
    // 2,75 de diagonal — cada onda cruzava o reservatório de ponta a ponta.
    const percursoAntigo = 2.2 * 1.15;
    expect(percursoAntigo).toBeGreaterThan(0.9 * diagonal);

    const alcanceMaximo = Math.max(CORE_RADIUS, WAKE_RADIUS);
    expect(2 * alcanceMaximo).toBeLessThan(menorVaoHorizontal);
    expect(alcanceMaximo).toBeLessThan(diagonal / 4);
  });

  it("cobre uma fração pequena da ÁREA da superfície", () => {
    // Cursor no centro da malha: é onde o halo cabe inteiro dentro do sólido,
    // logo é a cobertura máxima possível (varredura sobre os vértices confirma
    // que nenhuma outra posição toca mais área que esta).
    const centro: [number, number, number] = [
      (min[0] + max[0]) / 2,
      (min[1] + max[1]) / 2,
      (min[2] + max[2]) / 2,
    ];

    const p = mesh.positions;
    let areaTotal = 0;
    let areaTocada = 0;
    let areaVisivel = 0;

    for (let t = 0; t < mesh.triangleCount; t += 1) {
      const o = t * 9;
      const ux = p[o + 3] - p[o];
      const uy = p[o + 4] - p[o + 1];
      const uz = p[o + 5] - p[o + 2];
      const vx = p[o + 6] - p[o];
      const vy = p[o + 7] - p[o + 1];
      const vz = p[o + 8] - p[o + 2];
      const area =
        0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      areaTotal += area;

      const d = Math.hypot(
        (p[o] + p[o + 3] + p[o + 6]) / 3 - centro[0],
        (p[o + 1] + p[o + 4] + p[o + 7]) / 3 - centro[1],
        (p[o + 2] + p[o + 5] + p[o + 8]) / 3 - centro[2],
      );
      const campo = highlightField({
        distanceToCursor: d,
        distanceToWake: d,
        presence: 1,
      });
      if (campo > 0) areaTocada += area;
      if (campo >= 0.05) areaVisivel += area;
    }

    // Números medidos, não estimados. `> 0` inclui valores da ordem de 1e-9,
    // invisíveis; `>= 0,05` é a parte que de fato se enxerga.
    expect(areaTocada / areaTotal).toBeLessThan(0.45);
    expect(areaVisivel / areaTotal).toBeLessThan(0.15);
    // E não é zero — o efeito existe.
    expect(areaVisivel / areaTotal).toBeGreaterThan(0.05);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   REALCE — composição dos termos de luz
   ═══════════════════════════════════════════════════════════════════════════ */

describe("realce composto", () => {
  it("é zero sem halo e sem aresta", () => {
    expect(highlightLift({ halo: 0, rim: 1, spec: 1, edge: 0 })).toBe(0);
  });

  it("longe do cursor sobra apenas a triangulação de repouso", () => {
    const repouso = highlightLift({ halo: 0, rim: 1, spec: 1, edge: 1 });
    expect(repouso).toBeCloseTo(EDGE_BASE / (1 + EDGE_BASE), 12);
    // Perto do cursor a mesma aresta fica bem mais forte: é a malha aparecendo.
    const sobCursor = highlightLift({ halo: 1, rim: 0, spec: 0, edge: 1 });
    expect(sobCursor).toBeGreaterThan(repouso * 2);
  });

  it("cresce com cada termo e nunca chega a 1", () => {
    const base = highlightLift({ halo: 0.5, rim: 0, spec: 0, edge: 0 });
    expect(highlightLift({ halo: 0.5, rim: 1, spec: 0, edge: 0 })).toBeGreaterThan(base);
    expect(highlightLift({ halo: 0.5, rim: 0, spec: 1, edge: 0 })).toBeGreaterThan(base);
    expect(highlightLift({ halo: 0.5, rim: 0, spec: 0, edge: 1 })).toBeGreaterThan(base);

    // Compressão de Reinhard: mesmo somando tudo, o realce fica longe do branco.
    const maximo = highlightLift({ halo: 1, rim: 1, spec: 1, edge: 1 });
    const bruto = LUMA_GAIN + RIM_GAIN + SPEC_GAIN + EDGE_BASE + EDGE_GAIN;
    expect(bruto).toBeGreaterThan(1); // a soma bruta estouraria para branco
    expect(maximo).toBeCloseTo(bruto / (1 + bruto), 12);
    // Mesmo na coincidência improvável de halo + Fresnel + especular + aresta,
    // o realce fica em ~0,65 e a cor de campo continua visível por baixo.
    expect(maximo).toBeLessThan(0.7);
  });

  it("a mistura acromática é a aplicação afim documentada", () => {
    for (const c of [0, 0.25, 0.5, 0.9, 1]) {
      for (const lift of [0, 0.3, 0.75, 1]) {
        expect(screenLift(c, lift)).toBeCloseTo(c * (1 - lift) + lift, 12);
        expect(screenLift(c, lift)).toBeLessThanOrEqual(1);
        expect(screenLift(c, lift)).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   CONTINUIDADE — o defeito do "muito brusco"
   ═══════════════════════════════════════════════════════════════════════════ */

describe("perseguição do ponteiro", () => {
  it("o fator de aproximação vive em [0, 1] e cresce com o passo", () => {
    expect(approachFactor(0, 0.1)).toBe(0);
    expect(approachFactor(-1, 0.1)).toBe(0);
    expect(approachFactor(0.016, 0.1)).toBeGreaterThan(0);
    expect(approachFactor(0.016, 0.1)).toBeLessThan(approachFactor(0.033, 0.1));
    // Nunca ultrapassa o alvo: sem isso o realce oscilaria em volta do cursor.
    expect(approachFactor(1, 0.1)).toBeLessThan(1);
    expect(approachFactor(1, 0.1)).toBeGreaterThan(0.999);
    expect(approachFactor(10, 0.1)).toBeLessThanOrEqual(1);
  });

  it("converge no mesmo tempo real a 30, 60 e 144 fps", () => {
    const tau = 0.045;
    const alvo = 1;
    const segundos = 0.24;
    /** Integra `segundos` exatos em `n` passos iguais de ≈ 1/fps. */
    const integrar = (fps: number): number => {
      const quadros = Math.round(fps * segundos);
      const passo = segundos / quadros;
      let x = 0;
      for (let i = 0; i < quadros; i += 1) {
        x += (alvo - x) * approachFactor(passo, tau);
      }
      return x;
    };
    const analitico = 1 - Math.exp(-segundos / tau);
    // A aproximação exponencial é EXATAMENTE independente da taxa de quadros:
    // `alvo - x_n = (alvo - x_0) * exp(-n*dt/tau)` só depende de `n*dt`.
    for (const fps of [30, 60, 144]) {
      expect(integrar(fps)).toBeCloseTo(analitico, 12);
    }
  });

  it("a saída é suave: da presença cheia a quase nada leva ~1 s", () => {
    const tau = 0.3;
    let p = 1;
    const passo = 1 / 60;
    let quadros = 0;
    while (p > 0.02 && quadros < 600) {
      p += (0 - p) * approachFactor(passo, tau);
      quadros += 1;
    }
    const segundos = quadros / 60;
    expect(segundos).toBeGreaterThan(0.8);
    expect(segundos).toBeLessThan(1.5);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Shader e teste não podem divergir
   ═══════════════════════════════════════════════════════════════════════════ */

describe("o GLSL carrega as constantes deste módulo", () => {
  it("interpola alcances, pesos e ganhos", () => {
    expect(FRAGMENT_SOURCE).toContain(CORE_RADIUS.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(WAKE_RADIUS.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(WAKE_WEIGHT.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(LUMA_GAIN.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(RIM_GAIN.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(SPEC_GAIN.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(EDGE_BASE.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(EDGE_GAIN.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(FACET_MIN.toFixed(2));
  });

  it("aplica a compressão de Reinhard, não um corte", () => {
    expect(FRAGMENT_SOURCE).toContain("rawLift / (1.0 + rawLift)");
  });

  it("é ASCII puro, comentários inclusive", () => {
    // A especificação do WebGL 1 manda `shaderSource` gerar `INVALID_VALUE`
    // diante de caractere fora do conjunto do GLSL ES 1.00 — inclusive dentro
    // de comentário. Um acento aqui apagaria a cena em quem cair no WebGL 1.
    const foraDoAscii = /[^\x00-\x7F]/;
    expect(FRAGMENT_SOURCE).not.toMatch(foraDoAscii);
    expect(VERTEX_SOURCE).not.toMatch(foraDoAscii);
  });

  it("não sobrou nada da onda viajante", () => {
    for (const morto of ["uRipples", "uRippleCount", "uTime", "RIPPLE_LIFE"]) {
      expect(FRAGMENT_SOURCE).not.toContain(morto);
      expect(VERTEX_SOURCE).not.toContain(morto);
    }
  });

  it("o hash de faceta é calculado no vertex, onde é constante por triângulo", () => {
    // No fragment o ruído de interpolação seria amplificado por 43758.
    expect(VERTEX_SOURCE).toContain("43758.5453");
    expect(FRAGMENT_SOURCE).not.toContain("43758.5453");
  });
});
