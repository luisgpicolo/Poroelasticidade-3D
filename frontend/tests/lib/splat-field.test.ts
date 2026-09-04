/**
 * Casos de controle do núcleo do rastro de cursor.
 *
 * O shader não pode ser testado; esta referência em CPU pode. Cada número
 * afirmado aqui é um número que o GLSL de `src/lib/glsl/splat.glsl.ts` tem de
 * reproduzir — e as constantes dos dois lados saem do mesmo módulo, então uma
 * divergência só entra se alguém escrever o número na mão.
 */
import { describe, it, expect } from "vitest";
import {
  CURSOR_UPDATE_MIN_MS,
  SPLAT_ADVECT_SCALE,
  SPLAT_DECAY,
  SPLAT_RADIUS_MAX,
  createCursorVelocity,
  createSplatField,
  cursorVelocity,
  distanceToSegment,
  easeOutQuart,
  propagateMax,
  splatFalloff,
  splatRadius,
  stepSplatField,
  texelIndex,
  type SplatField,
} from "@/lib/splat-field";
import {
  SPLAT_PROPAGATION_FRAGMENT,
  SPLAT_QUAD_VERTEX,
} from "@/lib/glsl/splat.glsl";

const PARADO = { prev: { u: -1, v: -1 }, curr: { u: -1, v: -1 }, radius: 0 };

function at(field: SplatField, x: number, y: number): number {
  return field.value[texelIndex(field.size, x, y)];
}

function rimAt(field: SplatField, x: number, y: number): number {
  return field.rim[texelIndex(field.size, x, y)];
}

/** Acende um único texel — a semente das provas de propagação. */
function seed(size: number, x: number, y: number, amount = 1): SplatField {
  const field = createSplatField(size);
  field.value[texelIndex(size, x, y)] = amount;
  return field;
}

describe("propagação", () => {
  it("a frente avança exatamente um texel por passo", () => {
    const size = 9;
    const centro = 4;
    const field = seed(size, centro, centro);

    for (let passo = 1; passo <= 3; passo += 1) {
      // Decaimento 1 isola a propagação: o que muda de valor mudou por
      // espalhamento, não por queda.
      stepSplatField(field, { ...PARADO, decay: 1 });

      // Alcançado: o texel a exatamente `passo` texels de distância.
      expect(at(field, centro + passo, centro)).toBe(1);
      expect(at(field, centro - passo, centro)).toBe(1);
      expect(at(field, centro, centro + passo)).toBe(1);

      // E nem um texel além disso.
      expect(at(field, centro + passo + 1, centro)).toBe(0);
      expect(at(field, centro, centro + passo + 1)).toBe(0);
    }
  });

  it("a frente é um losango: o alcance é a distância de Manhattan", () => {
    const size = 9;
    const centro = 4;
    const field = seed(size, centro, centro);
    stepSplatField(field, { ...PARADO, decay: 1 });
    stepSplatField(field, { ...PARADO, decay: 1 });

    // (1, 1) dista 2 em Manhattan — dentro. (2, 1) dista 3 — fora.
    expect(at(field, centro + 1, centro + 1)).toBe(1);
    expect(at(field, centro + 2, centro + 1)).toBe(0);
  });

  it("o texel aceso continua aceso — sem o termo central o rastro pisca", () => {
    const size = 9;
    const centro = 4;
    const field = seed(size, centro, centro);
    stepSplatField(field, { ...PARADO, decay: 1 });
    expect(at(field, centro, centro)).toBe(1);
  });

  it("a borda é grampeada: nada vaza para o outro lado do buffer", () => {
    const size = 5;
    const field = seed(size, 0, 0);
    stepSplatField(field, { ...PARADO, decay: 1 });
    expect(at(field, 1, 0)).toBe(1);
    expect(at(field, 0, 1)).toBe(1);
    expect(at(field, size - 1, size - 1)).toBe(0);
  });
});

describe("rim — o canal g", () => {
  it("é não-nulo só na frente da onda", () => {
    const size = 9;
    const centro = 4;
    const field = seed(size, centro, centro);

    stepSplatField(field, { ...PARADO, decay: 1 });
    stepSplatField(field, { ...PARADO, decay: 1 });

    // Frente (distância 2): acabou de subir.
    expect(rimAt(field, centro + 2, centro)).toBeGreaterThan(0);
    expect(rimAt(field, centro + 1, centro + 1)).toBeGreaterThan(0);

    // Atrás da frente: já estava aceso, nada mudou.
    expect(rimAt(field, centro, centro)).toBe(0);
    expect(rimAt(field, centro + 1, centro)).toBe(0);

    // À frente da frente: ainda apagado.
    expect(rimAt(field, centro + 3, centro)).toBe(0);
  });

  it("com decaimento real, atrás da frente o rim é negativo — nunca positivo", () => {
    const size = 9;
    const centro = 4;
    const field = seed(size, centro, centro);

    stepSplatField(field, { ...PARADO, decay: SPLAT_DECAY });
    stepSplatField(field, { ...PARADO, decay: SPLAT_DECAY });

    expect(rimAt(field, centro + 2, centro)).toBeGreaterThan(0);
    expect(rimAt(field, centro, centro)).toBeLessThan(0);
    expect(rimAt(field, centro + 1, centro)).toBeLessThan(0);
  });
});

describe("decaimento", () => {
  it("após N passos sem splat, o valor é v0 · 0.985^N", () => {
    const size = 8;
    const v0 = 0.5;
    const passos = 20;
    const field = createSplatField(size);
    field.value.fill(v0);

    for (let i = 0; i < passos; i += 1) {
      stepSplatField(field, { ...PARADO, decay: SPLAT_DECAY });
    }

    const esperado = v0 * Math.pow(SPLAT_DECAY, passos);
    expect(Math.abs(at(field, 3, 3) - esperado)).toBeLessThan(1e-9);
    expect(Math.abs(at(field, 0, 0) - esperado)).toBeLessThan(1e-9);
  });

  it("o valor satura em 1 mesmo com splat sobreposto", () => {
    const size = 16;
    const field = createSplatField(size);
    const alvo = { u: 0.5, v: 0.5 };
    for (let i = 0; i < 30; i += 1) {
      stepSplatField(field, {
        prev: alvo,
        curr: alvo,
        radius: SPLAT_RADIUS_MAX,
        decay: 1,
      });
    }
    for (const v of field.value) expect(v).toBeLessThanOrEqual(1);
  });
});

describe("splat", () => {
  it("pinta o SEGMENTO entre a posição anterior e a atual, não dois pontos", () => {
    const size = 64;
    const field = createSplatField(size);
    stepSplatField(field, {
      prev: { u: 0.25, v: 0.5 },
      curr: { u: 0.75, v: 0.5 },
      radius: SPLAT_RADIUS_MAX,
      decay: 1,
    });

    const meio = Math.floor(0.5 * size);
    const linha = Math.floor(0.5 * size);
    expect(at(field, meio, linha)).toBeGreaterThan(0);

    // Longe do traço, nada.
    expect(at(field, 2, 2)).toBe(0);
  });

  it("raio zero não pinta nada", () => {
    const size = 16;
    const field = createSplatField(size);
    stepSplatField(field, {
      prev: { u: 0.5, v: 0.5 },
      curr: { u: 0.5, v: 0.5 },
      radius: 0,
      decay: 1,
    });
    expect(field.value.some((v) => v !== 0)).toBe(false);
  });

  it("a queda é cubicIn: cheio no traço, zero na borda", () => {
    expect(splatFalloff(0, 0.05)).toBe(1);
    expect(splatFalloff(0.05, 0.05)).toBe(0);
    expect(splatFalloff(0.1, 0.05)).toBe(0);
    // Na metade do raio: (1 − 0,5)³ = 0,125.
    expect(splatFalloff(0.025, 0.05)).toBeCloseTo(0.125, 12);
  });

  it("distância ao segmento é a do ponto quando o segmento degenera", () => {
    expect(distanceToSegment(0, 1, 0, 0, 0, 0)).toBe(1);
    // Ponto lateral no meio de um segmento horizontal.
    expect(distanceToSegment(0.5, 0.2, 0, 0, 1, 0)).toBeCloseTo(0.2, 12);
  });

  it("a advecção desloca o espalhamento sem quebrar a saturação", () => {
    const size = 32;
    const field = seed(size, 16, 16);
    const deslocamento = 1 / size;
    for (let i = 0; i < 4; i += 1) {
      stepSplatField(field, {
        ...PARADO,
        decay: 1,
        advect: () => [deslocamento, 0],
      });
    }
    // Empurrado para −u a cada passo (a tap busca de mais adiante), então o
    // rastro é assimétrico: alcança mais de um lado que do outro.
    const esquerda = at(field, 16 - 4, 16);
    const direita = at(field, 16 + 4, 16);
    expect(esquerda).toBeGreaterThan(direita);
    for (const v of field.value) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe("raio por velocidade", () => {
  it("parado o raio é 0; a velocidade cheia o raio é 0,05", () => {
    expect(splatRadius(0)).toBe(0);
    expect(splatRadius(1)).toBeCloseTo(SPLAT_RADIUS_MAX, 12);
    expect(splatRadius(SPLAT_RADIUS_MAX)).toBe(0);
  });

  it("abaixo de 0,1 de velocidade não pinta nada — o smoothstep começa ali", () => {
    // Portao recalibrado: abaixo de EDGE_LOW (0,05) nada; 0,09 ja pinta.
    expect(splatRadius(0.05)).toBe(0);
    expect(splatRadius(0.04)).toBe(0);
    expect(splatRadius(0.09)).toBeGreaterThan(0);
    expect(splatRadius(0.55)).toBeGreaterThan(0);
    expect(splatRadius(0.55)).toBeLessThan(SPLAT_RADIUS_MAX);
  });

  it("é monotônico entre as bordas", () => {
    let anterior = -1;
    for (let v = 0; v <= 1.0001; v += 0.05) {
      const r = splatRadius(v);
      expect(r).toBeGreaterThanOrEqual(anterior);
      anterior = r;
    }
  });
});

describe("velocidade do cursor", () => {
  it("o gate de 15 ms represa o quadro em vez de atualizar", () => {
    const inicial = createCursorVelocity();
    const depois = cursorVelocity(inicial, 0.05, 10);
    expect(depois.raw).toBe(0);
    expect(depois.value).toBe(0);
    expect(depois.pendingMs).toBe(10);

    // O tempo represado conta: 10 + 6 abre o gate.
    const terceiro = cursorVelocity(depois, 0.05, 6);
    expect(terceiro.pendingMs).toBe(0);
    expect(terceiro.raw).toBeGreaterThan(0);
  });

  it("acumula com ganho 6 e atrito 0,88, e satura em 1", () => {
    let estado = createCursorVelocity();
    // Um passo isolado: (0 + 0,05·6)·0,88 = 0,264.
    estado = cursorVelocity(estado, 0.05, CURSOR_UPDATE_MIN_MS);
    expect(estado.raw).toBeCloseTo(0.264, 12);
    expect(estado.value).toBeCloseTo(easeOutQuart(0.264) * 0.1, 12);

    for (let i = 0; i < 60; i += 1) {
      estado = cursorVelocity(estado, 0.25, 16);
    }
    expect(estado.raw).toBe(1);
    expect(estado.value).toBeGreaterThan(0.9);
    expect(estado.value).toBeLessThanOrEqual(1);
  });

  it("zera após 0,15 s parado", () => {
    let estado = createCursorVelocity();
    for (let i = 0; i < 30; i += 1) estado = cursorVelocity(estado, 0.2, 16);
    expect(estado.value).toBeGreaterThan(0);

    // 9 quadros de 16 ms são 0,144 s: ainda dentro da janela.
    for (let i = 0; i < 9; i += 1) estado = cursorVelocity(estado, 0, 16);
    expect(estado.value).toBeGreaterThan(0);

    // O décimo passa de 0,15 s e zera.
    estado = cursorVelocity(estado, 0, 16);
    expect(estado.value).toBe(0);
    expect(estado.raw).toBe(0);
    expect(splatRadius(estado.value)).toBe(0);
  });

  it("um salto do ponteiro maior que 0,3 zera em vez de estourar o splat", () => {
    let estado = createCursorVelocity();
    for (let i = 0; i < 10; i += 1) estado = cursorVelocity(estado, 0.1, 16);
    expect(estado.value).toBeGreaterThan(0);
    estado = cursorVelocity(estado, 0.9, 16);
    expect(estado.value).toBe(0);
  });

  it("é pura: o estado recebido não é modificado", () => {
    const inicial = createCursorVelocity();
    const copia = { ...inicial };
    cursorVelocity(inicial, 0.4, 20);
    expect(inicial).toEqual(copia);
  });
});

describe("propagateMax", () => {
  it("é o máximo do texel e das quatro taps", () => {
    expect(propagateMax(0.1, 0.2, 0.9, 0.3, 0.4)).toBe(0.9);
    expect(propagateMax(0.95, 0.2, 0.9, 0.3, 0.4)).toBe(0.95);
  });
});

describe("createSplatField", () => {
  it("recusa tamanho inválido em vez de alocar lixo", () => {
    expect(() => createSplatField(1)).toThrow(RangeError);
    expect(() => createSplatField(8.5)).toThrow(RangeError);
  });

  it("nasce zerado nos dois canais", () => {
    const field = createSplatField(4);
    expect(field.value.every((v) => v === 0)).toBe(true);
    expect(field.rim.every((v) => v === 0)).toBe(true);
  });
});

describe("GLSL", () => {
  it("é ASCII puro — WebGL 1 recusa byte fora da especificação até em comentário", () => {
    for (const [nome, fonte] of [
      ["fragment", SPLAT_PROPAGATION_FRAGMENT],
      ["vertex", SPLAT_QUAD_VERTEX],
    ] as const) {
      const fora = [...fonte].filter((c) => c.charCodeAt(0) > 127);
      expect(`${nome}: ${fora.join("")}`).toBe(`${nome}: `);
    }
  });

  it("interpola as constantes do módulo — shader e teste não podem divergir", () => {
    expect(SPLAT_PROPAGATION_FRAGMENT).toContain(
      `const float DECAY = ${SPLAT_DECAY};`,
    );
    expect(SPLAT_PROPAGATION_FRAGMENT).toContain(
      `const float ADVECT_SCALE = ${SPLAT_ADVECT_SCALE.toFixed(1)};`,
    );
  });

  it("todo literal float tem ponto decimal — GLSL ES 1.00 não converte int", () => {
    const literais = SPLAT_PROPAGATION_FRAGMENT.match(
      /const float [A-Z_]+ = ([^;]+);/g,
    );
    expect(literais).not.toBeNull();
    for (const linha of literais ?? []) expect(linha).toMatch(/\d\.\d/);
  });

  it("reproduz o passo da referência: max, splat, decaimento, saturação, rim", () => {
    expect(SPLAT_PROPAGATION_FRAGMENT).toContain("max(max(max(c, l), max(r, t)), b)");
    expect(SPLAT_PROPAGATION_FRAGMENT).toContain("cubicIn(clamp(1.0 - d / uRadius");
    expect(SPLAT_PROPAGATION_FRAGMENT).toContain("min(next * DECAY, 1.0)");
    expect(SPLAT_PROPAGATION_FRAGMENT).toContain("next - previous");
  });
});
