/**
 * Real, deterministic poroelastic analytics — computed in-browser from the SAME
 * confined Terzaghi physics as terzaghi-solver.ts. No backend, no Math.random,
 * no Date.now: every value is reproducible.
 *
 * Provides:
 *  - analyticalScalars():  closed-form scalar outputs (max displacement, max pore
 *                          pressure, 90% consolidation time) for one parameter set;
 *  - sobolTerzaghi():      real first-/total-order Sobol indices via a seeded
 *                          Saltelli design over those scalar outputs;
 *  - sampleDesign():       a seeded low-discrepancy-ish sample of the parameter
 *                          space for deterministic optimization.
 *
 * The 5 input parameters and their physical ranges mirror params.yaml
 * (training_data.parameter_ranges) so the whole app shares one design space.
 */

export const PARAM_NAMES = [
  "permeability",
  "young_modulus",
  "biot_coefficient",
  "porosity",
  "poisson_ratio",
] as const;
export type ParamName = (typeof PARAM_NAMES)[number];

export const OUTPUT_NAMES = ["max_displacement", "max_pressure", "consolidation_time"] as const;
export type OutputName = (typeof OUTPUT_NAMES)[number];

export interface Bound {
  min: number;
  max: number;
  /** Sample/scale this parameter in log10 space (e.g. permeability). */
  log?: boolean;
}

/** Physical sampling ranges (params.yaml training_data.parameter_ranges). */
export const PARAM_BOUNDS: Record<ParamName, Bound> = {
  permeability: { min: 1e-15, max: 1e-12, log: true },
  young_modulus: { min: 1e9, max: 5e10 },
  biot_coefficient: { min: 0.5, max: 1.0 },
  porosity: { min: 0.05, max: 0.4 },
  poisson_ratio: { min: 0.1, max: 0.4 },
};

// Fixed loading/geometry (same defaults as terzaghi-solver), so the scalar
// outputs depend only on the 5 material parameters under study.
const P0 = 1e6; // applied load (Pa)
const H = 1.0; // drainage height (m)
const MU_F = 1e-3; // fluid viscosity (Pa·s)
const K_F = 2.2e9; // water bulk modulus (Pa)
const K_S = 36e9; // grain bulk modulus (Pa)

/**
 * Closed-form confined (uniaxial-strain) Terzaghi scalar outputs for one set of
 * material parameters — identical constants to terzaghi-solver.ts:
 *   max_displacement  = final consolidation settlement  P0·H / K_v
 *   max_pressure      = initial excess pore pressure     gamma·P0
 *   consolidation_time= time to 90% dissipation          0.848·H² / cv
 */
export function analyticalScalars(p: Record<ParamName, number>): Record<OutputName, number> {
  const E = p.young_modulus;
  const nu = p.poisson_ratio;
  const k = p.permeability;
  const alpha = p.biot_coefficient;
  const phi = p.porosity;

  const G = E / (2 * (1 + nu));
  const lambda = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const K_v = lambda + 2 * G; // constrained (oedometric) modulus
  const M = 1 / (phi / K_F + (alpha - phi) / K_S); // Biot modulus
  const storage = (alpha * alpha) / K_v + 1 / M;
  const cv = k / (MU_F * storage);
  const gamma = (alpha * M) / (K_v + alpha * alpha * M);

  return {
    max_displacement: (P0 * H) / K_v,
    max_pressure: gamma * P0,
    consolidation_time: (0.848 * H * H) / cv,
  };
}

/** Deterministic PRNG (mulberry32) — reproducible, replaces Math.random. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Scale a unit value u∈[0,1] to a parameter's physical range. */
export function scaleParam(name: ParamName, u: number): number {
  const b = PARAM_BOUNDS[name];
  if (b.log) {
    const lo = Math.log10(b.min);
    const hi = Math.log10(b.max);
    return Math.pow(10, lo + u * (hi - lo));
  }
  return b.min + u * (b.max - b.min);
}

function rowToParams(row: number[]): Record<ParamName, number> {
  const p = {} as Record<ParamName, number>;
  PARAM_NAMES.forEach((nm, j) => {
    p[nm] = scaleParam(nm, row[j]);
  });
  return p;
}

export interface SobolResult {
  /** Per-output first-order (S1) and total-order (ST) indices per parameter. */
  perOutput: Record<OutputName, { S1: Record<ParamName, number>; ST: Record<ParamName, number> }>;
  /** Indices averaged across the 3 outputs, with a CI half-width (conf). */
  avg: Record<ParamName, { S1: number; ST: number; conf: number }>;
  /** Total model evaluations N·(d+2). */
  nEvals: number;
  /** Sample (paramValue→outputValue) pairs for scatter plots, from the A matrix. */
  scatter: Record<ParamName, Record<OutputName, { x: number; y: number }[]>>;
}

/**
 * Real Sobol sensitivity (Saltelli 2010 for S1, Jansen for ST) of the analytical
 * scalar outputs w.r.t. the 5 parameters, using a seeded sample design.
 */
export function sobolTerzaghi(N = 256, seed = 0x9e3779b9): SobolResult {
  const d = PARAM_NAMES.length;
  const rng = mulberry32(seed);
  const A: number[][] = [];
  const B: number[][] = [];
  for (let i = 0; i < N; i++) {
    const ra: number[] = [];
    const rb: number[] = [];
    for (let j = 0; j < d; j++) {
      ra.push(rng());
      rb.push(rng());
    }
    A.push(ra);
    B.push(rb);
  }
  const evalRow = (row: number[]) => analyticalScalars(rowToParams(row));
  const YA = A.map(evalRow);
  const YB = B.map(evalRow);

  const perOutput = {} as SobolResult["perOutput"];
  for (const out of OUTPUT_NAMES) {
    const yA = YA.map((y) => y[out]);
    const yB = YB.map((y) => y[out]);
    const mean = yA.reduce((s, v) => s + v, 0) / N;
    let varY = yA.reduce((s, v) => s + (v - mean) ** 2, 0) / N;
    if (!isFinite(varY) || varY <= 0) varY = 1e-30;
    const S1 = {} as Record<ParamName, number>;
    const ST = {} as Record<ParamName, number>;
    PARAM_NAMES.forEach((nm, i) => {
      let s1num = 0;
      let stnum = 0;
      for (let r = 0; r < N; r++) {
        const row = A[r].slice();
        row[i] = B[r][i];
        const yABi = evalRow(row)[out];
        s1num += yB[r] * (yABi - yA[r]); // Saltelli 2010
        stnum += (yA[r] - yABi) ** 2; // Jansen
      }
      S1[nm] = Math.max(0, Math.min(1, s1num / N / varY));
      ST[nm] = Math.max(0, Math.min(1, (0.5 * stnum) / N / varY));
    });
    perOutput[out] = { S1, ST };
  }

  const avg = {} as SobolResult["avg"];
  for (const nm of PARAM_NAMES) {
    const s1s = OUTPUT_NAMES.map((o) => perOutput[o].S1[nm]);
    const sts = OUTPUT_NAMES.map((o) => perOutput[o].ST[nm]);
    const s1 = s1s.reduce((a, b) => a + b, 0) / s1s.length;
    const st = sts.reduce((a, b) => a + b, 0) / sts.length;
    const s1var = s1s.reduce((a, b) => a + (b - s1) ** 2, 0) / s1s.length;
    avg[nm] = { S1: s1, ST: st, conf: Math.sqrt(s1var) };
  }

  const scatter = {} as SobolResult["scatter"];
  const nScatter = Math.min(80, N);
  PARAM_NAMES.forEach((nm, j) => {
    scatter[nm] = {} as Record<OutputName, { x: number; y: number }[]>;
    for (const out of OUTPUT_NAMES) {
      const ys = YA.map((y) => y[out]);
      const ymin = Math.min(...ys);
      const span = Math.max(...ys) - ymin || 1;
      const pts: { x: number; y: number }[] = [];
      for (let r = 0; r < nScatter; r++) {
        pts.push({ x: A[r][j], y: (YA[r][out] - ymin) / span });
      }
      scatter[nm][out] = pts;
    }
  });

  return { perOutput, avg, nEvals: N * (d + 2), scatter };
}

/** A seeded sample of the parameter space (unit rows scaled to physical values). */
export function sampleDesign(N: number, seed = 0x1234abcd): Record<ParamName, number>[] {
  const rng = mulberry32(seed);
  const d = PARAM_NAMES.length;
  const out: Record<ParamName, number>[] = [];
  for (let i = 0; i < N; i++) {
    const row: number[] = [];
    for (let j = 0; j < d; j++) row.push(rng());
    out.push(rowToParams(row));
  }
  return out;
}
