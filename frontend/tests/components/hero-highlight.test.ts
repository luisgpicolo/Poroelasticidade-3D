/**
 * Trava o efeito de ponteiro do herói — a parte de COR.
 *
 * O efeito mudou de mecanismo (agora é o mouseFrost + plexus do igloo.inc, ver
 * `hero-frost.test.ts` para a mecânica), mas a garantia que este arquivo
 * defende é a mesma desde o primeiro defeito relatado pelo dono:
 *
 *   "essa cor verde polui as cores do reservatório"
 *
 * A resposta continua sendo estrutural: o efeito não injeta cor. A ÚNICA
 * operação de cor dele é `screenLift`, a mesma aplicação afim nos três canais,
 * e o resto — a ondulação e a refração — é GEOMETRIA (perturbação de normal),
 * que não escreve em `gl_FragColor` em lugar nenhum.
 *
 * Shader não se testa em jsdom, então o que está aqui é a ÁLGEBRA do efeito,
 * extraída em funções puras que o GLSL espelha literalmente (as mesmas
 * constantes são interpoladas na fonte do shader, e há teste para isso). A
 * prova na GPU, com o shader real compilado, está no relatório.
 */

import { describe, expect, it } from "vitest";

import {
  EDGE_BASE,
  EDGE_GAIN,
  DIAMOND_GAIN,
  DIAMOND_MOTION_GAIN,
  FACET_MIN,
  FRAGMENT_SOURCE,
  FROST_REFRACT_TILT,
  FROST_RIM_TILT,
  SPEC_LIGHT,
  SPEC_SECONDARY_LIGHT,
  VERTEX_SOURCE,
  applyHighlight,
  approachFactor,
  compressLift,
  edgeTrace,
  screenLift,
  type Rgb,
} from "@/components/hero/ripple-material";
import { PLEXUS_TRAIL_HOPS } from "@/lib/plexus-front";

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

/** Luminância relativa, só para provar que o traço de fato clareia. */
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

describe("efeito acromático — o matiz da cor de campo não se desloca", () => {
  /** Traços de 0 a 1 em passos de 1/32, cobrindo o intervalo inteiro. */
  const LIFTS = Array.from({ length: 33 }, (_, i) => i / 32);

  it("preserva o matiz de toda a escala Turbo, em todo traço", () => {
    let comparados = 0;

    for (const base of TURBO_SAMPLES) {
      const hBase = hue(base);
      if (hBase === null) continue; // cinza puro não tem matiz a preservar
      for (const lift of LIFTS) {
        const out = applyHighlight(base, lift);
        const hOut = hue(out);
        if (lift === 1) {
          // Traço máximo leva ao branco, que é acromático por definição.
          expect(hOut).toBeNull();
          continue;
        }
        expect(hOut).not.toBeNull();
        expect(hOut as number).toBeCloseTo(hBase, 9);
        comparados += 1;
      }
    }

    // Guarda contra um teste que passa por não comparar nada: toda amostra do
    // Turbo tem matiz, e cada uma foi conferida nos 32 traços abaixo de 1.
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
    // Sem traço, a cor sai exatamente como entrou.
    for (const base of TURBO_SAMPLES) {
      expect(applyHighlight(base, 0)).toEqual([base[0], base[1], base[2]]);
    }
  });

  it("contraexemplo: somar o acento teal, como antes, DESLOCA o matiz", () => {
    // `#2dd4bf` era o `uAccent` somado sobre a cor de campo na versão de 09-03.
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
    expect(FRAGMENT_SOURCE).not.toMatch(/uAccent/);
    expect(FRAGMENT_SOURCE).toContain("gl_FragColor.rgb = hScreen(gl_FragColor.rgb, lift);");
    // Exatamente duas escritas em `gl_FragColor.rgb`: a tinta Turbo e o traço.
    const escritas = FRAGMENT_SOURCE.match(/gl_FragColor\.rgb\s*[+*-]?=/g) ?? [];
    expect(escritas).toHaveLength(2);
  });

  it("o rastro entra como GEOMETRIA: ele mexe em `normal`, nunca em cor", () => {
    // As duas perturbações — a da iluminação (pelo rim) e a da refração (pelo
    // valor) — são as únicas escritas em `normal`, e nenhuma delas toca em
    // `gl_FragColor`. É por isso que a prova de matiz acima cobre o efeito
    // inteiro: o que o buffer do rastro comanda não é cor.
    const normais = FRAGMENT_SOURCE.match(/\bnormal = normalize\(normal - hFrostTilt\(/g) ?? [];
    expect(normais).toHaveLength(2);
    expect(FRAGMENT_SOURCE).toContain(`${FROST_RIM_TILT.toFixed(2)} * frostRim`);
    expect(FRAGMENT_SOURCE).toContain(`${FROST_REFRACT_TILT.toFixed(2)} * frostValue`);
    // O buffer é lido só nos canais r e g, e em nenhum lugar somado a uma cor.
    expect(FRAGMENT_SOURCE).not.toMatch(/gl_FragColor[^\n]*uFrost/);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   O TRAÇO — a triangulação acesa pela frente do plexus
   ═══════════════════════════════════════════════════════════════════════════ */

describe("traço da aresta", () => {
  it("fora da aresta não existe traço nenhum", () => {
    expect(edgeTrace(0, 1, 1)).toBe(0);
    expect(edgeTrace(0, 0, 0)).toBe(0);
  });

  it("sem ponteiro sobra exatamente a triangulação de repouso", () => {
    expect(edgeTrace(1, 1, 0)).toBe(EDGE_BASE);
    expect(edgeTrace(1, 0, 1)).toBe(EDGE_BASE);
  });

  it("a frente do plexus acende a aresta, e só ela", () => {
    const repouso = compressLift(edgeTrace(1, 0, 1));
    const aceso = compressLift(edgeTrace(1, 1, 1));
    expect(aceso).toBeGreaterThan(repouso);
    expect(aceso).toBeCloseTo(
      (EDGE_BASE + EDGE_GAIN) / (1 + EDGE_BASE + EDGE_GAIN),
      12,
    );
  });

  it("Reinhard em vez de corte: o traço nunca chega ao branco chapado", () => {
    expect(compressLift(0)).toBe(0);
    expect(compressLift(-5)).toBe(0);
    expect(compressLift(1e6)).toBeLessThan(1);
    const maximo = compressLift(EDGE_BASE + EDGE_GAIN);
    expect(EDGE_BASE + EDGE_GAIN).toBeGreaterThan(0.8);
    expect(maximo).toBeLessThan(0.5);
    // Monotonia: mais frente, mais traço, sempre.
    let anterior = -1;
    for (let i = 0; i <= 100; i += 1) {
      const v = compressLift(edgeTrace(1, i / 100, 1));
      expect(v).toBeGreaterThan(anterior);
      anterior = v;
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   CONTINUIDADE — o defeito do "muito brusco"
   ═══════════════════════════════════════════════════════════════════════════ */

describe("entrada e saída do ponteiro", () => {
  it("o fator de aproximação vive em [0, 1] e cresce com o passo", () => {
    expect(approachFactor(0, 0.1)).toBe(0);
    expect(approachFactor(-1, 0.1)).toBe(0);
    expect(approachFactor(0.016, 0.1)).toBeGreaterThan(0);
    expect(approachFactor(0.016, 0.1)).toBeLessThan(approachFactor(0.033, 0.1));
    // Nunca ultrapassa o alvo: sem isso a presença oscilaria em volta de 1.
    expect(approachFactor(1, 0.1)).toBeLessThan(1);
    expect(approachFactor(1, 0.1)).toBeGreaterThan(0.999);
    expect(approachFactor(10, 0.1)).toBeLessThanOrEqual(1);
  });

  it("converge no mesmo tempo real a 30, 60 e 144 fps", () => {
    const tau = 0.08;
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
  it("interpola ganhos, pisos e o comprimento do rastro do plexus", () => {
    expect(FRAGMENT_SOURCE).toContain(EDGE_BASE.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(EDGE_GAIN.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(FACET_MIN.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(FROST_RIM_TILT.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(FROST_REFRACT_TILT.toFixed(2));
    // O rastro do plexus vem de `plexus-front.ts`, não de um número solto.
    expect(VERTEX_SOURCE).toContain(PLEXUS_TRAIL_HOPS.toFixed(1));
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

  it("não sobrou nada da onda viajante nem do realce por luminosidade", () => {
    // `uRipples`/`uTime` eram a onda colorida de 09-03; `uCursor`/`uWake` e o
    // `halo` eram o "lightning que vai clareando", rejeitado em 09-04.
    for (const morto of [
      "uRipples",
      "uRippleCount",
      "uTime",
      "RIPPLE_LIFE",
      "uCursor",
      "uWake",
      "halo",
    ]) {
      expect(FRAGMENT_SOURCE).not.toContain(morto);
      expect(VERTEX_SOURCE).not.toContain(morto);
    }
  });

  it("a semente de faceta vem da geometria e o brilho não depende de tempo", () => {
    // `aFacetSeed` é construído por triângulo nas geometrias Volve/mark. O
    // fragmento usa apenas normal/vista/luz fixa: o diamante segue a órbita,
    // sem um oscilador temporal que cintile os dados.
    expect(VERTEX_SOURCE).toContain("attribute float aFacetSeed;");
    expect(VERTEX_SOURCE).toContain("vFacet = aFacetSeed;");
    expect(FRAGMENT_SOURCE).toContain("float diamond");
    expect(FRAGMENT_SOURCE).toContain(DIAMOND_GAIN.toFixed(2));
    expect(FRAGMENT_SOURCE).toContain(DIAMOND_MOTION_GAIN.toFixed(2));
    for (const component of SPEC_LIGHT) {
      expect(FRAGMENT_SOURCE).toContain(component.toFixed(6));
    }
    for (const component of SPEC_SECONDARY_LIGHT) {
      expect(FRAGMENT_SOURCE).toContain(component.toFixed(6));
    }
    expect(FRAGMENT_SOURCE).not.toContain("uTime");
  });

  it("a UV do rastro é derivada dos limites, sem atributo `uv` na geometria", () => {
    // A malha do reservatório não tem `uv` (ver `volve-geometry.ts`), e este
    // agente não pode tocar naquele arquivo: a UV planar nasce aqui.
    expect(VERTEX_SOURCE).toContain("vFrostUv = clamp((position.xz - uBoundsMin.xz) / uBoundsSize.xz");
    expect(VERTEX_SOURCE).not.toMatch(/attribute\s+vec2\s+uv\s*;/);
  });
});
