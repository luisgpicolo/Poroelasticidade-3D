/**
 * In-memory store for solver simulations.
 * Uses globalThis to persist across warm serverless invocations on Vercel.
 * No filesystem access needed.
 */

export interface SolverProgress {
  status: "running" | "completed" | "error" | "stopped";
  step: number;
  total_steps: number;
  time: number;
  progress: number;
  elapsed: number;
  solver_type: string;
  element_type: string;
  error?: string;
}

export interface SolverResults {
  simulation_id: string;
  solver_type: string;
  element_type: string;
  status: string;
  elapsed_seconds: number;
  mesh: {
    vertices: number[];
    cells: number[];
    time_steps: number[];
    fields: {
      displacement: number[][];
      pressure: number[][];
      von_mises: number[][];
    };
  };
  probes: {
    probe_lines: Array<{
      id: string;
      label: string;
      positions: number[];
      timesteps: Array<{
        time: number;
        step: number;
        displacement_z: number[];
        pressure: number[];
        von_mises: number[];
      }>;
    }>;
  };
  parameters: Record<string, number>;
}

const SOLVER_STORE_KEY = "__poroelastic_solver_store__" as const;
const STOP_SIGNALS_KEY = "__poroelastic_stop_signals__" as const;

interface SolverStore {
  progress: Map<string, SolverProgress>;
  results: Map<string, SolverResults>;
}

function getStore(): SolverStore {
  const g = globalThis as unknown as Record<string, SolverStore>;
  if (!g[SOLVER_STORE_KEY]) {
    g[SOLVER_STORE_KEY] = {
      progress: new Map(),
      results: new Map(),
    };
  }
  return g[SOLVER_STORE_KEY];
}

function getStopSignals(): Set<string> {
  const g = globalThis as unknown as Record<string, Set<string>>;
  if (!g[STOP_SIGNALS_KEY]) {
    g[STOP_SIGNALS_KEY] = new Set();
  }
  return g[STOP_SIGNALS_KEY];
}

export const solverStore = {
  setProgress(id: string, progress: SolverProgress) {
    getStore().progress.set(id, progress);
  },
  getProgress(id: string): SolverProgress | undefined {
    return getStore().progress.get(id);
  },
  setResults(id: string, results: SolverResults) {
    getStore().results.set(id, results);
  },
  getResults(id: string): SolverResults | undefined {
    return getStore().results.get(id);
  },
  requestStop(id: string) {
    getStopSignals().add(id);
  },
  isStopRequested(id: string): boolean {
    return getStopSignals().has(id);
  },
  clearStop(id: string) {
    getStopSignals().delete(id);
  },
};
