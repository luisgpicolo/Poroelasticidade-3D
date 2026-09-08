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
/**
 * Abertura cinematográfica × plataforma.
 *
 * `"opening"` é um estado do PALCO, não um truque de CSS dentro da rota `/`.
 * A diferença importa: quem esconde espinha, telemetria e trilho de tempo é o
 * `control-room.tsx`, que é o dono deles — a rota nunca alcança esses
 * componentes, e uma rota que tentasse escondê-los por cima (um `div` preto,
 * um `z-index`) deixaria os botões clicáveis e focáveis por baixo.
 *
 * `"platform"` é o padrão de todas as rotas, e é o que `applyIntent` assume
 * quando a intenção não diz nada — foi assim que as doze rotas existentes
 * continuaram válidas sem uma linha de mudança.
 */
export type StageOverture = "opening" | "platform";

/**
 * Rotas que ABREM em modo abertura.
 *
 * Existe porque a intenção da rota só chega à store num efeito de layout, isto
 * é, **depois** do HTML do servidor. Sem esta lista o primeiro HTML de `/` sai
 * com espinha, telemetria e trilho de tempo visíveis, e eles somem quando o
 * JavaScript assume — o dono pediu uma abertura sem cromo nenhum, e um piscar
 * de cromo antes de hidratar é exatamente o que ele não quer ver.
 *
 * É uma lista, e não uma regra esperta, porque só existe UMA rota assim. No dia
 * em que houver duas, o custo de acrescentar é uma linha; o custo de uma
 * heurística errada é o cromo sumir numa rota onde ele é o produto.
 *
 * Ela NÃO substitui a declaração da rota: manda apenas no primeiro quadro,
 * antes da hidratação. Depois disso quem manda é `overture` na store, como
 * sempre (ver `ControlRoom`).
 */
export const OVERTURE_ROUTES: ReadonlySet<string> = new Set(["/"]);

/** A rota abre em modo abertura? Tolera barra final e `null` do `usePathname`. */
export function routeOpensOverture(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const limpo = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return OVERTURE_ROUTES.has(limpo === "" ? "/" : limpo);
}

export interface StageIntent {
  specimen: StageSpecimen;
  hud: StageHud;
  surface: StageSurface;
  /** Ausente = `"platform"`. Só a rota `/` declara `"opening"`. */
  overture?: StageOverture;
}

export interface StageState extends StageIntent {
  viewport: { left: number; top: number; width: number; height: number } | null;
  setViewport: (viewport: StageState["viewport"]) => void;
  wireframe: boolean;
  setWireframe: (wireframe: boolean) => void;
  fitKey: number;
  fitCamera: () => void;
  /** No estado (ao contrário da intenção) o valor é sempre concreto. */
  overture: StageOverture;
  simulationId: string | null;
  field: StageField;
  timestep: number;
  renderedFrame: { simulationId: string; step: number; field: StageField } | null;
  markFrameRendered: (simulationId: string, step: number, field: StageField) => void;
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
  /**
   * Troca abertura ↔ plataforma sem redeclarar a intenção inteira.
   *
   * A rolagem da rota `/` chama isto dezenas de vezes por sessão; passar por
   * `applyIntent` reescreveria `specimen`/`hud`/`surface` com os mesmos
   * valores a cada travessia do limiar e acordaria todo assinante da store.
   * Aqui o `set` é curto-circuitado quando o valor não mudou — a store não
   * notifica ninguém à toa.
   */
  setOverture: (overture: StageOverture) => void;
}

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : v > 0 ? hi : lo;

const IDLE_INTENSITY = 0.25;

export const useStageStore = create<StageState>((set) => ({
  viewport: null,
  setViewport: (viewport) => set({ viewport }),
  // A field should open legibly before its element edges are requested. The
  // result viewer applies the validated display preference for each new visit.
  wireframe: false,
  setWireframe: (wireframe) => set({ wireframe }),
  fitKey: 0,
  fitCamera: () => set((s) => ({ fitKey: s.fitKey + 1 })),
  simulationId: null,
  specimen: "none",
  hud: "none",
  surface: "transparent",
  overture: "platform",
  field: "displacement",
  timestep: 0,
  renderedFrame: null,
  markFrameRendered: (simulationId, step, field) => set((s) => {
    if (s.simulationId !== simulationId || s.timestep !== step || s.field !== field ||
        (s.renderedFrame?.simulationId === simulationId &&
         s.renderedFrame.step === step && s.renderedFrame.field === field)) return s;
    return { renderedFrame: { simulationId, step, field } };
  }),
  totalSteps: 0,
  zExaggeration: 1,
  intensity: IDLE_INTENSITY,

  setSimulation: (id) => set({ simulationId: id, timestep: 0, renderedFrame: null }),

  applyIntent: (intent) =>
    set({
      ...intent,
      // Uma rota que não fala de abertura está pedindo a plataforma. Sem este
      // `??`, navegar de `/` para qualquer outra rota deixaria o cromo
      // escondido — a intenção anterior sobreviveria à navegação, porque a
      // store nunca desmonta.
      overture: intent.overture ?? "platform",
      intensity: intent.specimen === "none" ? IDLE_INTENSITY : 1,
    }),

  setField: (field) => set((s) => s.field === field ? s : { field, renderedFrame: null }),

  setTimestep: (step) =>
    set((s) => {
      const timestep = clamp(Math.round(step), 0, s.totalSteps);
      return timestep === s.timestep ? s : { timestep, renderedFrame: null };
    }),

  setTotalSteps: (n) =>
    set((s) => {
      const totalSteps = clamp(Math.round(n), 0, Number.MAX_SAFE_INTEGER);
      return { totalSteps, timestep: clamp(s.timestep, 0, totalSteps) };
    }),

  setZExaggeration: (z) => set({ zExaggeration: clamp(z, 1, 50) }),

  setOverture: (overture) =>
    set((s) => (s.overture === overture ? s : { overture })),
}));
