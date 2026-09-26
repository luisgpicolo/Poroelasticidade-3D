/**
 * A conta que decide se o trilho de tempo está dizendo a verdade.
 *
 * Regra do `DESIGN.md`, seção "Dado honesto": ausência é travessão, nunca zero,
 * e nunca silêncio com cara de sucesso. Uma execução de 50 passos que só tem 7
 * quadros precisa DIZER isso — quantos foram pedidos, quantos existem, e por
 * quê.
 */
import { describe, it, expect } from "vitest";
import {
  describeFrameGap,
  frameAvailability,
  frameCountLabel,
  frameGapNotice,
  frameSummaryLabel,
} from "@/lib/frame-budget";

describe("frameAvailability", () => {
  it("uma execução completa tem um quadro por passo, mais o instante t = 0", () => {
    const a = frameAvailability(50, 51);
    expect(a.expectedFrames).toBe(51);
    expect(a.complete).toBe(true);
    expect(a.known).toBe(true);
  });

  it("o caso relatado: 50 passos pedidos, 7 quadros disponíveis", () => {
    const a = frameAvailability(50, 7);
    expect(a.requestedSteps).toBe(50);
    expect(a.availableFrames).toBe(7);
    expect(a.expectedFrames).toBe(51);
    expect(a.complete).toBe(false);
  });

  it("mais quadros que o esperado ainda conta como completa — nada foi perdido", () => {
    expect(frameAvailability(50, 61).complete).toBe(true);
  });

  it("sem malha, nada é afirmado: a contagem é desconhecida, não zero", () => {
    const a = frameAvailability(50, 0);
    expect(a.known).toBe(false);
    // `complete` não pode dizer "sim" nem "não" sobre o que não foi medido.
    expect(a.complete).toBe(false);
  });

  it("sem saber quantos passos foram pedidos, não há lacuna a alegar", () => {
    const a = frameAvailability(undefined, 7);
    expect(a.known).toBe(false);
    expect(a.complete).toBe(true);
  });
});

describe("frameCountLabel — ausência é travessão", () => {
  it("mostra a razão quando há medição", () => {
    expect(frameCountLabel(frameAvailability(50, 7))).toBe("7/51 frames");
  });

  it("sem quadros, travessão — nunca 0/51", () => {
    expect(frameCountLabel(frameAvailability(50, 0))).toBe("—");
  });

  it("sem passos pedidos, travessão — nunca um número inventado", () => {
    expect(frameCountLabel(frameAvailability(undefined, 7))).toBe("—");
  });

  it("nunca usa dois hifens no lugar do travessão", () => {
    expect(frameCountLabel(frameAvailability(50, 0))).not.toContain("--");
  });
});

describe("describeFrameGap — quantos foram pedidos, quantos existem, e por quê", () => {
  it("silêncio só quando a animação está completa", () => {
    expect(
      describeFrameGap(frameAvailability(50, 51), { reason: "densidade-da-malha" }),
    ).toBeNull();
  });

  it("densidade da malha: diz os três números e nomeia a causa", () => {
    const frase = describeFrameGap(frameAvailability(50, 7), {
      reason: "densidade-da-malha",
      nodeCount: 46965,
    });
    expect(frase).not.toBeNull();
    expect(frase).toContain("7");
    expect(frase).toContain("51");
    expect(frase).toContain("50 requested steps");
    expect(frase).toContain("46,965"); // English thousands separator
    expect(frase).toMatch(/sample budget/i);
  });

  it("sem a contagem de nós, a frase não inventa a densidade", () => {
    const frase = describeFrameGap(frameAvailability(50, 7), {
      reason: "densidade-da-malha",
    });
    expect(frase).toMatch(/sample budget/i);
    expect(frase).not.toMatch(/nodes/);
  });

  it("execução interrompida tem causa própria — não é amostragem", () => {
    const frase = describeFrameGap(frameAvailability(50, 7), {
      reason: "execucao-interrompida",
    });
    expect(frase).toMatch(/stopped before completion/i);
    expect(frase).not.toMatch(/sample budget/i);
  });

  it("execução em andamento diz que os quadros ainda virão", () => {
    const frase = describeFrameGap(frameAvailability(50, 7), {
      reason: "execucao-em-andamento",
    });
    expect(frase).toMatch(/has not finished/i);
    expect(frase).not.toMatch(/sample budget/i);
  });

  it("causa desconhecida é dita como desconhecida, não maquiada", () => {
    const frase = describeFrameGap(frameAvailability(50, 7), { reason: "desconhecida" });
    expect(frase).toMatch(/was not recorded/i);
  });

  it("sem medição, a frase diz que a malha não chegou — e não alega lacuna", () => {
    const frase = describeFrameGap(frameAvailability(50, 0), {
      reason: "densidade-da-malha",
    });
    expect(frase).toMatch(/was unavailable/i);
    expect(frase).toContain("—");
  });
});

describe("frameGapNotice — carregando não é ausente", () => {
  const densa = {
    requestedSteps: 50,
    availableFrames: 0,
    reason: "densidade-da-malha" as const,
    nodeCount: 0,
  };

  it("enquanto a malha está a caminho, nenhum aviso é desenhado", () => {
    expect(frameGapNotice({ ...densa, meshLoading: true })).toBeNull();
  });

  it("terminado o carregamento sem malha, o aviso diz que ela não chegou", () => {
    const frase = frameGapNotice({ ...densa, meshLoading: false });
    expect(frase).toMatch(/was unavailable/i);
    expect(frase).toContain("—");
  });

  it("com malha completa não há aviso, carregando ou não", () => {
    const cheia = { requestedSteps: 50, availableFrames: 51, reason: "densidade-da-malha" as const };
    expect(frameGapNotice({ ...cheia, meshLoading: false })).toBeNull();
    expect(frameGapNotice({ ...cheia, meshLoading: true })).toBeNull();
  });

  it("a lacuna real continua sendo dita depois que a malha chega", () => {
    const frase = frameGapNotice({
      requestedSteps: 50,
      availableFrames: 7,
      reason: "densidade-da-malha",
      nodeCount: 46965,
      meshLoading: false,
    });
    expect(frase).toContain("7 of 51 frames");
  });
});

describe("frameSummaryLabel — the header count is always visible", () => {
  it("a complete 100-step run reads 101/101 frames", () => {
    expect(frameSummaryLabel(frameAvailability(100, 101))).toBe("101/101 frames");
  });
  it("a legitimately shorter FEM output still shows both numbers", () => {
    expect(frameSummaryLabel(frameAvailability(50, 7))).toBe("7/51 frames");
  });
  it("without the requested count, it states only what exists", () => {
    expect(frameSummaryLabel(frameAvailability(undefined, 7))).toBe("7 frames");
    expect(frameSummaryLabel(frameAvailability(undefined, 1))).toBe("1 frame");
  });
  it("without any measurement it is a dash — never 0, NaN or undefined", () => {
    for (const label of [frameSummaryLabel(frameAvailability(50, 0)),
      frameSummaryLabel(frameAvailability(Number.NaN, Number.NaN)),
      frameSummaryLabel(frameAvailability(undefined, undefined))]) {
      expect(label).toBe("— frames");
      expect(label).not.toMatch(/NaN|undefined|\b0\b/);
    }
  });
});
