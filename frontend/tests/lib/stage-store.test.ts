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
});
