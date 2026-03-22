/**
 * In-memory store for sensitivity analysis.
 * Uses globalThis to persist across warm serverless invocations on Vercel.
 * No filesystem access needed.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const STORE_KEY = "__poroelastic_sensitivity_store__" as const;

interface SensitivityStore {
  progress: any | null;
  results: any | null;
}

function getStore(): SensitivityStore {
  const g = globalThis as unknown as Record<string, SensitivityStore>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = {
      progress: null,
      results: null,
    };
  }
  return g[STORE_KEY];
}

export const sensitivityStore = {
  // ── Progress ───────────────────────────────────────────────────────────────
  getProgress(): any | null {
    return getStore().progress;
  },

  setProgress(data: any) {
    getStore().progress = data;
  },

  clearProgress() {
    getStore().progress = null;
  },

  // ── Results ────────────────────────────────────────────────────────────────
  getResults(): any | null {
    return getStore().results;
  },

  setResults(data: any) {
    getStore().results = data;
  },

  hasResults(): boolean {
    return getStore().results !== null;
  },
};
