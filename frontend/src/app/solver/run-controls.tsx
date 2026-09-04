"use client";

import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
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
import { ANALYTICAL_SOLVER_TYPE, computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";
import {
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
    return { ...reservoir.material };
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
  };
}

export function buildApiConfig(cfg: SimConfig) {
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
  /** Frase em PT-BR quando algo não foi guardado; `null` quando tudo coube. */
  warning: string | null;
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
  const unavailable: PersistOutcome = {
    recipeStored: false,
    mesh: { kind: "unavailable" },
    replayable: false,
    warning: describeMeshCacheOutcome({ kind: "unavailable" }),
  };
  if (typeof window === "undefined") return unavailable;
  try {
    // Free quota from expired runs BEFORE writing — accumulated old meshes
    // were exhausting localStorage and silently dropping new runs.
    pruneExpiredRuns();

    const now = new Date().toISOString();

    // Build a Simulation-shaped object so the detail page can render it
    const simulation = {
      id: simId,
      name: `FEM Solver — ${cfg.elementType.toUpperCase()}`,
      description: `Solver run: ${resultsData.solver_type || "fenicsx_biot"} | ${cfg.elementType}`,
      status: "completed" as const,
      progress: 100,
      current_step: resultsData.mesh?.time_steps?.length ?? cfg.timeSteps,
      total_steps: resultsData.mesh?.time_steps?.length ?? cfg.timeSteps,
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
        solver_type: resultsData.solver_type || "fenicsx_biot",
        // Persist the element type + load so the mesh API route can regenerate
        // the SAME element type if the localStorage cache is ever missed.
        element_type: cfg.elementType,
        load_magnitude: cfg.loadMagnitude,
        mesh_elements: Math.round(
          (cfg.length / cfg.elementSize) *
          (cfg.width / cfg.elementSize) *
          (cfg.height / cfg.elementSize),
        ),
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

    // Build mesh payload (same shape as GET /simulations/[id]/mesh).
    // Downsample the per-node time series so the payload stays within the
    // localStorage quota. A 1000-step run otherwise overflows it, the persist
    // fails silently, and the viewer falls back to the API route — which is why
    // the geometry/element type appeared wrong. Geometry + edges are kept full.
    const allSteps = resultsData.mesh?.time_steps ?? [];
    // Frame budget adapts to mesh size: ~220k field samples total (×3 fields)
    // ≈ 2 MB JSON — real-geometry (heightmap) meshes have ~10× more nodes than
    // flat boxes, so they keep fewer animation frames instead of overflowing
    // the quota (which would silently drop the persist).
    const nodeCount = Math.max(1, Math.floor((resultsData.mesh?.vertices?.length ?? 0) / 3));
    const MAX_VIZ_STEPS = Math.max(12, Math.min(60, Math.floor(220_000 / (3 * nodeCount))));
    const stride = Math.max(1, Math.ceil(allSteps.length / MAX_VIZ_STEPS));
    const keep: number[] = [];
    for (let i = 0; i < allSteps.length; i += stride) keep.push(i);
    if (allSteps.length > 0 && keep[keep.length - 1] !== allSteps.length - 1) {
      keep.push(allSteps.length - 1);
    }
    const srcFields = (resultsData.mesh?.fields ?? {}) as Record<string, number[][]>;
    const dsFields: Record<string, number[][]> = {};
    for (const name of Object.keys(srcFields)) {
      dsFields[name] = keep.map((i) => srcFields[name][i]);
    }
    const mesh = {
      vertices: resultsData.mesh?.vertices ?? [],
      cells: resultsData.mesh?.cells ?? [],
      edges: resultsData.mesh?.edges ?? [],
      time_steps: keep.map((i) => allSteps[i]),
      fields: dsFields,
      _savedAt: Date.now(),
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
        `[Solver] localStorage cheio — a configuração de ${simId} não foi guardada`,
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
        `[Solver] Malha de ${simId} não foi guardada: ${describeMeshCacheOutcome(meshOutcome)}`,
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
        JSON.stringify({ ...resultsData.probes, _savedAt: Date.now() }),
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
    const meshWarning = describeMeshCacheOutcome(meshOutcome);
    const warning = !recipeStored
      ? "A configuração desta execução não coube no armazenamento do navegador — " +
        "ela não poderá ser reaberta depois de recarregar a página."
      : meshWarning
        ? replayable
          ? `${meshWarning} A geometria real é refeita a partir da configuração ao abrir o painel.`
          : `${meshWarning} Sem cache e sem regeneração, o painel dependerá da rota de API.`
        : null;

    console.log(`[Solver] Persisted results to localStorage for ${simId}`);
    return { recipeStored, mesh: meshOutcome, replayable, warning };
  } catch (err) {
    console.warn("[Solver] Failed to persist results to localStorage:", err);
    return {
      recipeStored: false,
      mesh: { kind: "unavailable" },
      replayable: false,
      warning:
        "Falha ao guardar o resultado no navegador: " +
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
}: {
  config: SimConfig;
  status: SimStatus;
  simId: string | null;
  analyticalMode: boolean;
  onRun: () => void;
  onStop: () => void;
  onLog: Dispatch<SetStateAction<string[]>>;
  onAnalyticalFallback: () => void;
}) {
  const { mode: deploymentMode } = useDeploymentMode();
  const [batchRuns, setBatchRuns] = useState<BatchRun[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const running = status === "running";
  const busy = running || isBatchRunning;

  /* ── Executa os 4 tipos de elemento em sequência ── */
  const handleRunAll = useCallback(async () => {
    setIsBatchRunning(true);
    const elements = ["tet4", "tet10", "hex8", "hex27"];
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

      onLog((prev) => [...prev, "", `━━━ Batch ${i + 1}/4: ${et} ━━━`]);

      const base = solverClient.getBaseUrl();
      let backendOk = false;

      if (base) {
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
              const poll = setInterval(async () => {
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
                            idx === i ? { ...r, status: "completed", progress: 100 } : r,
                          ),
                        );
                      }
                    } catch {
                      setBatchRuns((prev) =>
                        prev.map((r, idx) =>
                          idx === i ? { ...r, status: "completed", progress: 100 } : r,
                        ),
                      );
                    }
                    resolve();
                  } else if (statusData.status === "error") {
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
      if (!backendOk) {
        onAnalyticalFallback();
        const batchSimId = `fem-${Date.now()}-${et}`;
        setBatchRuns((prev) => prev.map((r, idx) => (idx === i ? { ...r, simId: batchSimId } : r)));
        try {
          const resultsData = await computeTerzaghiAnalytical(buildApiConfig(cfgToUse), {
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
        } catch {
          setBatchRuns((prev) => prev.map((r, idx) => (idx === i ? { ...r, status: "error" } : r)));
        }
      }
    }

    setIsBatchRunning(false);
    onLog((prev) => [...prev, "", "[INFO] Batch completo — todos os 4 elementos processados."]);
  }, [config, onLog, onAnalyticalFallback]);

  return (
    <div className="flex flex-col gap-2.5">
      {(analyticalMode || deploymentMode === "cloud") && (
        <div className="flex gap-2.5 rounded-lg border border-warning bg-accent-warm-subtle p-3.5 text-[length:var(--text-sm)] leading-normal text-secondary">
          <AlertTriangle size={18} aria-hidden="true" className="mt-px shrink-0 text-warning" />
          <p>
            <strong className="text-warning">API offline — serviços Docker desligados.</strong>{" "}
            As simulações serão resolvidas <strong>analiticamente</strong> (solução de Terzaghi
            1D) direto no seu navegador. Os resultados são uma aproximação 1D — para o solver FEM
            3D completo (FEniCSx), inicie os serviços Docker.
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={onRun}
        disabled={busy}
        className={cn(
          BUTTON_BASE,
          "px-6 py-3.5 text-[length:var(--text-lg)]",
          busy
            ? "cursor-not-allowed border border-default bg-elevated text-tertiary"
            : "bg-accent text-[color:var(--bg-base)] hover:bg-accent-hover",
        )}
      >
        {running ? <Loader2 size={18} aria-hidden="true" className="animate-spin" /> : <Play size={18} aria-hidden="true" />}
        {running ? "Simulação em andamento..." : "Executar Simulação"}
      </button>

      {running && simId && (
        <button
          type="button"
          onClick={onStop}
          className={cn(BUTTON_BASE, "bg-error px-4 py-2.5 text-[length:var(--text-md)] text-[color:var(--bg-base)] hover:opacity-90")}
        >
          <Square size={16} aria-hidden="true" fill="currentColor" />
          Parar Simulação
        </button>
      )}

      <button
        type="button"
        onClick={handleRunAll}
        disabled={busy}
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
        {isBatchRunning ? "Executando batch..." : "Executar Todos os 4 Elementos"}
      </button>

      {batchRuns.length > 0 && (
        <div className="rounded-lg border border-subtle p-3.5">
          <MicroLabel className="mb-2.5 block text-secondary">Batch — 4 elementos</MicroLabel>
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
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
