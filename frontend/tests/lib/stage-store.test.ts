import { describe, it, expect, beforeEach } from "vitest";
import { useStageStore } from "@/lib/stores/stage";

const initial = useStageStore.getState();

describe("store do palco", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("começa ocioso, sem simulação", () => {
    const s = useStageStore.getState();
    expect(s.simulationId).toBeNull();
    expect(s.timestep).toBe(0);
    expect(s.field).toBe("displacement");
  });

  it("prende o passo entre 0 e totalSteps", () => {
    useStageStore.getState().setTotalSteps(100);
    useStageStore.getState().setTimestep(250);
    expect(useStageStore.getState().timestep).toBe(100);
    useStageStore.getState().setTimestep(-7);
    expect(useStageStore.getState().timestep).toBe(0);
  });

  it("reduz totalSteps também prende o passo corrente", () => {
    const s = useStageStore.getState();
    s.setTotalSteps(100);
    s.setTimestep(80);
    s.setTotalSteps(50);
    expect(useStageStore.getState().timestep).toBe(50);
  });

  it("intenção sem corpo de prova baixa a intensidade do palco", () => {
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "glass-full",
    });
    expect(useStageStore.getState().intensity).toBeCloseTo(0.25);
  });

  it("intenção com corpo de prova devolve a intensidade cheia", () => {
    const s = useStageStore.getState();
    s.applyIntent({ specimen: "none", hud: "none", surface: "glass-full" });
    s.applyIntent({ specimen: "current", hud: "full", surface: "transparent" });
    expect(useStageStore.getState().intensity).toBe(1);
  });

  it("trocar de simulação zera o passo", () => {
    const s = useStageStore.getState();
    s.setTotalSteps(100);
    s.setTimestep(42);
    s.setSimulation("demo-terzaghi-tet4");
    expect(useStageStore.getState().timestep).toBe(0);
  });

  it("prende o exagero vertical entre 1 e 50", () => {
    useStageStore.getState().setZExaggeration(999);
    expect(useStageStore.getState().zExaggeration).toBe(50);
    useStageStore.getState().setZExaggeration(0);
    expect(useStageStore.getState().zExaggeration).toBe(1);
  });

  it("clamp trata os extremos não finitos pelo lado certo", () => {
    const s = useStageStore.getState();
    s.setTotalSteps(100);
    s.setTimestep(Number.POSITIVE_INFINITY);
    expect(useStageStore.getState().timestep).toBe(100);
    s.setTimestep(Number.NEGATIVE_INFINITY);
    expect(useStageStore.getState().timestep).toBe(0);
    s.setTimestep(Number.NaN);
    expect(useStageStore.getState().timestep).toBe(0);
  });

  it("a intensidade segue o corpo de prova, não o HUD", () => {
    const s = useStageStore.getState();
    // HUD cheio, sem corpo de prova: tem que ficar ocioso
    s.applyIntent({ specimen: "none", hud: "full", surface: "transparent" });
    expect(useStageStore.getState().intensity).toBeCloseTo(0.25);
    // Corpo de prova em cena SEM HUD nenhum: intensidade cheia mesmo assim.
    // Este e o par que da sentido ao caso — o de cima tem HUD e nao tem corpo
    // de prova, este tem corpo de prova e nao tem HUD. Trocar aqui por "none"
    // apagaria justamente a variavel sob teste.
    s.applyIntent({ specimen: "current", hud: "none", surface: "glass-full" });
    expect(useStageStore.getState().intensity).toBe(1);
  });
});
