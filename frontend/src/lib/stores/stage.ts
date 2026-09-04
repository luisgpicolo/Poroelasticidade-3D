import { create } from "zustand";

export type StageField = "displacement" | "pressure" | "vonMises";
/* Sem "gallery": o valor existia no tipo e NENHUM consumidor o distinguia —
   `field-stage.tsx` so separa "none" de todo o resto, entao "gallery" se
   comportava exatamente como "current". Um tipo que promete um modo que
   ninguem implementa convida a proxima rota a declara-lo e receber outra
   coisa. Quando houver galeria de verdade, o valor volta junto com ela. */
export type StageSpecimen = "current" | "none";
export type StageHud = "full" | "minimal" | "none";
export type StageSurface = "transparent" | "glass-dock" | "glass-full";

export interface StageIntent {
  specimen: StageSpecimen;
  hud: StageHud;
  surface: StageSurface;
}

export interface StageState extends StageIntent {
  simulationId: string | null;
  field: StageField;
  timestep: number;
  totalSteps: number;
  zExaggeration: number;
  /** 1 = campo em cena; 0.25 = ocioso. O palco nunca desmonta. */
  intensity: number;
  setSimulation: (id: string | null) => void;
  applyIntent: (intent: StageIntent) => void;
  setField: (field: StageField) => void;
  setTimestep: (step: number) => void;
  setTotalSteps: (n: number) => void;
  setZExaggeration: (z: number) => void;
}

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : v > 0 ? hi : lo;

const IDLE_INTENSITY = 0.25;

export const useStageStore = create<StageState>((set) => ({
  simulationId: null,
  specimen: "none",
  hud: "none",
  surface: "transparent",
  field: "displacement",
  timestep: 0,
  totalSteps: 0,
  zExaggeration: 1,
  intensity: IDLE_INTENSITY,

  setSimulation: (id) => set({ simulationId: id, timestep: 0 }),

  applyIntent: (intent) =>
    set({
      ...intent,
      intensity: intent.specimen === "none" ? IDLE_INTENSITY : 1,
    }),

  setField: (field) => set({ field }),

  setTimestep: (step) =>
    set((s) => ({ timestep: clamp(Math.round(step), 0, s.totalSteps) })),

  setTotalSteps: (n) =>
    set((s) => {
      const totalSteps = clamp(Math.round(n), 0, Number.MAX_SAFE_INTEGER);
      return { totalSteps, timestep: clamp(s.timestep, 0, totalSteps) };
    }),

  setZExaggeration: (z) => set({ zExaggeration: clamp(z, 1, 50) }),
}));
