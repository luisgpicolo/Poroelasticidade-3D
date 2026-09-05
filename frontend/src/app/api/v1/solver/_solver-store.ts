/**
 * In-memory store for solver simulations + Terzaghi analytical solver.
 *
 * Uses globalThis to persist across warm serverless invocations on Vercel.
 * No filesystem access needed.
 *
 * When BACKEND_URL is set the API routes proxy to FastAPI instead and this
 * store is only used as an intermediate cache.  When BACKEND_URL is NOT set
 * (typical Vercel deployment) the TypeScript Terzaghi solver runs here.
 *
 * The analytical physics itself lives in `@/lib/terzaghi-solver` so it can be
 * shared with the client-side fallback in `app/solver/page.tsx`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { computeTerzaghiAnalytical, type TerzaghiConfig } from "@/lib/terzaghi-solver";

const STORE_KEY = "__poroelastic_solver_store__" as const;

// ── Store shape ──────────────────────────────────────────────────────────────

interface SolverEntry {
  progress: any | null;
  results: any | null;
}

interface SolverStoreState {
  entries: Map<string, SolverEntry>;
}

function getStore(): SolverStoreState {
  const g = globalThis as unknown as Record<string, SolverStoreState>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = { entries: new Map() };
  }
  return g[STORE_KEY];
}

function getEntry(id: string): SolverEntry {
  const store = getStore();
  if (!store.entries.has(id)) {
    store.entries.set(id, { progress: null, results: null });
  }
  return store.entries.get(id)!;
}

export const solverStore = {
  // ── Progress ────────────────────────────────────────────────────────────────
  getProgress(id: string): any | null {
    return getEntry(id).progress;
  },
  setProgress(id: string, data: any) {
    getEntry(id).progress = data;
  },
  clearProgress(id: string) {
    getEntry(id).progress = null;
  },

  // ── Results ─────────────────────────────────────────────────────────────────
  getResults(id: string): any | null {
    return getEntry(id).results;
  },
  setResults(id: string, data: any) {
    getEntry(id).results = data;
  },
  hasResults(id: string): boolean {
    return getEntry(id).results !== null;
  },

  // ── Stop signal ─────────────────────────────────────────────────────────────
  requestStop(id: string) {
    const entry = getEntry(id);
    if (entry.progress) {
      entry.progress._stopRequested = true;
    }
  },
  isStopRequested(id: string): boolean {
    return !!getEntry(id).progress?._stopRequested;
  },
};

// ═══════════════════════════════════════════════════════════════════════════════
// Terzaghi Analytical Solver
// ═══════════════════════════════════════════════════════════════════════════════

/** Configuration accepted by the analytical solver. */
export type SolverConfig = TerzaghiConfig;

/**
 * Runs the Terzaghi analytical consolidation solver and records progress +
 * final results in the in-memory store (polled by /status and /results).
 * Produces the exact same JSON output shape as the Python
 * `run_analytical_fallback`. Runs asynchronously.
 */
export async function runTerzaghiAnalytical(
  config: SolverConfig,
  simId: string,
): Promise<void> {
  const results = await computeTerzaghiAnalytical(config, {
    simId,
    shouldStop: () => solverStore.isStopRequested(simId),
    onProgress: (p) => solverStore.setProgress(simId, p),
  });

  // A user-requested stop truncates the loop early; either way, store whatever
  // was computed, preserving the stopped status.
  solverStore.setResults(simId, results);
  solverStore.setProgress(simId, {
    status: results.status,
    step: results.mesh.time_steps.length - 1,
    total_steps: config.solver?.time_steps ?? results.mesh.time_steps.length - 1,
    time: results.probes.probe_lines[0]?.timesteps.at(-1)?.time ?? 0,
    progress: results.status === "completed" ? 100 :
      100 * (results.probes.probe_lines[0]?.timesteps.at(-1)?.step ?? 0) / (config.solver?.time_steps ?? 100),
    elapsed: results.elapsed_seconds,
    solver_type: results.solver_type,
    element_type: results.element_type,
  });
}
