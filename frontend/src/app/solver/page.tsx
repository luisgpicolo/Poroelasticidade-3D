"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { ErrorBoundary } from "@/components/error-boundary";
import {
  FlaskConical,
  Play,
  Activity,
  BarChart3,
  ChevronDown,
  Info,
  AlertTriangle,
  ArrowDown,
  Lock,
  Minus,
  Box,
  CheckCircle,
  Layers,
  Loader2,
} from "lucide-react";
import { ROCK_TYPES } from "@/lib/rocks-database";
import { FLUID_TYPES } from "@/lib/fluids-database";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { useSimulationProgress } from "@/hooks/use-simulation-progress";
import { ConnectionStatus } from "@/components/connection-status";
import type { ProgressPayload } from "@/types/websocket";
import { useDeploymentMode } from "@/components/deployment-mode";
import type { SimConfig, SimStatus, StatusResponse, SolverResults, BatchRun } from "@/types/solver";
import { ELEMENT_TYPES } from "@/types/solver";
import { solverClient } from "@/lib/api-client";
import { computeTerzaghiAnalytical, type TerzaghiProgress } from "@/lib/terzaghi-solver";

/* ═══════════════════════════════════════════════════════════════════════════
   Dynamic imports (SSR disabled)
   ═══════════════════════════════════════════════════════════════════════════ */

const VtkViewer = dynamic(
  () =>
    import("@/components/viewer/vtk-viewer")
      .then((mod) => ({
        default: mod.VtkViewer,
      }))
      .catch((err) => {
        console.error("[VtkViewer] Failed to load module:", err);
        return {
          default: () => (
            <div style={{ height: 400, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--status-error)", fontSize: 13, padding: 20, textAlign: "center" as const }}>
              Falha ao carregar o visualizador 3D. Verifique se as dependencias estao instaladas.
            </div>
          ),
        };
      }),
  { ssr: false, loading: () => <div style={{ height: 400, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-tertiary)" }}>Carregando visualizador 3D...</div> }
);

const ProbeLineChart = dynamic(
  () =>
    import("@/components/probe-chart")
      .then((mod) => ({
        default: mod.default,
      }))
      .catch((err) => {
        console.error("[ProbeLineChart] Failed to load module:", err);
        return {
          default: () => (
            <div style={{ height: 300, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--status-error)", fontSize: 13, padding: 20, textAlign: "center" as const }}>
              Falha ao carregar o grafico de probe.
            </div>
          ),
        };
      }),
  { ssr: false, loading: () => <div style={{ height: 300, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-tertiary)" }}>Carregando grafico...</div> }
);

/* ═══════════════════════════════════════════════════════════════════════════
   Inline style helpers (CSS vars only -- matches design system)
   ═══════════════════════════════════════════════════════════════════════════ */

const s = {
  page: {
    minHeight: "100%",
    padding: "32px 40px",
    background: "var(--bg-base)",
    overflowY: "auto" as const,
    fontFamily: "var(--font-sans)",
  },
  card: {
    background: "var(--bg-surface)",
    border: "1px solid var(--border-subtle)",
    borderRadius: "var(--radius-lg)",
    padding: "24px",
    marginBottom: "20px",
  },
  cardTitle: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "15px",
    fontWeight: 600,
    color: "var(--text-primary)",
    margin: "0 0 20px 0",
    lineHeight: 1.4,
  },
  label: {
    display: "block",
    fontSize: "12px",
    color: "var(--text-secondary)",
    marginBottom: "6px",
    lineHeight: 1.4,
  },
  input: {
    width: "100%",
    padding: "8px 12px",
    fontSize: "13px",
    fontFamily: "var(--font-mono)",
    color: "var(--text-primary)",
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-default)",
    borderRadius: "var(--radius-md)",
    outline: "none",
    transition: "border-color 100ms ease, box-shadow 100ms ease",
    boxSizing: "border-box" as const,
  },
  select: {
    width: "100%",
    padding: "8px 12px",
    fontSize: "13px",
    fontFamily: "var(--font-sans)",
    color: "var(--text-primary)",
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-default)",
    borderRadius: "var(--radius-md)",
    outline: "none",
    appearance: "none" as const,
    cursor: "pointer",
    boxSizing: "border-box" as const,
  },
  divider: {
    border: "none",
    borderTop: "1px solid var(--border-subtle)",
    margin: "20px 0",
  },
  hint: {
    fontSize: "11px",
    color: "var(--text-tertiary)",
    marginTop: "4px",
    lineHeight: 1.4,
  },
};

/* ═══════════════════════════════════════════════════════════════════════════
   Helpers
   ═══════════════════════════════════════════════════════════════════════════ */

function estimateTime(cfg: SimConfig): string {
  const nodes =
    (cfg.length / cfg.elementSize) *
    (cfg.width / cfg.elementSize) *
    (cfg.height / cfg.elementSize);
  const factor = cfg.elementType.includes("10") || cfg.elementType.includes("27") ? 4 : 1;
  const minutes = Math.max(1, Math.round((nodes * cfg.timeSteps * factor) / 50000));
  if (minutes < 60) return `${minutes} minuto${minutes > 1 ? "s" : ""}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hora${hours > 1 ? "s" : ""}`;
}

/** Resolve the effective material/fluid for a run: a selected real-reservoir
 *  preset overrides the rock/fluid dropdowns; otherwise use rock + fluid. */
function resolveMaterial(cfg: SimConfig) {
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

function buildApiConfig(cfg: SimConfig) {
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
 * Persist solver results to localStorage so the simulation detail page can
 * read them even when Vercel serves the GET from a different serverless
 * instance (where the in-memory solverStore is empty).
 */
function persistResultsToLocalStorage(
  simId: string,
  resultsData: SolverResults,
  cfg: SimConfig,
) {
  if (typeof window === "undefined") return;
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

    // The sim object is small and is what the detail page NEEDS to render
    // (the mesh can be regenerated server-side from it) — write it first,
    // evicting old runs if the quota is still tight.
    const simSaved = lsSetWithEviction(
      `poro3d_sim_${simId}`,
      JSON.stringify(simulation),
      simId,
    );
    if (!simSaved) {
      console.error(`[Solver] localStorage full — could not persist sim ${simId}`);
    }
    const meshSaved = lsSetWithEviction(
      `poro3d_mesh_${simId}`,
      JSON.stringify(mesh),
      simId,
    );
    if (!meshSaved) {
      console.warn(
        `[Solver] localStorage full — mesh for ${simId} not cached (will regenerate from the API route)`,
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

    // Also try to POST mesh data to the server so the GET endpoint can
    // serve it even if the original solver serverless instance is gone.
    // Fire-and-forget — we don't block on this.
    fetch(`/api/v1/simulations/${simId}/mesh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mesh),
    }).catch(() => {
      // Silently ignore — localStorage is the primary fallback
    });

    console.log(`[Solver] Persisted results to localStorage for ${simId}`);
  } catch (err) {
    console.warn("[Solver] Failed to persist results to localStorage:", err);
  }
}

function formatSolverType(type: string): { label: string; color: string } {
  if (type === "analytical_terzaghi" || type?.includes("terzaghi") || type?.includes("analytical")) {
    return { label: "Solucao Analitica (Terzaghi)", color: "var(--status-warning)" };
  }
  if (type?.includes("fenicsx") || type?.includes("fem") || type?.includes("FEM")) {
    return { label: "FEM Real (FEniCSx)", color: "var(--status-success)" };
  }
  return { label: type || "Desconhecido", color: "var(--text-tertiary)" };
}

/* ═══════════════════════════════════════════════════════════════════════════
   Component
   ═══════════════════════════════════════════════════════════════════════════ */

export default function SolverPage() {
  const [config, setConfig] = useState<SimConfig>({
    length: 1.0,
    width: 1.0,
    height: 10.0,
    rockId: "berea-sandstone",
    fluidId: "pure-water",
    elementType: "tet10",
    timeSteps: 50,
    totalTime: 100.0,
    tolerance: 1e-8,
    elementSize: 0.5,
    loadMagnitude: 1e6,
  });

  const [status, setStatus] = useState<SimStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [currentStep, setCurrentStep] = useState(0);
  const [totalSteps, setTotalSteps] = useState(0);
  const [solverType, setSolverType] = useState("");
  const [simId, setSimId] = useState<string | null>(null);
  const [results, setResults] = useState<SolverResults | null>(null);
  const [viewerStepIndex, setViewerStepIndex] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Analytical fallback — when the Docker/FEniCSx API is offline we solve the
  // simulation in-browser (Terzaghi 1D) instead of throwing "Failed to fetch".
  const { mode: deploymentMode } = useDeploymentMode();
  const [analyticalMode, setAnalyticalMode] = useState(false);
  const analyticalStopRef = useRef(false);

  // Batch run state
  const [batchRuns, setBatchRuns] = useState<BatchRun[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);

  const [logLines, setLogLines] = useState<string[]>([
    "# Poroelastic Solver v1.0",
    "# Aguardando configuracao...",
  ]);
  const logRef = useRef<HTMLDivElement>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef<number>(0);
  // Keep a ref to the latest config so polling callbacks (stale closures) can access it
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logLines]);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);

  // ── WebSocket-based progress (preferred over polling) ──
  const [convergenceHistory, setConvergenceHistory] = useState<
    Array<{ step: number; residual: number }>
  >([]);

  const {
    progress: wsProgress,
    connectionState: wsConnectionState,
    isPolling: wsIsPolling,
  } = useSimulationProgress({
    simulationId: simId,
    enabled: status === "running",
    onProgress: useCallback((data: ProgressPayload) => {
      // Update local state from WebSocket data — keeps UI in sync
      setProgress(data.progress);
      setCurrentStep(data.step);
      setTotalSteps(data.total_steps);
      setElapsed(data.elapsed);

      // Track convergence for live plot
      if (data.convergence_residual !== undefined && data.convergence_residual > 0) {
        setConvergenceHistory((prev) => {
          const next = [...prev, { step: data.step, residual: data.convergence_residual! }];
          return next.slice(-200); // Keep last 200 points
        });
      }

      // Add log line
      if (data.step > 0) {
        setLogLines((prev) => {
          const stepPrefix = `[STEP ${data.step}/${data.total_steps}]`;
          const lastLine = prev[prev.length - 1] || "";
          if (lastLine.startsWith(stepPrefix)) return prev;
          return [
            ...prev,
            `${stepPrefix} t=${(data.time ?? 0).toFixed(4)}s | progress=${(data.progress ?? 0).toFixed(1)}%${
              data.convergence_residual ? ` | residual=${data.convergence_residual.toExponential(2)}` : ""
            }`,
          ];
        });
      }
    }, []),
    onComplete: useCallback((data: ProgressPayload) => {
      // Stop polling if it was active
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
      setStatus("completed");
      setProgress(100);
      setLogLines((prev) => [
        ...prev,
        `[INFO] Simulacao completa via WebSocket. Tempo total: ${(data.elapsed ?? 0).toFixed(1)}s`,
        "[INFO] Carregando resultados...",
      ]);

      if (!simId) return;

      // Try to get results: first from status endpoint (includes _results inline),
      // then fall back to separate results endpoint
      solverClient.fetch(`${solverClient.getBaseUrl()}/api/v1/solver/status/${simId}`)
        .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
        .then((statusData) => {
          const resultsData: SolverResults | null = statusData._results ?? null;
          if (resultsData) return resultsData;
          // Fallback to results endpoint
          return solverClient.fetch(`${solverClient.getBaseUrl()}/api/v1/solver/results/${simId}`)
            .then((res) => (res.ok ? res.json() : Promise.reject(res.status)));
        })
        .then((resultsData: SolverResults) => {
          setResults(resultsData);
          setSolverType(resultsData.solver_type ?? "");
          persistResultsToLocalStorage(simId, resultsData, config);
          setLogLines((prev) => [
            ...prev,
            `[INFO] Resultados carregados: ${resultsData.mesh?.time_steps?.length ?? 0} time steps`,
            `[INFO] Redirecionando para o painel de visualizacao...`,
          ]);
          setTimeout(() => {
            if (typeof window !== "undefined") {
              window.location.href = `/simulations/${simId}`;
            }
          }, 1500);
        })
        .catch((err) => {
          setLogLines((prev) => [
            ...prev,
            `[ERROR] Falha ao buscar resultados: ${err}`,
          ]);
        });
    }, [simId, config]),
    onError: useCallback((message: string) => {
      setLogLines((prev) => [...prev, `[WS ERROR] ${message}`]);
    }, []),
  });

  const update = <K extends keyof SimConfig>(key: K, value: SimConfig[K]) =>
    setConfig((prev) => ({ ...prev, [key]: value }));

  const selectedRock = ROCK_TYPES.find((r) => r.id === config.rockId);
  const selectedFluid = FLUID_TYPES.find((f) => f.id === config.fluidId);
  const selectedReservoir = config.reservoirId
    ? RESERVOIR_EXAMPLES.find((r) => r.id === config.reservoirId)
    : undefined;

  // Selecting a real-reservoir preset fills the geometry and switches material
  // to that reservoir; "" (Personalizado) returns to manual rock/fluid mode.
  const selectReservoir = (id: string) => {
    if (!id) {
      setConfig((prev) => ({ ...prev, reservoirId: undefined }));
      return;
    }
    const r = RESERVOIR_EXAMPLES.find((x) => x.id === id);
    if (!r) return;
    setConfig((prev) => ({
      ...prev,
      reservoirId: id,
      length: r.geometry.length,
      width: r.geometry.width,
      height: r.geometry.height,
      // sane element size for km-scale fields (~10 cells through the thickness)
      elementSize: Math.max(1, Math.round(r.geometry.height / 10)),
    }));
  };

  /* ── Poll status ── */
  const startPolling = useCallback((id: string) => {
    if (pollingRef.current) clearInterval(pollingRef.current);

    pollingRef.current = setInterval(async () => {
      try {
        const res = await solverClient.fetch(`${solverClient.getBaseUrl()}/api/v1/solver/status/${id}`);
        if (!res.ok) return;
        const data: StatusResponse = await res.json();

        setProgress(data.progress ?? 0);
        setCurrentStep(data.step ?? 0);
        setTotalSteps(data.total_steps ?? 0);
        if (data.elapsed) setElapsed(data.elapsed);
        if (data.solver_type && data.solver_type !== "unknown") {
          setSolverType(data.solver_type);
        }

        // Update log with step info
        if (data.step && data.step > 0) {
          const solverLabel = formatSolverType(data.solver_type || "").label;
          setLogLines((prev) => {
            const lastLine = prev[prev.length - 1] || "";
            const stepPrefix = `[STEP ${data.step}/${data.total_steps}]`;
            // Avoid duplicate step logs
            if (lastLine.startsWith(stepPrefix)) return prev;
            const newLines = [...prev];
            // First step: add solver type info
            if (data.step === 1 && !prev.some((l) => l.includes("Solver:"))) {
              newLines.push(`[INFO] Solver: ${solverLabel}`);
            }
            newLines.push(
              `${stepPrefix} t=${(data.time ?? 0).toFixed(4)}s | progresso=${(data.progress ?? 0).toFixed(1)}%`
            );
            return newLines;
          });
        }

        // Check if completed
        if (data.status === "completed") {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          setStatus("completed");
          setProgress(100);
          setLogLines((prev) => [
            ...prev,
            `[INFO] Simulacao completa. Tempo total: ${(data.elapsed ?? 0).toFixed(1)}s`,
            "[INFO] Carregando resultados...",
          ]);

          // Capture solver_type from status (always available, even if results are large)
          const confirmedSolverType = data.solver_type || solverType || "unknown";
          setSolverType(confirmedSolverType);

          // Fetch results from separate endpoint
          let resultsData: SolverResults | null = data._results ?? null;

          if (!resultsData) {
            try {
              setLogLines((prev) => [...prev, "[INFO] Baixando resultados do servidor..."]);
              const resResults = await solverClient.fetch(`${solverClient.getBaseUrl()}/api/v1/solver/results/${id}`);
              if (resResults.ok) {
                resultsData = await resResults.json();
              }
            } catch { /* fallback failed */ }
          }

          // Ensure solver_type from status is preserved in results
          if (resultsData && !resultsData.solver_type) {
            resultsData.solver_type = confirmedSolverType;
          }

          if (resultsData) {
            setResults(resultsData);
            setSolverType(resultsData.solver_type ?? confirmedSolverType);
            persistResultsToLocalStorage(id, resultsData, configRef.current);
            setLogLines((prev) => [
              ...prev,
              `[INFO] Resultados carregados: ${resultsData!.mesh?.time_steps?.length ?? 0} time steps`,
              `[INFO] Solver: ${formatSolverType(resultsData!.solver_type ?? "").label}`,
              `[INFO] Vertices: ${Math.floor((resultsData!.mesh?.vertices?.length ?? 0) / 3)} | Celulas: ${(resultsData!.mesh?.cells?.length ?? 0) > 0 ? "OK" : "N/A"}`,
              `[INFO] Redirecionando para o painel de visualizacao...`,
            ]);
            setTimeout(() => {
              if (typeof window !== "undefined") {
                window.location.href = `/simulations/${id}`;
              }
            }, 1500);
          } else {
            setLogLines((prev) => [
              ...prev,
              `[ERROR] Falha ao buscar resultados`,
            ]);
          }
        } else if (data.status === "stopped") {
          // User stopped the simulation — stay on this page, reset to idle
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          setStatus("idle");
          setProgress(0);
          setSimId(null);
          setLogLines((prev) => [
            ...prev,
            `[INFO] Simulacao PARADA pelo usuario no step ${data.step ?? '?'}/${data.total_steps ?? '?'}`,
            `[INFO] Tempo decorrido: ${(data.elapsed ?? 0).toFixed(1)}s`,
            "[INFO] Pronto para nova configuracao.",
          ]);
        } else if (data.status === "error") {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;
          setStatus("error");
          setErrorMsg(data.error || "Erro desconhecido");
          setLogLines((prev) => [
            ...prev,
            `[ERROR] ${data.error || "Erro na simulacao"}`,
          ]);
        }
      } catch {
        // Network error, keep polling
      }
    }, 1000);
  }, []);

  /* ── In-browser analytical fallback (Docker/API offline) ── */
  const runAnalyticalInBrowser = useCallback(
    async (cfgToUse: SimConfig, id: string) => {
      setAnalyticalMode(true);
      analyticalStopRef.current = false;
      setStatus("running");
      setSolverType("analytical_terzaghi");
      setLogLines((prev) => [
        ...prev,
        "",
        "[AVISO] API FEM indisponivel — os servicos Docker estao desligados.",
        "[AVISO] Resolvendo esta simulacao ANALITICAMENTE (Terzaghi 1D) no navegador.",
        `[INFO] Solver: ${formatSolverType("analytical_terzaghi").label}`,
        "[INFO] Calculando...",
      ]);

      try {
        const resultsData = await computeTerzaghiAnalytical(buildApiConfig(cfgToUse), {
          simId: id,
          shouldStop: () => analyticalStopRef.current,
          onProgress: (p: TerzaghiProgress) => {
            setProgress(p.progress);
            setCurrentStep(p.step);
            setTotalSteps(p.total_steps);
            setElapsed(p.elapsed);
          },
        });

        // User aborted mid-run via the Stop button.
        if (analyticalStopRef.current) {
          setStatus("idle");
          setProgress(0);
          setSimId(null);
          setLogLines((prev) => [
            ...prev,
            "[INFO] Simulacao analitica abortada pelo usuario.",
            "[INFO] Pronto para nova configuracao.",
          ]);
          return;
        }

        setStatus("completed");
        setProgress(100);
        setSolverType(resultsData.solver_type);
        setResults(resultsData);
        persistResultsToLocalStorage(id, resultsData, cfgToUse);
        setLogLines((prev) => [
          ...prev,
          `[INFO] Simulacao analitica completa. Tempo: ${resultsData.elapsed_seconds.toFixed(2)}s`,
          `[INFO] Resultados: ${resultsData.mesh.time_steps.length} time steps | ${Math.floor(
            resultsData.mesh.vertices.length / 3,
          )} vertices`,
          "[INFO] Redirecionando para o painel de visualizacao...",
        ]);
        setTimeout(() => {
          if (typeof window !== "undefined") {
            window.location.href = `/simulations/${id}`;
          }
        }, 1500);
      } catch (err) {
        setStatus("error");
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setLogLines((prev) => [...prev, `[ERROR] Falha no solver analitico: ${err}`]);
      }
    },
    [],
  );

  /* ── Run single simulation ── */
  const handleRun = useCallback(
    async (overrideElementType?: string) => {
      const cfgToUse = overrideElementType
        ? { ...config, elementType: overrideElementType }
        : config;

      setStatus("running");
      setProgress(0);
      setElapsed(0);
      setCurrentStep(0);
      setTotalSteps(cfgToUse.timeSteps);
      setResults(null);
      setErrorMsg(null);
      setSolverType("");
      setViewerStepIndex(0);
      startTimeRef.current = Date.now();

      const apiConfig = buildApiConfig(cfgToUse);

      setLogLines([
        "# Poroelastic Solver v1.0",
        `[INFO] Mesh: ${cfgToUse.elementType} | element_size=${cfgToUse.elementSize}`,
        `[INFO] Rock: ${selectedRock?.name ?? cfgToUse.rockId}`,
        `[INFO] Fluid: ${selectedFluid?.name ?? cfgToUse.fluidId}`,
        `[INFO] Time steps: ${cfgToUse.timeSteps} | dt=${(cfgToUse.totalTime / cfgToUse.timeSteps).toFixed(4)}`,
        "[INFO] Enviando para o solver...",
      ]);

      const base = solverClient.getBaseUrl();

      // No backend configured at all → solve in-browser immediately.
      if (!base) {
        const id = `fem-${Date.now()}`;
        setSimId(id);
        await runAnalyticalInBrowser(cfgToUse, id);
        return id;
      }

      try {
        const res = await solverClient.fetch(`${base}/api/v1/solver/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(apiConfig),
          signal: AbortSignal.timeout(10000),
        });

        // Only a well-formed response from OUR API counts as "backend online".
        // A dead ngrok tunnel returns an HTML 404; a gateway returns 502/503 —
        // none carry a simulation_id, so we fall back to the analytical solver.
        const data = res.ok ? await res.json().catch(() => null) : null;

        if (!data || !data.simulation_id) {
          const id = `fem-${Date.now()}`;
          setSimId(id);
          setLogLines((prev) => [
            ...prev,
            `[AVISO] A API FEM nao respondeu corretamente (HTTP ${res.status}).`,
          ]);
          await runAnalyticalInBrowser(cfgToUse, id);
          return id;
        }

        setAnalyticalMode(false); // real FEniCSx backend is online
        const id = data.simulation_id;
        setSimId(id);
        setLogLines((prev) => [
          ...prev,
          `[INFO] Simulacao iniciada: ${id}`,
          "[INFO] Polling status a cada 1s...",
        ]);

        startPolling(id);
        return id;
      } catch (err) {
        // Network error / timeout → the Docker API is unreachable. Solve the
        // simulation analytically in the browser instead of failing.
        const id = `fem-${Date.now()}`;
        setSimId(id);
        setLogLines((prev) => [
          ...prev,
          `[AVISO] Nao foi possivel conectar a API: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ]);
        await runAnalyticalInBrowser(cfgToUse, id);
        return id;
      }
    },
    [config, selectedRock, selectedFluid, startPolling, runAnalyticalInBrowser]
  );

  /* ── Run all 4 element types sequentially ── */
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
      setBatchRuns((prev) =>
        prev.map((r, idx) =>
          idx === i ? { ...r, status: "running" } : r
        )
      );

      // Build config for this element type
      const cfgToUse = { ...config, elementType: et };
      const apiConfig = buildApiConfig(cfgToUse);

      setLogLines((prev) => [
        ...prev,
        "",
        `━━━ Batch ${i + 1}/4: ${et} ━━━`,
      ]);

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
              prev.map((r, idx) => (idx === i ? { ...r, simId: batchSimId } : r))
            );

            // Poll until completed
            await new Promise<void>((resolve) => {
              const poll = setInterval(async () => {
                try {
                  const statusRes = await solverClient.fetch(`${base}/api/v1/solver/status/${batchSimId}`);
                  if (!statusRes.ok) return;
                  const statusData: StatusResponse = await statusRes.json();

                  setBatchRuns((prev) =>
                    prev.map((r, idx) =>
                      idx === i ? { ...r, progress: statusData.progress ?? 0 } : r
                    )
                  );

                  if (statusData.status === "completed") {
                    clearInterval(poll);
                    try {
                      const resResults = await solverClient.fetch(`${base}/api/v1/solver/results/${batchSimId}`);
                      if (resResults.ok) {
                        const resultsData: SolverResults = await resResults.json();
                        setBatchRuns((prev) =>
                          prev.map((r, idx) =>
                            idx === i
                              ? { ...r, status: "completed", progress: 100, results: resultsData }
                              : r
                          )
                        );
                      } else {
                        setBatchRuns((prev) =>
                          prev.map((r, idx) =>
                            idx === i ? { ...r, status: "completed", progress: 100 } : r
                          )
                        );
                      }
                    } catch {
                      setBatchRuns((prev) =>
                        prev.map((r, idx) =>
                          idx === i ? { ...r, status: "completed", progress: 100 } : r
                        )
                      );
                    }
                    resolve();
                  } else if (statusData.status === "error") {
                    clearInterval(poll);
                    setBatchRuns((prev) =>
                      prev.map((r, idx) =>
                        idx === i ? { ...r, status: "error" } : r
                      )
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
        setAnalyticalMode(true);
        const batchSimId = `fem-${Date.now()}-${et}`;
        setBatchRuns((prev) =>
          prev.map((r, idx) => (idx === i ? { ...r, simId: batchSimId } : r))
        );
        try {
          const resultsData = await computeTerzaghiAnalytical(buildApiConfig(cfgToUse), {
            simId: batchSimId,
            onProgress: (p) =>
              setBatchRuns((prev) =>
                prev.map((r, idx) => (idx === i ? { ...r, progress: p.progress } : r))
              ),
          });
          setBatchRuns((prev) =>
            prev.map((r, idx) =>
              idx === i
                ? { ...r, status: "completed", progress: 100, results: resultsData }
                : r
            )
          );
        } catch {
          setBatchRuns((prev) =>
            prev.map((r, idx) => (idx === i ? { ...r, status: "error" } : r))
          );
        }
      }
    }

    setIsBatchRunning(false);
    setLogLines((prev) => [...prev, "", "[INFO] Batch completo — todos os 4 elementos processados."]);
  }, [config]);

  /* ═════════════════════════════════════════════════════════════════════════
     Render
     ═════════════════════════════════════════════════════════════════════════ */

  const solverBadge = formatSolverType(solverType);

  return (
    <ErrorBoundary name="Solver">
    <div style={s.page}>
      <div style={{ maxWidth: "1400px", margin: "0 auto" }}>
        {/* ── Header ── */}
        <div
          style={{
            marginBottom: "32px",
            animation: "slide-up 400ms ease both",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "6px" }}>
            <FlaskConical size={24} style={{ color: "var(--accent-primary)" }} />
            <h1
              style={{
                fontSize: "22px",
                fontWeight: 700,
                color: "var(--text-primary)",
                margin: 0,
                letterSpacing: "-0.01em",
              }}
            >
              FEniCSx Solver — Simulacao Real
            </h1>
          </div>
          <p
            style={{
              fontSize: "13px",
              color: "var(--text-tertiary)",
              margin: 0,
              maxWidth: "700px",
              lineHeight: 1.6,
            }}
          >
            Solver de elementos finitos real usando DOLFINx/FEniCSx. Fallback analitico
            (Terzaghi) quando FEniCSx nao esta disponivel. Resultados em tempo real.
          </p>
        </div>

        {/* ── Two-column layout ── */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "24px",
            alignItems: "start",
          }}
        >
          {/* ══════════════════════════════════════════════════════════════════
             LEFT COLUMN — Configuration
             ══════════════════════════════════════════════════════════════════ */}
          <div>
            {/* ── Simulation Configuration Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <Box size={16} style={{ color: "var(--text-tertiary)" }} />
                Configuracao da Simulacao
              </h2>

              {/* Real reservoir preset */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Reservatorio (exemplo real)
              </p>
              <div style={{ position: "relative" }}>
                <select
                  value={config.reservoirId ?? ""}
                  onChange={(e) => selectReservoir(e.target.value)}
                  style={s.select}
                >
                  <option value="">Personalizado (definir manualmente)</option>
                  {RESERVOIR_EXAMPLES.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.country})
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={14}
                  style={{
                    position: "absolute",
                    right: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-tertiary)",
                    pointerEvents: "none",
                  }}
                />
              </div>
              {selectedReservoir && (
                <div
                  style={{
                    marginTop: "8px",
                    padding: "10px 12px",
                    borderRadius: "8px",
                    background: "var(--bg-elevated, #1a1a24)",
                    border: "1px solid var(--border-subtle, #1e1e2e)",
                    fontSize: "11.5px",
                    lineHeight: 1.5,
                    color: "var(--text-secondary)",
                  }}
                >
                  <div>{selectedReservoir.description}</div>
                  <div style={{ marginTop: 6, color: "var(--text-tertiary)" }}>
                    {selectedReservoir.reservoirType} ·{" "}
                    {selectedReservoir.depth_m.toLocaleString()} m ·{" "}
                    {selectedReservoir.fluidType}
                  </div>
                  {selectedReservoir.sources[0] && (
                    <a
                      href={selectedReservoir.sources[0].url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: "inline-block",
                        marginTop: 6,
                        color: "var(--accent-primary, #5b5bd6)",
                      }}
                    >
                      Fonte: {selectedReservoir.sources[0].title}
                    </a>
                  )}
                </div>
              )}

              <hr style={s.divider} />

              {/* Geometry */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Geometria
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px" }}>
                {(["length", "width", "height"] as const).map((dim) => (
                  <div key={dim}>
                    <label style={s.label}>
                      {dim === "length" ? "Comprimento (m)" : dim === "width" ? "Largura (m)" : "Altura (m)"}
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={config[dim]}
                      onChange={(e) => update(dim, parseFloat(e.target.value) || 0)}
                      style={s.input}
                      onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                      onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                    />
                  </div>
                ))}
              </div>

              <hr style={s.divider} />

              {/* Material preset */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Material (Rocha)
              </p>
              <div style={{ position: "relative" }}>
                <select
                  value={config.rockId}
                  onChange={(e) => update("rockId", e.target.value)}
                  disabled={!!selectedReservoir}
                  style={{ ...s.select, opacity: selectedReservoir ? 0.5 : 1 }}
                >
                  {ROCK_TYPES.map((rock) => (
                    <option key={rock.id} value={rock.id}>
                      {rock.name} — {rock.category}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={14}
                  style={{
                    position: "absolute",
                    right: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-tertiary)",
                    pointerEvents: "none",
                  }}
                />
              </div>
              {selectedReservoir ? (
                <div style={{ ...s.hint, marginTop: "8px" }}>
                  Definido pelo reservatorio: E ={" "}
                  {(selectedReservoir.material.young_modulus / 1e9).toFixed(1)} GPa | v ={" "}
                  {selectedReservoir.material.poisson_ratio} | k ={" "}
                  {selectedReservoir.material.permeability.toExponential(1)} m2 | alpha ={" "}
                  {selectedReservoir.material.biot_coefficient} | phi ={" "}
                  {selectedReservoir.material.porosity}
                </div>
              ) : selectedRock ? (
                <div style={{ ...s.hint, marginTop: "8px" }}>
                  E = {(selectedRock.properties.youngs_modulus.value / 1e9).toFixed(1)} GPa | v ={" "}
                  {selectedRock.properties.poissons_ratio.value} | k ={" "}
                  {selectedRock.properties.permeability.value.toExponential(1)} m2 | alpha ={" "}
                  {selectedRock.properties.biot_coefficient.value}
                </div>
              ) : null}

              <div style={{ height: "16px" }} />

              {/* Fluid preset */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Fluido
              </p>
              <div style={{ position: "relative" }}>
                <select
                  value={config.fluidId}
                  onChange={(e) => update("fluidId", e.target.value)}
                  disabled={!!selectedReservoir}
                  style={{ ...s.select, opacity: selectedReservoir ? 0.5 : 1 }}
                >
                  {FLUID_TYPES.map((fluid) => (
                    <option key={fluid.id} value={fluid.id}>
                      {fluid.name} — {fluid.category}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={14}
                  style={{
                    position: "absolute",
                    right: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-tertiary)",
                    pointerEvents: "none",
                  }}
                />
              </div>
              {selectedReservoir ? (
                <div style={{ ...s.hint, marginTop: "8px" }}>
                  Fluido: {selectedReservoir.fluidType} | mu ={" "}
                  {selectedReservoir.material.fluid_viscosity.toExponential(1)} Pa.s
                </div>
              ) : selectedFluid ? (
                <div style={{ ...s.hint, marginTop: "8px" }}>
                  mu = {selectedFluid.properties.viscosity.value.toExponential(1)} Pa.s | rho ={" "}
                  {selectedFluid.properties.density.value} kg/m3 | K_f ={" "}
                  {(selectedFluid.properties.bulk_modulus.value / 1e9).toFixed(1)} GPa
                </div>
              ) : null}

              <hr style={s.divider} />

              {/* Element type */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Tipo de Elemento
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                {ELEMENT_TYPES.map((el) => {
                  const active = config.elementType === el.id;
                  return (
                    <label
                      key={el.id}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "var(--radius-md)",
                        border: `1px solid ${active ? "var(--accent-primary)" : "var(--border-default)"}`,
                        background: active ? "var(--accent-subtle)" : "var(--bg-elevated)",
                        cursor: "pointer",
                        transition: "border-color 100ms ease, background 100ms ease",
                      }}
                    >
                      <input
                        type="radio"
                        name="elementType"
                        value={el.id}
                        checked={active}
                        onChange={(e) => update("elementType", e.target.value)}
                        style={{ accentColor: "var(--accent-primary)", marginTop: "2px" }}
                      />
                      <div>
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: 600,
                            color: "var(--text-primary)",
                            fontFamily: "var(--font-mono)",
                          }}
                        >
                          {el.label}
                        </div>
                        <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                          {el.description}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>

              <hr style={s.divider} />

              {/* Solver settings */}
              <p
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-secondary)",
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  margin: "0 0 12px 0",
                }}
              >
                Parametros do Solver
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px" }}>
                <div>
                  <label style={s.label}>Time steps</label>
                  <input
                    type="number"
                    min="1"
                    value={config.timeSteps}
                    onChange={(e) => update("timeSteps", parseInt(e.target.value) || 1)}
                    style={s.input}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  />
                </div>
                <div>
                  <label style={s.label}>Tempo total (s)</label>
                  <input
                    type="number"
                    step="1"
                    min="0.1"
                    value={config.totalTime}
                    onChange={(e) => update("totalTime", parseFloat(e.target.value) || 1)}
                    style={s.input}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  />
                </div>
                <div>
                  <label style={s.label}>Tolerancia</label>
                  <input
                    type="number"
                    step="1e-9"
                    value={config.tolerance}
                    onChange={(e) => update("tolerance", parseFloat(e.target.value) || 1e-8)}
                    style={s.input}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                  />
                </div>
              </div>

              <div style={{ marginTop: "12px" }}>
                <label style={s.label}>Tamanho do elemento (m)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.01"
                  value={config.elementSize}
                  onChange={(e) => update("elementSize", parseFloat(e.target.value) || 0.1)}
                  style={{ ...s.input, maxWidth: "200px" }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
                />
                <p style={s.hint}>
                  Valores menores geram malhas mais finas e tempos de calculo maiores.
                  Recomendado: 0.25 - 1.0 m para geometrias de 1-10 m.
                </p>
              </div>
            </div>

            {/* ── Boundary Conditions Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <Lock size={16} style={{ color: "var(--text-tertiary)" }} />
                Condicoes de Contorno
              </h2>

              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {/* Bottom BC */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "10px 14px",
                    background: "var(--bg-elevated)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <ArrowDown size={16} style={{ color: "var(--status-warning)", flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: "13px", color: "var(--text-primary)", fontWeight: 500 }}>
                      Base (z = 0)
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                      <span style={{ fontFamily: "var(--font-mono)" }}>
                        sigma_zz = -P0
                      </span>{" "}
                      (compressao) + drenada (p = 0)
                    </div>
                  </div>
                </div>

                {/* Top BC */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "10px 14px",
                    background: "var(--bg-elevated)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <Lock size={16} style={{ color: "var(--status-error)", flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: "13px", color: "var(--text-primary)", fontWeight: 500 }}>
                      Topo (z = H)
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                      Fixa (engastada) — deslocamento nulo em todas as direcoes
                    </div>
                  </div>
                </div>

                {/* Lateral BC */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    padding: "10px 14px",
                    background: "var(--bg-elevated)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <Minus size={16} style={{ color: "var(--accent-primary)", flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: "13px", color: "var(--text-primary)", fontWeight: 500 }}>
                      Laterais
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginTop: "2px" }}>
                      Roller (confinamento lateral) + impermeavel (fluxo nulo)
                    </div>
                  </div>
                </div>
              </div>

              <hr style={s.divider} />

              {/* Load magnitude */}
              <label style={s.label}>
                P0 — Magnitude do carregamento (Pa)
              </label>
              <input
                type="number"
                step="1e5"
                min="0"
                value={config.loadMagnitude}
                onChange={(e) => update("loadMagnitude", parseFloat(e.target.value) || 0)}
                style={{ ...s.input, maxWidth: "260px" }}
                onFocus={(e) => (e.currentTarget.style.borderColor = "var(--border-focus)")}
                onBlur={(e) => (e.currentTarget.style.borderColor = "var(--border-default)")}
              />
              <p style={s.hint}>
                {(config.loadMagnitude / 1e6).toFixed(2)} MPa
              </p>
            </div>

            {/* ── Analytical-mode notice (Docker/API offline) ── */}
            {(analyticalMode || deploymentMode === "cloud") && (
              <div
                style={{
                  display: "flex",
                  gap: "10px",
                  padding: "12px 14px",
                  marginBottom: "12px",
                  borderRadius: "var(--radius-lg)",
                  background: "rgba(245,158,11,0.10)",
                  border: "1px solid var(--status-warning)",
                  color: "var(--text-secondary)",
                  fontSize: "12.5px",
                  lineHeight: 1.5,
                }}
              >
                <AlertTriangle
                  size={18}
                  style={{ color: "var(--status-warning)", flexShrink: 0, marginTop: "1px" }}
                />
                <div>
                  <strong style={{ color: "var(--status-warning)" }}>
                    API offline — servicos Docker desligados.
                  </strong>{" "}
                  As simulacoes serao resolvidas{" "}
                  <strong>analiticamente</strong> (solucao de Terzaghi 1D) direto no
                  seu navegador. Os resultados sao uma aproximacao 1D — para o solver
                  FEM 3D completo (FEniCSx), inicie os servicos Docker.
                </div>
              </div>
            )}

            {/* ── Run Button ── */}
            <button
              onClick={() => handleRun()}
              disabled={status === "running" || isBatchRunning}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px",
                padding: "14px 24px",
                fontSize: "15px",
                fontWeight: 600,
                color: status === "running" || isBatchRunning ? "var(--text-tertiary)" : "var(--bg-base)",
                background: status === "running" || isBatchRunning ? "var(--bg-elevated)" : "var(--accent-primary)",
                border: status === "running" || isBatchRunning ? "1px solid var(--border-default)" : "none",
                borderRadius: "var(--radius-lg)",
                cursor: status === "running" || isBatchRunning ? "not-allowed" : "pointer",
                transition: "background 150ms ease",
              }}
              onMouseEnter={(e) => {
                if (status !== "running" && !isBatchRunning) e.currentTarget.style.background = "var(--accent-hover)";
              }}
              onMouseLeave={(e) => {
                if (status !== "running" && !isBatchRunning) e.currentTarget.style.background = "var(--accent-primary)";
              }}
            >
              {status === "running" ? (
                <Loader2 size={18} style={{ animation: "spin 1s linear infinite" }} />
              ) : (
                <Play size={18} />
              )}
              {status === "running" ? "Simulacao em andamento..." : "Executar Simulacao"}
            </button>

            {/* ── Stop Button ── */}
            {status === "running" && simId && (
              <button
                onClick={async () => {
                  // Analytical (in-browser) run → just flip the cancel flag.
                  if (analyticalMode) {
                    analyticalStopRef.current = true;
                    setLogLines((prev) => [...prev, "[INFO] Parando solver analitico..."]);
                    return;
                  }
                  try {
                    await solverClient.fetch(`${solverClient.getBaseUrl()}/api/v1/solver/stop`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ simulation_id: simId }),
                    });
                    // Stop polling immediately
                    if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null; }
                    setLogLines((prev) => [...prev, "[INFO] Sinal de parada enviado ao solver...", "[INFO] Aguardando finalizacao..."]);
                    // Reset after a short delay to let the solver write the stop status
                    setTimeout(() => {
                      setStatus("idle");
                      setProgress(0);
                      setSimId(null);
                      setResults(null);
                      setLogLines((prev) => [...prev, "[INFO] Simulacao abortada. Pronto para nova configuracao."]);
                    }, 2000);
                  } catch {
                    setLogLines((prev) => [...prev, "[ERROR] Falha ao enviar sinal de parada"]);
                  }
                }}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  padding: "10px 16px",
                  fontSize: 14,
                  fontWeight: 600,
                  color: "#fff",
                  background: "var(--status-error, #e5484d)",
                  border: "none",
                  borderRadius: "var(--radius-md, 6px)",
                  cursor: "pointer",
                  transition: "background 150ms ease",
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "#d13438"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "var(--status-error, #e5484d)"; }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                Parar Simulação
              </button>
            )}

            {/* ── Run All 4 Elements Button ── */}
            <button
              onClick={handleRunAll}
              disabled={status === "running" || isBatchRunning}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px",
                padding: "12px 24px",
                fontSize: "13px",
                fontWeight: 600,
                marginTop: "10px",
                color: isBatchRunning ? "var(--text-tertiary)" : "var(--accent-primary)",
                background: isBatchRunning ? "var(--bg-elevated)" : "transparent",
                border: `1px solid ${isBatchRunning ? "var(--border-default)" : "var(--accent-primary)"}`,
                borderRadius: "var(--radius-lg)",
                cursor: isBatchRunning || status === "running" ? "not-allowed" : "pointer",
                transition: "background 150ms ease, color 150ms ease",
              }}
              onMouseEnter={(e) => {
                if (!isBatchRunning && status !== "running") {
                  e.currentTarget.style.background = "var(--accent-subtle)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isBatchRunning && status !== "running") {
                  e.currentTarget.style.background = "transparent";
                }
              }}
            >
              <Layers size={16} />
              {isBatchRunning
                ? "Executando batch..."
                : "Executar Todos os 4 Elementos"}
            </button>

            {/* ── Batch Progress ── */}
            {batchRuns.length > 0 && (
              <div
                style={{
                  marginTop: "12px",
                  padding: "14px",
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "var(--radius-lg)",
                }}
              >
                <div
                  style={{
                    fontSize: "12px",
                    fontWeight: 600,
                    color: "var(--text-secondary)",
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                    marginBottom: "10px",
                  }}
                >
                  Batch — 4 Elementos
                </div>
                {batchRuns.map((run) => (
                  <div
                    key={run.elementType}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      padding: "6px 0",
                    }}
                  >
                    <div
                      style={{
                        width: "60px",
                        fontSize: "12px",
                        fontFamily: "var(--font-mono)",
                        fontWeight: 600,
                        color: "var(--text-primary)",
                      }}
                    >
                      {run.elementType}
                    </div>
                    <div
                      style={{
                        flex: 1,
                        height: "4px",
                        background: "var(--bg-elevated)",
                        borderRadius: "2px",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: `${run.progress}%`,
                          height: "100%",
                          background:
                            run.status === "completed"
                              ? "var(--status-success)"
                              : run.status === "error"
                                ? "var(--status-error)"
                                : "var(--accent-primary)",
                          transition: "width 300ms ease",
                        }}
                      />
                    </div>
                    <div style={{ width: "24px", textAlign: "center" }}>
                      {run.status === "completed" && (
                        <CheckCircle size={14} style={{ color: "var(--status-success)" }} />
                      )}
                      {run.status === "running" && (
                        <Loader2
                          size={14}
                          style={{
                            color: "var(--accent-primary)",
                            animation: "spin 1s linear infinite",
                          }}
                        />
                      )}
                      {run.status === "error" && (
                        <span style={{ color: "var(--status-error)", fontSize: "14px" }}>!</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                marginTop: "10px",
                padding: "10px 14px",
                background: "rgba(245, 166, 35, 0.08)",
                border: "1px solid rgba(245, 166, 35, 0.2)",
                borderRadius: "var(--radius-md)",
              }}
            >
              <Info size={14} style={{ color: "var(--status-warning)", flexShrink: 0 }} />
              <span style={{ fontSize: "12px", color: "var(--status-warning)", lineHeight: 1.5 }}>
                Usa FEniCSx (se disponivel) ou fallback analitico Terzaghi. Tempo estimado: {estimateTime(config)}
              </span>
            </div>
          </div>

          {/* ══════════════════════════════════════════════════════════════════
             RIGHT COLUMN — Status + Results
             ══════════════════════════════════════════════════════════════════ */}
          <div>
            {/* ── Status Card ── */}
            <div style={s.card}>
              <h2 style={s.cardTitle}>
                <Activity size={16} style={{ color: "var(--text-tertiary)" }} />
                Status da Simulacao
                {solverType && (
                  <span
                    style={{
                      marginLeft: "auto",
                      fontSize: "11px",
                      fontWeight: 600,
                      padding: "3px 10px",
                      borderRadius: "var(--radius-md)",
                      background: `${solverBadge.color}18`,
                      color: solverBadge.color,
                      border: `1px solid ${solverBadge.color}40`,
                    }}
                  >
                    {solverBadge.label}
                  </span>
                )}
              </h2>

              {status === "idle" && (
                <div
                  style={{
                    padding: "32px 20px",
                    textAlign: "center",
                    color: "var(--text-tertiary)",
                    fontSize: "13px",
                  }}
                >
                  Aguardando configuracao...
                </div>
              )}

              {(status === "running" || status === "completed") && (
                <>
                  {/* Connection status */}
                  {status === "running" && (
                    <div style={{ marginBottom: "10px", display: "flex", alignItems: "center", gap: 12 }}>
                      <ConnectionStatus
                        state={wsConnectionState}
                        label={
                          wsConnectionState === "connected"
                            ? wsIsPolling
                              ? "Polling (fallback)"
                              : "WebSocket"
                            : undefined
                        }
                        size={7}
                      />
                    </div>
                  )}

                  {/* Progress bar */}
                  <div style={{ marginBottom: "16px" }}>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        marginBottom: "6px",
                        fontSize: "12px",
                        color: "var(--text-secondary)",
                      }}
                    >
                      <span>Progresso</span>
                      <span style={{ fontFamily: "var(--font-mono)" }}>{progress.toFixed(1)}%</span>
                    </div>
                    <div
                      style={{
                        width: "100%",
                        height: "6px",
                        background: "var(--bg-elevated)",
                        borderRadius: "3px",
                        overflow: "hidden",
                      }}
                    >
                      <div
                        style={{
                          width: `${progress}%`,
                          height: "100%",
                          background:
                            status === "completed"
                              ? "var(--status-success)"
                              : "var(--accent-primary)",
                          borderRadius: "3px",
                          transition: "width 300ms ease",
                        }}
                      />
                    </div>
                  </div>

                  {/* Metrics row */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr 1fr",
                      gap: "12px",
                      marginBottom: "16px",
                    }}
                  >
                    <div
                      style={{
                        padding: "10px",
                        background: "var(--bg-elevated)",
                        borderRadius: "var(--radius-md)",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginBottom: "4px" }}>
                        Step
                      </div>
                      <div
                        style={{
                          fontSize: "16px",
                          fontWeight: 600,
                          fontFamily: "var(--font-mono)",
                          color: "var(--text-primary)",
                        }}
                      >
                        {currentStep}/{totalSteps}
                      </div>
                    </div>
                    <div
                      style={{
                        padding: "10px",
                        background: "var(--bg-elevated)",
                        borderRadius: "var(--radius-md)",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginBottom: "4px" }}>
                        Tempo decorrido
                      </div>
                      <div
                        style={{
                          fontSize: "16px",
                          fontWeight: 600,
                          fontFamily: "var(--font-mono)",
                          color: "var(--text-primary)",
                        }}
                      >
                        {elapsed.toFixed(1)}s
                      </div>
                    </div>
                    <div
                      style={{
                        padding: "10px",
                        background: "var(--bg-elevated)",
                        borderRadius: "var(--radius-md)",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: "11px", color: "var(--text-tertiary)", marginBottom: "4px" }}>
                        Solver
                      </div>
                      <div
                        style={{
                          fontSize: "12px",
                          fontWeight: 600,
                          fontFamily: "var(--font-mono)",
                          color:
                            status === "completed"
                              ? "var(--status-success)"
                              : "var(--text-primary)",
                        }}
                      >
                        {solverType
                          ? solverType.includes("terzaghi")
                            ? "Analitico"
                            : "FEniCSx"
                          : "--"}
                      </div>
                    </div>
                  </div>

                  {/* Live convergence chart */}
                  {convergenceHistory.length > 1 && (
                    <div style={{ marginBottom: "16px" }}>
                      <div
                        style={{
                          fontSize: "12px",
                          color: "var(--text-secondary)",
                          marginBottom: "8px",
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <Activity size={13} style={{ color: "var(--accent-primary)" }} />
                        Live Convergence
                      </div>
                      <div style={{ height: 120, width: "100%" }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart
                            data={convergenceHistory}
                            margin={{ top: 4, right: 12, bottom: 4, left: 8 }}
                          >
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke="var(--border-subtle)"
                            />
                            <XAxis
                              dataKey="step"
                              tick={{
                                fill: "var(--text-tertiary)",
                                fontSize: 10,
                                fontFamily: "var(--font-mono)",
                              }}
                              axisLine={{ stroke: "var(--border-subtle)" }}
                              tickLine={{ stroke: "var(--border-subtle)" }}
                            />
                            <YAxis
                              scale="log"
                              domain={["auto", "auto"]}
                              tick={{
                                fill: "var(--text-tertiary)",
                                fontSize: 10,
                                fontFamily: "var(--font-mono)",
                              }}
                              axisLine={{ stroke: "var(--border-subtle)" }}
                              tickLine={{ stroke: "var(--border-subtle)" }}
                              tickFormatter={(v: number) => (v != null && isFinite(v) && v > 0) ? v.toExponential(0) : "0"}
                            />
                            <Tooltip
                              contentStyle={{
                                background: "var(--bg-elevated)",
                                border: "1px solid var(--border-subtle)",
                                borderRadius: 6,
                                fontSize: 11,
                                fontFamily: "var(--font-mono)",
                                color: "var(--text-primary)",
                              }}
                              formatter={(value: number) => [
                                (value != null && isFinite(value)) ? value.toExponential(2) : "N/A",
                                "Residual",
                              ]}
                              labelFormatter={(label: number) => `Step ${label}`}
                            />
                            <Line
                              type="monotone"
                              dataKey="residual"
                              stroke="var(--accent-primary)"
                              strokeWidth={1.5}
                              dot={false}
                              isAnimationActive={false}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  {/* Log output */}
                  <div
                    ref={logRef}
                    style={{
                      maxHeight: "240px",
                      overflowY: "auto",
                      background: "var(--bg-viewport)",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: "var(--radius-md)",
                      padding: "12px",
                      fontFamily: "var(--font-mono)",
                      fontSize: "11px",
                      lineHeight: 1.7,
                      color: "var(--text-secondary)",
                    }}
                  >
                    {logLines.map((line, i) => (
                      <div
                        key={i}
                        style={{
                          color: line.startsWith("#")
                            ? "var(--text-tertiary)"
                            : line.includes("completa") || line.includes("Completed")
                              ? "var(--status-success)"
                              : line.includes("ERROR") || line.includes("[ERROR]")
                                ? "var(--status-error)"
                                : line.startsWith("[STEP")
                                  ? "var(--accent-primary)"
                                  : line.startsWith("━")
                                    ? "var(--status-warning)"
                                    : "var(--text-secondary)",
                        }}
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {status === "error" && (
                <div
                  style={{
                    padding: "20px",
                    textAlign: "center",
                    color: "var(--status-error)",
                    fontSize: "13px",
                  }}
                >
                  {errorMsg || "Erro na simulacao. Verifique os logs acima."}
                </div>
              )}
            </div>

            {/* ── Results Card — 3D Viewer ── */}
            {status === "completed" && results && results.mesh && (
              <div style={s.card}>
                <h2 style={s.cardTitle}>
                  <Box size={16} style={{ color: "var(--text-tertiary)" }} />
                  Visualizacao 3D
                  <span
                    style={{
                      marginLeft: "auto",
                      fontSize: "11px",
                      fontWeight: 600,
                      padding: "3px 10px",
                      borderRadius: "var(--radius-md)",
                      background: `${solverBadge.color}18`,
                      color: solverBadge.color,
                      border: `1px solid ${solverBadge.color}40`,
                    }}
                  >
                    {solverBadge.label}
                  </span>
                </h2>

                {/* Time step slider */}
                {(results.mesh?.time_steps?.length ?? 0) > 1 && (
                  <div style={{ marginBottom: "12px" }}>
                    <label style={s.label}>
                      Time step: {viewerStepIndex} / {(results.mesh?.time_steps?.length ?? 1) - 1} (t ={" "}
                      {results.mesh?.time_steps?.[viewerStepIndex]?.toFixed(4) ?? "?"}s)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={(results.mesh?.time_steps?.length ?? 1) - 1}
                      value={viewerStepIndex}
                      onChange={(e) => setViewerStepIndex(parseInt(e.target.value))}
                      style={{ width: "100%", accentColor: "var(--accent-primary)" }}
                    />
                  </div>
                )}

                <div
                  style={{
                    height: "400px",
                    borderRadius: "var(--radius-md)",
                    overflow: "hidden",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {simId && (
                    <ErrorBoundary name="3D Viewer">
                      <VtkViewer
                        simulationId={simId}
                        currentStepIndex={viewerStepIndex}
                      />
                    </ErrorBoundary>
                  )}
                </div>

                {/* Parameters summary */}
                {results.parameters && (
                  <div style={{ marginTop: "16px" }}>
                    <div
                      style={{
                        fontSize: "12px",
                        fontWeight: 600,
                        color: "var(--text-secondary)",
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                        marginBottom: "8px",
                      }}
                    >
                      Parametros Computados
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr 1fr",
                        gap: "8px",
                      }}
                    >
                      {[
                        { label: "cv", value: (results.parameters.cv ?? 0).toExponential(3), unit: "m2/s" },
                        { label: "H", value: (results.parameters.H ?? 0).toFixed(2), unit: "m" },
                        { label: "dt", value: (results.parameters.num_steps ? results.parameters.total_time / results.parameters.num_steps : 0).toFixed(4), unit: "s" },
                        { label: "E", value: ((results.parameters.E ?? 0) / 1e9).toFixed(2), unit: "GPa" },
                        { label: "nu", value: (results.parameters.nu ?? 0).toFixed(3), unit: "" },
                        { label: "P0", value: ((results.parameters.P0 ?? 0) / 1e6).toFixed(2), unit: "MPa" },
                      ].map((p) => (
                        <div
                          key={p.label}
                          style={{
                            padding: "8px 10px",
                            background: "var(--bg-elevated)",
                            borderRadius: "var(--radius-md)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
                          <div style={{ fontSize: "10px", color: "var(--text-tertiary)", textTransform: "uppercase" }}>
                            {p.label}
                          </div>
                          <div
                            style={{
                              fontSize: "13px",
                              fontWeight: 600,
                              fontFamily: "var(--font-mono)",
                              color: "var(--text-primary)",
                            }}
                          >
                            {p.value}
                            {p.unit && (
                              <span style={{ fontSize: "10px", color: "var(--text-tertiary)", marginLeft: "4px" }}>
                                {p.unit}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── Results Card — Probe Chart ── */}
            {status === "completed" && results && results.probes?.probe_lines?.length > 0 && (
              <div style={s.card}>
                <h2 style={s.cardTitle}>
                  <BarChart3 size={16} style={{ color: "var(--text-tertiary)" }} />
                  Probe Line — Resultado vs Analitico
                </h2>

                <div style={{ height: "360px" }}>
                  <ErrorBoundary name="Probe Chart">
                    <ProbeLineChart
                      probeData={results.probes.probe_lines}
                      currentStepIndex={viewerStepIndex}
                      activeField="displacement_z"
                    />
                  </ErrorBoundary>
                </div>

                <p style={s.hint}>
                  Perfil ao longo da coluna central. Use o slider de time step acima para navegar no tempo.
                </p>
              </div>
            )}

            {/* ── Placeholder when no results ── */}
            {status !== "completed" && status !== "running" && status !== "error" && (
              <div style={s.card}>
                <h2 style={s.cardTitle}>
                  <BarChart3 size={16} style={{ color: "var(--text-tertiary)" }} />
                  Resultado vs Analitico
                </h2>
                <div
                  style={{
                    padding: "32px 20px",
                    textAlign: "center",
                    color: "var(--text-tertiary)",
                    fontSize: "13px",
                  }}
                >
                  Execute uma simulacao para visualizar os resultados 3D e probe charts.
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Spinner keyframe animation */}
      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
    </ErrorBoundary>
  );
}
