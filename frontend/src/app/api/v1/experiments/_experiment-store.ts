/**
 * In-memory store for experiments.
 * Uses globalThis to persist across warm serverless invocations on Vercel.
 * No filesystem access needed.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const STORE_KEY = "__poroelastic_experiment_store__" as const;

interface ExperimentStore {
  /** Full index of experiments (array) */
  index: any[];
  /** Individual experiment details keyed by id */
  details: Map<string, any>;
}

function getStore(): ExperimentStore {
  const g = globalThis as unknown as Record<string, ExperimentStore>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = {
      index: [],
      details: new Map(),
    };
  }
  return g[STORE_KEY];
}

export const experimentStore = {
  // ── Index ──────────────────────────────────────────────────────────────────
  getIndex(): any[] {
    return getStore().index;
  },

  setIndex(experiments: any[]) {
    const store = getStore();
    store.index = experiments;
    // Also populate details map from index
    for (const exp of experiments) {
      if (exp.id) {
        store.details.set(exp.id, exp);
      }
    }
  },

  addExperiment(experiment: any) {
    const store = getStore();
    store.index.push(experiment);
    if (experiment.id) {
      store.details.set(experiment.id, experiment);
    }
  },

  // ── Individual experiments ─────────────────────────────────────────────────
  getExperiment(id: string): any | undefined {
    return getStore().details.get(id);
  },

  setExperiment(id: string, data: any) {
    getStore().details.set(id, data);
  },

  hasExperiment(id: string): boolean {
    return getStore().details.has(id);
  },
};
