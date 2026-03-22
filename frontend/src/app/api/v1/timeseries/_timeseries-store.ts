/**
 * In-memory store for time-series analysis results.
 * Uses globalThis to persist across warm serverless invocations on Vercel.
 * No filesystem access needed.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const STORE_KEY = "__poroelastic_timeseries_store__" as const;

interface TimeseriesStore {
  /** Cached time-series analysis results keyed by simulation id */
  results: Map<string, any>;
}

function getStore(): TimeseriesStore {
  const g = globalThis as unknown as Record<string, TimeseriesStore>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = {
      results: new Map(),
    };
  }
  return g[STORE_KEY];
}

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
