/**
 * In-memory store for time-series analysis results.
 * Uses globalThis to persist across warm serverless invocations on Vercel.
 * No filesystem access needed.
 *
 * Supports:
 *  - Legacy per-simulation timeseries cache
 *  - LSTM training/prediction tasks with progress tracking
 *  - SARIMAX analysis tasks with progress tracking
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const STORE_KEY = "__poroelastic_timeseries_store__" as const;

interface TaskEntry {
  progress: any | null;
  results: any | null;
}

interface TimeseriesStore {
  /** Cached time-series analysis results keyed by simulation id */
  results: Map<string, any>;
  /** LSTM tasks keyed by run id */
  lstm: Map<string, TaskEntry>;
  /** SARIMAX tasks keyed by run id */
  sarimax: Map<string, TaskEntry>;
}

function getStore(): TimeseriesStore {
  const g = globalThis as unknown as Record<string, TimeseriesStore>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = {
      results: new Map(),
      lstm: new Map(),
      sarimax: new Map(),
    };
  }
  return g[STORE_KEY];
}

// ── Legacy per-simulation cache ─────────────────────────────────────────────

export const timeseriesStore = {
  getResults(id: string): any | undefined {
    return getStore().results.get(id);
  },

  setResults(id: string, data: any) {
    getStore().results.set(id, data);
  },

  hasResults(id: string): boolean {
    return getStore().results.has(id);
  },
};

// ── LSTM task store ─────────────────────────────────────────────────────────

function ensureLstm(id: string): TaskEntry {
  const store = getStore();
  if (!store.lstm.has(id)) {
    store.lstm.set(id, { progress: null, results: null });
  }
  return store.lstm.get(id)!;
}

export const lstmStore = {
  getProgress(id: string): any | null {
    return getStore().lstm.get(id)?.progress ?? null;
  },

  setProgress(id: string, data: any) {
    ensureLstm(id).progress = data;
  },

  clearProgress(id: string) {
    const entry = getStore().lstm.get(id);
    if (entry) entry.progress = null;
  },

  getResults(id: string): any | null {
    return getStore().lstm.get(id)?.results ?? null;
  },

  setResults(id: string, data: any) {
    ensureLstm(id).results = data;
  },

  hasResults(id: string): boolean {
    return (getStore().lstm.get(id)?.results ?? null) !== null;
  },
};

// ── SARIMAX task store ──────────────────────────────────────────────────────

function ensureSarimax(id: string): TaskEntry {
  const store = getStore();
  if (!store.sarimax.has(id)) {
    store.sarimax.set(id, { progress: null, results: null });
  }
  return store.sarimax.get(id)!;
}

export const sarimaxStore = {
  getProgress(id: string): any | null {
    return getStore().sarimax.get(id)?.progress ?? null;
  },

  setProgress(id: string, data: any) {
    ensureSarimax(id).progress = data;
  },

  clearProgress(id: string) {
    const entry = getStore().sarimax.get(id);
    if (entry) entry.progress = null;
  },

  getResults(id: string): any | null {
    return getStore().sarimax.get(id)?.results ?? null;
  },

  setResults(id: string, data: any) {
    ensureSarimax(id).results = data;
  },

  hasResults(id: string): boolean {
    return (getStore().sarimax.get(id)?.results ?? null) !== null;
  },
};
