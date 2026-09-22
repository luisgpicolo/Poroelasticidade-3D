"use client";

import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle,
  Layers,
  Loader2,
  Play,
  Square,
} from "lucide-react";
import { MicroLabel } from "@/components/ui/hud";
import { useDeploymentMode } from "@/components/deployment-mode";
import { ROCK_TYPES } from "@/lib/rocks-database";
import { FLUID_TYPES } from "@/lib/fluids-database";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { solverClient } from "@/lib/api-client";
import { ANALYTICAL_SOLVER_TYPE } from "@/lib/terzaghi-solver";
import { runHostedAnalytical } from "@/lib/hosted-analytical-client";
import { assertValidSimConfig, validateSimConfig } from "@/lib/simulation-validation";
import { supportedElementIds, unsupportedElementMessage } from "./element-support";
import {
  MESH_CACHE_SCHEMA,
  describeMeshCacheOutcome,
  recipeFromSimulation,
  rememberRecipe,
  saveMeshToCache,
  type MeshCacheOutcome,
} from "@/lib/mesh-store";
import {
  ELEMENT_TYPES,
  type BatchRun,
  type SimConfig,
  type SimStatus,
  type SolverResults,
  type StatusResponse,
} from "@/types/solver";
import { cn } from "@/lib/utils";

/* ═══════════════════════════════════════════════════════════════════════════
   Helpers de execução (compartilhados com a página)
   ═══════════════════════════════════════════════════════════════════════════ */

/** Resolve the effective material/fluid for a run: a selected real-reservoir
 *  preset overrides the rock/fluid dropdowns; otherwise use rock + fluid. */
export function resolveMaterial(cfg: SimConfig) {
  const reservoir = cfg.reservoirId
    ? RESERVOIR_EXAMPLES.find((r) => r.id === cfg.reservoirId)
    : undefined;
  if (reservoir) {
    return { ...reservoir.material, fluid_bulk_modulus:cfg.fluidBulkModulus ?? 2.2e9 };
  }
  const rock = ROCK_TYPES.find((r) => r.id === cfg.rockId);
  const fluid = FLUID_TYPES.find((f) => f.id === cfg.fluidId);
  return {
    young_modulus: rock?.properties.youngs_modulus.value ?? 14.4e9,
    poisson_ratio: rock?.properties.poissons_ratio.value ?? 0.2,
    permeability: rock?.properties.permeability.value ?? 1e-13,
    biot_coefficient: rock?.properties.biot_coefficient.value ?? 0.79,
    porosity: rock?.properties.porosity.value ?? 0.2,
    fluid_viscosity: fluid?.properties.viscosity.value ?? 1e-3,
    fluid_bulk_modulus: cfg.fluidBulkModulus ?? fluid?.properties.bulk_modulus.value ?? 2.2e9,
  };
}

export function buildApiConfig(cfg: SimConfig) {
  assertValidSimConfig(cfg);
  const m = resolveMaterial(cfg);
  const reservoir = cfg.reservoirId
    ? RESERVOIR_EXAMPLES.find((r) => r.id === cfg.reservoirId)
    : undefined;
  return {
    geometry: {
      length: cfg.length,
      width: cfg.width,
      height: cfg.height,
    },
    // Real-reservoir presets carry a structural shape (anticline/dome) so the
    // mesh is a geological geometry, not a flat box.
    ...(reservoir ? { structure: reservoir.structure } : {}),
    material: {
      young_modulus: m.young_modulus,
      poisson_ratio: m.poisson_ratio,
      permeability: m.permeability,
      biot_coefficient: m.biot_coefficient,
      porosity: m.porosity,
      fluid_viscosity: m.fluid_viscosity,
      fluid_bulk_modulus: m.fluid_bulk_modulus,
    },
    element_type: cfg.elementType,
    solver: {
      time_steps: cfg.timeSteps,
      total_time: cfg.totalTime,
      tolerance: cfg.tolerance,
      element_size: cfg.elementSize,
    },
    load_magnitude: cfg.loadMagnitude,
  };
}

/**
 * Nome visível de uma execução.
 *
 * Chamava TUDO de "FEM Solver — TET10", inclusive o resultado analítico rodado
 * no navegador (a rota que o próprio cabeçalho do resultado descreve como
 * "Analytical Terzaghi 1D learning result"), e duas execuções seguidas ficavam
 * com nomes idênticos na lista. O nome agora diz três coisas que distinguem
 * uma execução da outra: a ROTA de cálculo, o RESERVATÓRIO e a HORA.
 */
export function runDisplayName(cfg: SimConfig, solverType: string, at: Date): string {
  const route =
    solverType === ANALYTICAL_SOLVER_TYPE ? "Analytical Terzaghi" : "FEM Solver";
  const subject = cfg.reservoirId
    ? RESERVOIR_EXAMPLES.find((r) => r.id === cfg.reservoirId)?.name ?? cfg.reservoirId
    : "Custom block";
  // 24 h, como os rótulos de `components/analysis/simulation-label`: os dois
  // aparecem lado a lado nos mesmos seletores, e "05:54 PM" ao lado de "17:49"
  // parecia horário de outra execução.
  const clock = at.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${route} — ${subject} · ${cfg.elementType.toUpperCase()} · ${clock}`;
}

/* ── localStorage housekeeping ─────────────────────────────────────────────
 * Old runs accumulate sim/mesh/probe blobs (meshes are MBs each) until the
 * ~5-10 MB origin quota is hit; then setItem throws and the silent catch made
 * new runs "disappear" (detail page → "Simulation not found"). We prune
 * expired fem-* entries before persisting and, if a write still hits the
 * quota, evict the oldest fem-* entries (LRU) and retry. Demo entries
 * (poro3d_sim_demo-*) are never touched.
 *
 * O despejo é para o que ESTÁ perto de caber. Payload que sabidamente não cabe
 * (a malha de um reservatório real pede 8 a 12 MB numa cota de ~5 MB) nem entra
 * neste laço: `saveMeshToCache` mede antes, e por isso executar Volve deixou de
 * apagar até 30 execuções anteriores para, no fim, falhar do mesmo jeito.
 * ────────────────────────────────────────────────────────────────────────── */

const LS_RUN_KEY = /^poro3d_(sim|mesh|probes)_fem-/;
const LS_RUN_TTL_MS = 24 * 60 * 60 * 1000;

function lsEntryTimestamp(raw: string | null): number {
  if (!raw) return 0;
  try {
    const o = JSON.parse(raw);
    return o?._savedAt ?? o?.ts ?? 0;
  } catch {
    return 0; // unparseable → treat as ancient
  }
}

/** Remove fem-* entries older than the TTL and prune the id index. */
function pruneExpiredRuns(): void {
  try {
    const now = Date.now();
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && LS_RUN_KEY.test(k)) {
        if (now - lsEntryTimestamp(localStorage.getItem(k)) > LS_RUN_TTL_MS) {
          doomed.push(k);
        }
      }
    }
    doomed.forEach((k) => localStorage.removeItem(k));
    const ids: string[] = JSON.parse(localStorage.getItem("poro3d_sim_ids") ?? "[]");
    const alive = ids.filter(
      (id) => !id.startsWith("fem-") || localStorage.getItem(`poro3d_sim_${id}`) !== null,
    );
    if (alive.length !== ids.length) {
      localStorage.setItem("poro3d_sim_ids", JSON.stringify(alive));
    }
  } catch {
    /* best effort */
  }
}

/** Evict the single oldest fem-* entry (not belonging to `exceptId`). */
function evictOldestRun(exceptId: string): boolean {
  let oldestKey: string | null = null;
  let oldestTs = Infinity;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !LS_RUN_KEY.test(k) || k.includes(exceptId)) continue;
    const ts = lsEntryTimestamp(localStorage.getItem(k));
    if (ts < oldestTs) {
      oldestTs = ts;
      oldestKey = k;
    }
  }
  if (!oldestKey) return false;
  localStorage.removeItem(oldestKey);
  return true;
}

/** setItem that survives QuotaExceeded by evicting old runs and retrying. */
function lsSetWithEviction(key: string, value: string, exceptId: string): boolean {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      if (!evictOldestRun(exceptId)) return false;
    }
  }
  return false;
}

/**
 * Veredito da persistência de uma execução — o que foi guardado, o que não foi
 * e se a malha ainda pode ser refeita. A página usa isto para dizer a verdade
 * na tela em vez de deixar a falha só no console.
 */
export interface PersistOutcome {
  /** A configuração (receita da malha) foi gravada no navegador. */
  recipeStored: boolean;
  /** O que aconteceu com a malha. */
  mesh: MeshCacheOutcome;
  /** A malha pode ser refeita a partir da configuração, mesmo sem cache. */
  replayable: boolean;
  /** Contagem de quadros de animação — o pedido contra o que existe. */
  frames: {
    /** Passos de tempo pedidos na configuração. */
    requestedSteps: number;
    /** Quadros que o solver produziu (o instante `t = 0` incluído). */
    fromSolver: number;
    /** Quadros que foram para o cache. Menor que `fromSolver` só com poda. */
    stored: number;
  };
  /** Frase em PT-BR quando algo não foi guardado; `null` quando tudo coube. */
  warning: string | null;
}

/**
 * Título do painel de aviso, escolhido pelo que de fato aconteceu.
 *
 * "Resultado não guardado" para uma malha que FOI guardada, só que com menos
 * quadros, seria a mesma classe de erro que o painel existe para evitar.
 */
export function persistenceHeadline(outcome: PersistOutcome): string {
  if (outcome.recipeStored && outcome.mesh.kind === "stored") {
    return "Animation reduced to fit in browser storage.";
  }
  return "Result was not saved in browser storage.";
}

/**
 * Persist solver results to localStorage so the simulation detail page can
 * read them even when Vercel serves the GET from a different serverless
 * instance (where the in-memory solverStore is empty).
 *
 * Devolve um `PersistOutcome`: gravação que falha em silêncio é o defeito, não
 * o efeito colateral.
 */
export function persistResultsToLocalStorage(
  simId: string,
  resultsData: SolverResults,
  cfg: SimConfig,
): PersistOutcome {
  const noFrames = {
    requestedSteps: cfg.timeSteps,
    fromSolver: resultsData.mesh?.time_steps?.length ?? 0,
    stored: 0,
  };
  const unavailable: PersistOutcome = {
    recipeStored: false,
    mesh: { kind: "unavailable" },
    replayable: false,
    frames: noFrames,
    warning: describeMeshCacheOutcome({ kind: "unavailable" }),
  };
  if (typeof window === "undefined") return unavailable;
  try {
    // Free quota from expired runs BEFORE writing — accumulated old meshes
    // were exhausting localStorage and silently dropping new runs.
    pruneExpiredRuns();

    const at = new Date();
    const now = at.toISOString();
    const solverType = resultsData.solver_type || "fenicsx_biot";
    /** A malha desta execução pode ser refeita no navegador? */
    const replayableSolver = solverType === ANALYTICAL_SOLVER_TYPE;

    // Build a Simulation-shaped object so the detail page can render it
    const simulation = {
      id: simId,
      name: runDisplayName(cfg, solverType, at),
      description:
        solverType === ANALYTICAL_SOLVER_TYPE
          ? `Analytical Terzaghi 1D (confined columns) · ${cfg.elementType} display connectivity`
          : `FEniCSx Biot 3D · ${cfg.elementType}`,
      status: "completed" as const,
      progress: 100,
      // PASSOS de tempo, não quadros de animação. Antes gravávamos aqui a
      // contagem de quadros, e `/simulations` — que rotula este par como
      // "passos" — exibia "7 / 7 passos" para uma execução de 50. Quadro e
      // passo são grandezas diferentes; o par de quadros vive na malha.
      current_step: cfg.timeSteps,
      total_steps: cfg.timeSteps,
      geometry_type: "block",
      geometry_parameters: {
        length: cfg.length,
        width: cfg.width,
        height: cfg.height,
        // Keep the structural shape so the mesh route can regenerate the same
        // geological geometry if the localStorage mesh cache is ever missed.
        ...(cfg.reservoirId
          ? {
              reservoir_id: cfg.reservoirId,
              structure: RESERVOIR_EXAMPLES.find((r) => r.id === cfg.reservoirId)
                ?.structure,
            }
          : {}),
      },
      material_properties: resolveMaterial(cfg),
      solver_settings: {
        time_steps: cfg.timeSteps,
        total_time: cfg.totalTime,
        convergence_tolerance: cfg.tolerance,
        solver_type: solverType,
        // Persist the element type + load so the mesh API route can regenerate
        // the SAME element type if the localStorage cache is ever missed.
        element_type: cfg.elementType,
        load_magnitude: cfg.loadMagnitude,
        mesh_elements: resultsData.mesh.elements?.length,
        physics_model: solverType === ANALYTICAL_SOLVER_TYPE ? "confined_columns" : "biot_3d",
      },
      boundary_conditions: {
        displacement: [
          { type: "displacement", face: "top", value: [0, 0, 0] },
        ],
        pressure: [
          { type: "pressure", face: "bottom", value: 0 },
        ],
      },
      created_at: now,
      updated_at: now,
      completed_at: now,
      _savedAt: Date.now(), // TTL reference
    };

    // Malha a guardar (mesmo formato de GET /simulations/[id]/mesh).
    const allSteps = resultsData.mesh?.time_steps ?? [];
    const nodeCount = Math.max(1, Math.floor((resultsData.mesh?.vertices?.length ?? 0) / 3));

    /*
     * PODA DE QUADROS — só onde a malha NÃO pode ser refeita.
     *
     * Ela nasceu para o payload caber na cota do `localStorage`. Duas coisas
     * tiraram essa justificativa do caminho da execução analítica:
     *
     *   1. `mesh-store` regenera a malha sob demanda a partir da receita, então
     *      o cache deixou de ser a única cópia. Como `resolveMesh` prefere o
     *      cache, um cache podado passava a VENCER a regeneração completa: a
     *      poda deixou de proteger a cota e passou a rebaixar a tela.
     *   2. `saveMeshToCache` mede antes de escrever (teto de 2 MiB) e devolve
     *      veredito. É ele quem defende a cota agora — e em voz alta.
     *
     * Medido com o solver de verdade, varrendo todas as contagens de nós
     * alcançáveis (54 a 51.005) contra 1 a 2.000 passos: nas malhas densas a
     * poda NUNCA cortava (o orçamento do próprio solver já entrega 7 quadros,
     * abaixo do piso de 12 daqui). Ela só disparava no regime oposto — malha
     * minúscula com muitos passos, ~90 KB de payload e zero pressão de cota —
     * onde derrubava 61 quadros para 31. Cortava exatamente onde não precisava.
     *
     * Fica de pé para `fenicsx_biot`: esse resultado não é refeito no
     * navegador, o cache é a única cópia durável, e meia animação guardada é
     * melhor que nenhuma. Nesse caminho o usuário é avisado (`PersistOutcome`).
     */
    const keep: number[] = [];
    if (replayableSolver) {
      for (let i = 0; i < allSteps.length; i++) keep.push(i);
    } else {
      // Orçamento de ~220k amostras de campo (×3 campos) ≈ 2 MB de JSON.
      const MAX_VIZ_STEPS = Math.max(12, Math.min(60, Math.floor(220_000 / (3 * nodeCount))));
      const stride = Math.max(1, Math.ceil(allSteps.length / MAX_VIZ_STEPS));
      for (let i = 0; i < allSteps.length; i += stride) keep.push(i);
      if (allSteps.length > 0 && keep[keep.length - 1] !== allSteps.length - 1) {
        keep.push(allSteps.length - 1);
      }
    }
    const srcFields = (resultsData.mesh?.fields ?? {}) as Record<string, number[][]>;
    const dsFields: Record<string, number[][]> = {};
    for (const name of Object.keys(srcFields)) {
      dsFields[name] = resultsData.mesh.analytical_frames
        ? srcFields[name] : keep.map((i) => srcFields[name][i]);
    }
    const mesh = {
      vertices: resultsData.mesh?.vertices ?? [],
      cells: resultsData.mesh?.cells ?? [],
      edges: resultsData.mesh?.edges ?? [],
      time_steps: keep.map((i) => allSteps[i]),
      fields: dsFields,
      analytical_frames: resultsData.mesh.analytical_frames,
      element_type: resultsData.mesh.element_type,
      elements: resultsData.mesh.elements,
      node_indices: resultsData.mesh.node_indices,
      _savedAt: Date.now(),
      // Carimbo de esquema: separa esta entrada das que a poda de quadros
      // gravava amostradas. Sem ele, `resolveMesh` prefere refazer a malha.
      _schema: MESH_CACHE_SCHEMA,
    };

    // A RECEITA (o objeto de simulação) é o que realmente importa: 15 a 35 KB
    // que descrevem a execução inteira e a partir dos quais a malha se refaz,
    // idêntica, quando for pedida. Guardá-la em memória ANTES de tocar no
    // `localStorage` garante que, mesmo com a cota esgotada, a geometria real
    // volta a ser desenhada dentro desta sessão — nunca um cubo.
    const recipe = recipeFromSimulation(simId, simulation);
    if (recipe) rememberRecipe(recipe);

    // Escreve a receita primeiro, despejando execuções velhas se a cota apertar.
    const recipeStored = lsSetWithEviction(
      `poro3d_sim_${simId}`,
      JSON.stringify(simulation),
      simId,
    );
    if (!recipeStored) {
      console.error(
        `[Solver] localStorage is full — configuration for ${simId} was not saved`,
      );
    }

    // A malha só é gravada se COUBER. Medir antes de escrever é o que impede o
    // laço de despejo de apagar execuções anteriores tentando enfiar 10 MB num
    // espaço de 5 MB — destruição que, além de inútil, falhava do mesmo jeito.
    const serializedMesh = JSON.stringify(mesh);
    const meshOutcome = saveMeshToCache(simId, serializedMesh, (key, value) =>
      lsSetWithEviction(key, value, simId),
    );
    if (meshOutcome.kind !== "stored") {
      console.warn(
        `[Solver] Mesh for ${simId} was not saved: ${describeMeshCacheOutcome(meshOutcome)}`,
      );
    }

    // Track ID in the global sim list so getSimulations() can find it
    const ids: string[] = JSON.parse(localStorage.getItem("poro3d_sim_ids") ?? "[]");
    if (!ids.includes(simId)) {
      ids.push(simId);
      localStorage.setItem("poro3d_sim_ids", JSON.stringify(ids));
    }

    // Also save probes if available
    if (resultsData.probes) {
      lsSetWithEviction(
        `poro3d_probes_${simId}`,
        JSON.stringify({ ...resultsData.probes, _schema: MESH_CACHE_SCHEMA, _savedAt: Date.now() }),
        simId,
      );
    }

    // Espelha a malha no servidor para que a rota GET consiga servi-la mesmo se
    // a instância serverless original já tiver morrido. Sujeita ao MESMO teto:
    // empurrar 10 MB por `fetch` é tráfego que o handler recusa e que não traz
    // nada — a rota já regenera a mesma geometria a partir da configuração que
    // a página de detalhe semeia. Fire-and-forget.
    if (meshOutcome.kind === "stored") {
      fetch(`/api/v1/simulations/${simId}/mesh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: serializedMesh,
      }).catch(() => {
        // Silently ignore — localStorage is the primary fallback
      });
    }

    const replayable = !!recipe && recipe.solverType === ANALYTICAL_SOLVER_TYPE;
    const frames = {
      requestedSteps: cfg.timeSteps,
      fromSolver: allSteps.length,
      stored: keep.length,
    };
    const meshWarning = describeMeshCacheOutcome(meshOutcome);

    // A poda só sobrevive no caminho não regenerável, e quando ela corta o
    // usuário fica sabendo: cache mutilado em silêncio é o defeito, não o
    // efeito colateral.
    const prunedWarning =
      meshOutcome.kind === "stored" && frames.stored < frames.fromSolver
        ? `Animation was reduced from ${frames.fromSolver} to ${frames.stored} frames ` +
          `to fit browser storage. This result cannot be regenerated in the ` +
          `browser, so the cache is the only copy—the geometry and final instant ` +
          `are complete.`
        : null;

    const warning = !recipeStored
      ? "This run's configuration did not fit browser storage—it cannot be " +
        "reopened after reloading the page."
      : meshWarning
        ? replayable
          ? `${meshWarning} The real geometry is regenerated from configuration when opening the panel.`
          : `${meshWarning} Without cache or regeneration, the panel will rely on the API route.`
        : prunedWarning;

    console.log(`[Solver] Persisted results to localStorage for ${simId}`);
    return { recipeStored, mesh: meshOutcome, replayable, frames, warning };
  } catch (err) {
    console.warn("[Solver] Failed to persist results to localStorage:", err);
    return {
      recipeStored: false,
      mesh: { kind: "unavailable" },
      replayable: false,
      frames: noFrames,
      warning:
        "Failed to save the result in browser storage: " +
        (err instanceof Error ? err.message : String(err)),
    };
  }
}

/* ── Aparência dos botões ────────────────────────────────────────────────── */

const BUTTON_BASE =
  "flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-lg font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-glow";

const BATCH_FILL: Record<SimStatus, string> = {
  idle: "bg-accent",
  running: "bg-accent",
  completed: "bg-success",
  error: "bg-error",
};

/* ═══════════════════════════════════════════════════════════════════════════
   Controles de execução
   ═══════════════════════════════════════════════════════════════════════════ */

export function RunControls({
  config,
  status,
  simId,
  analyticalMode,
  onRun,
  onStop,
  onLog,
  onAnalyticalFallback,
  errorMsg = null,
}: {
  config: SimConfig;
  status: SimStatus;
  simId: string | null;
  analyticalMode: boolean;
  onRun: () => void;
  onStop: () => void;
  onLog: Dispatch<SetStateAction<string[]>>;
  onAnalyticalFallback: () => void;
  errorMsg?: string | null;
}) {
  const { mode: deploymentMode, backendUrl, detecting, probingMode } = useDeploymentMode();
  const [batchRuns, setBatchRuns] = useState<BatchRun[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const running = status === "running";
  const checking = detecting || !!probingMode;
  const busy = running || isBatchRunning || checking;
  const validationErrors = validateSimConfig(config, {
    enforceMeshBudget: deploymentMode !== "cloud" && !analyticalMode,
  });
  // Elemento que o serviço FEM recusa (422) é erro de configuração como
  // qualquer outro: a execução para AQUI, com o motivo e a saída, em vez de
  // atravessar a rede para voltar com "Unprocessable Entity". Quem decide é o
  // MODO (não o estado de fallback): em `cloud` o cálculo é analítico e os
  // quatro elementos valem.
  const elementMessage = unsupportedElementMessage(deploymentMode, config.elementType);
  const validationMessage = Object.values(validationErrors)[0] ?? elementMessage ?? null;
  const canStart = !busy && !validationMessage;
  /** Elementos que ESTE modo executa — o lote roda exatamente estes. */
  const batchElements = supportedElementIds(deploymentMode);

  /* ── Executa em sequência os elementos que este modo aceita ── */
  const handleRunAll = useCallback(async () => {
    if (!canStart) return;
    setBatchError(null);
    setIsBatchRunning(true);
    const elements = batchElements;
    // UM carimbo de tempo para o lote inteiro. Cada execução gerava o seu, e
    // os quatro ids ficavam com milissegundos diferentes; a barra "FEM element"
    // da página de resultado deriva as variantes trocando SÓ o sufixo, então
    // três dos quatro botões apontavam para ids inexistentes (404).
    const batchBase = `fem-${Date.now()}`;
    const initialBatch: BatchRun[] = elements.map((et) => ({
      elementType: et,
      label: ELEMENT_TYPES.find((e) => e.id === et)?.label || et,
      status: "idle" as SimStatus,
      progress: 0,
    }));
    setBatchRuns(initialBatch);

    for (let i = 0; i < elements.length; i++) {
      const et = elements[i];
      setBatchRuns((prev) => prev.map((r, idx) => (idx === i ? { ...r, status: "running" } : r)));

      const cfgToUse = { ...config, elementType: et };
      const apiConfig = buildApiConfig(cfgToUse);

      onLog((prev) => [...prev, "", `━━━ Batch ${i + 1}/${elements.length}: ${et} ━━━`]);

      const base = backendUrl;
      let backendOk = false;

      if (deploymentMode !== "cloud" && base) {
        try {
          const res = await solverClient.fetch(`${base}/api/v1/solver/run`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(apiConfig),
            signal: AbortSignal.timeout(10000),
          });
          const data = res.ok ? await res.json().catch(() => null) : null;

          if (data && data.simulation_id) {
            backendOk = true;
            const batchSimId = data.simulation_id;
            setBatchRuns((prev) =>
              prev.map((r, idx) => (idx === i ? { ...r, simId: batchSimId } : r)),
            );

            // Poll until completed
            await new Promise<void>((resolve) => {
              const deadline=Date.now()+30*60*1000;
              const poll = setInterval(async () => {
                if(Date.now()>deadline) {
                  clearInterval(poll);
                  setBatchRuns(prev=>prev.map((r,idx)=>idx===i?{...r,status:"error"}:r));
                  resolve(); return;
                }
                try {
                  const statusRes = await solverClient.fetch(
                    `${base}/api/v1/solver/status/${batchSimId}`,
                  );
                  if (!statusRes.ok) return;
                  const statusData: StatusResponse = await statusRes.json();

                  setBatchRuns((prev) =>
                    prev.map((r, idx) =>
                      idx === i ? { ...r, progress: statusData.progress ?? 0 } : r,
                    ),
                  );

                  if (statusData.status === "completed") {
                    clearInterval(poll);
                    try {
                      const resResults = await solverClient.fetch(
                        `${base}/api/v1/solver/results/${batchSimId}`,
                      );
                      if (resResults.ok) {
                        const resultsData: SolverResults = await resResults.json();
                        persistResultsToLocalStorage(batchSimId, resultsData, cfgToUse);
                        setBatchRuns((prev) =>
                          prev.map((r, idx) =>
                            idx === i
                              ? { ...r, status: "completed", progress: 100, results: resultsData }
                              : r,
                          ),
                        );
                      } else {
                        setBatchRuns((prev) =>
                          prev.map((r, idx) =>
                            idx === i ? { ...r, status: "error" } : r,
                          ),
                        );
                      }
                    } catch {
                      setBatchRuns((prev) =>
                        prev.map((r, idx) =>
                          idx === i ? { ...r, status: "error" } : r,
                        ),
                      );
                    }
                    resolve();
                  } else if (["error", "stopped", "failed"].includes(statusData.status)) {
                    clearInterval(poll);
                    setBatchRuns((prev) =>
                      prev.map((r, idx) => (idx === i ? { ...r, status: "error" } : r)),
                    );
                    resolve();
                  }
                } catch {
                  // keep polling
                }
              }, 1000);
            });
          }
        } catch {
          backendOk = false;
        }
      }

      // Backend offline → solve this element analytically in the browser.
      if (deploymentMode !== "cloud" && !backendOk) {
        setBatchRuns(prev => prev.map((r,idx)=>idx===i?{...r,status:"error"}:r));
        setBatchError("FEM request failed. Check the connection or select Analytical in the solver menu to run the 1D model.");
        onLog(prev=>[...prev,"[ERROR] FEM request failed; no analytical result was substituted."]);
      }
      if (deploymentMode === "cloud") {
        onAnalyticalFallback();
        const batchSimId = `${batchBase}-${et}`;
        setBatchRuns((prev) => prev.map((r, idx) => (idx === i ? { ...r, simId: batchSimId } : r)));
        try {
          const resultsData = await runHostedAnalytical(buildApiConfig(cfgToUse), {
            simId: batchSimId,
            onProgress: (p) =>
              setBatchRuns((prev) =>
                prev.map((r, idx) => (idx === i ? { ...r, progress: p.progress } : r)),
              ),
          });
          setBatchRuns((prev) =>
            prev.map((r, idx) =>
              idx === i
                ? { ...r, status: "completed", progress: 100, results: resultsData }
                : r,
            ),
          );
          persistResultsToLocalStorage(batchSimId, resultsData, cfgToUse);
        } catch (error) {
          setBatchError(error instanceof Error ? error.message : "Analytical calculation failed.");
          setBatchRuns((prev) => prev.map((r, idx) => (idx === i ? { ...r, status: "error" } : r)));
        }
      }
    }

    setIsBatchRunning(false);
    onLog((prev) => [
      ...prev,
      "",
      `[INFO] Batch complete — ${elements.length} element${elements.length === 1 ? "" : "s"} processed.`,
    ]);
  }, [config, canStart, deploymentMode, backendUrl, batchElements, onLog, onAnalyticalFallback]);

  return (
    <div className="flex flex-col gap-2.5">
      {(analyticalMode || deploymentMode === "cloud") && (
        <div className="flex gap-2.5 rounded-lg border border-warning bg-accent-warm-subtle p-3.5 text-[length:var(--text-sm)] leading-normal text-secondary">
          <AlertTriangle size={18} aria-hidden="true" className="mt-px shrink-0 text-warning" />
          <p>
            <strong className="text-warning">Analytical mode selected.</strong>{" "}
            The hosted analytical solver runs the <strong>Terzaghi 1D solution</strong> on the
            application server. Results are a 1D approximation; the full 3D FEM solver requires
            an optional external service configured in Settings.
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={onRun}
        disabled={!canStart}
        className={cn(
          BUTTON_BASE,
          "px-6 py-3.5 text-[length:var(--text-lg)]",
          !canStart
            ? "cursor-not-allowed border border-default bg-elevated text-tertiary"
            : "bg-accent text-[color:var(--bg-base)] hover:bg-accent-hover",
        )}
      >
        {running ? <Loader2 size={18} aria-hidden="true" className="animate-spin" /> : <Play size={18} aria-hidden="true" />}
        <span>{checking ? "Checking solver..." : running ? "Simulation running..." : validationMessage ? "Review simulation inputs" : "Run Simulation"}</span>
      </button>

      {(errorMsg || batchError || validationMessage) && (
        <div role="alert" className="rounded-lg border border-error bg-black p-3.5 text-[length:var(--text-sm)] text-error break-words">
          <strong>Simulation needs attention.</strong> {validationMessage || errorMsg || batchError}
        </div>
      )}

      {status === "completed" && simId && (
        <Link href={`/simulations/${simId}`} className={cn(BUTTON_BASE, "border border-accent px-4 py-2.5 text-accent hover:bg-accent-subtle")}>
          Open simulation results
        </Link>
      )}

      {running && simId && (
        <button
          type="button"
          onClick={onStop}
          className={cn(BUTTON_BASE, "bg-error px-4 py-2.5 text-[length:var(--text-md)] text-[color:var(--bg-base)] hover:opacity-90")}
        >
          <Square size={16} aria-hidden="true" fill="currentColor" />
          <span>Stop Simulation</span>
        </button>
      )}

      <button
        type="button"
        onClick={handleRunAll}
        disabled={!canStart}
        className={cn(
          BUTTON_BASE,
          "border px-6 py-3 text-[length:var(--text-base)]",
          isBatchRunning
            ? "cursor-not-allowed border-default bg-elevated text-tertiary"
            : "border-accent text-accent hover:bg-accent-subtle",
          running && !isBatchRunning && "cursor-not-allowed opacity-60",
        )}
      >
        <Layers size={16} aria-hidden="true" />
        <span>{isBatchRunning ? "Running batch..." : `Run All ${batchElements.length} Elements`}</span>
      </button>

      {batchRuns.length > 0 && (
        <div className="rounded-lg border border-subtle p-3.5">
          <MicroLabel className="mb-2.5 block text-secondary">Batch — {batchRuns.length} elements</MicroLabel>
          {batchRuns.map((run) => (
            <div key={run.elementType} className="flex items-center gap-2.5 py-1.5">
              <span className="w-[60px] font-mono text-[length:var(--text-sm)] font-semibold text-primary">
                {run.elementType}
              </span>
              <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-elevated">
                <span
                  className={cn("block h-full transition-[width] duration-300", BATCH_FILL[run.status])}
                  style={{ width: `${run.progress}%` }}
                />
              </span>
              <span className="flex w-6 justify-center">
                {run.status === "completed" && <CheckCircle size={14} className="text-success" />}
                {run.status === "running" && (
                  <Loader2 size={14} className="animate-spin text-accent" />
                )}
                {run.status === "error" && (
                  <span className="text-[length:var(--text-md)] text-error">!</span>
                )}
              </span>
              {run.status === "completed" && run.simId && (
                <Link href={`/simulations/${run.simId}`} className="shrink-0 text-[length:var(--text-sm)] text-accent hover:underline">
                  Open {run.elementType}
                </Link>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
