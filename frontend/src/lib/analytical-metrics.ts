import { confinedConstants } from "./confined-consolidation";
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
 *  - sampleDesign():       a seeded independent uniform sample of the parameter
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

/** Constants belonging to a specific simulation case. The scalar model remains
 * the documented 1-D Terzaghi approximation; this context does not turn it
 * into a FEM sensitivity calculation. */
export interface AnalyticalContext {
  height?: number;
  load?: number;
  fluidViscosity?: number;
  fluidBulkModulus?: number;
  grainBulkModulus?: number;
  parameterBounds?: Record<ParamName, Bound>;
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

/** Independent ±20% ranges around a selected case, clipped to the model's
 * physical domain. They make the uncertainty assumption explicit instead of
 * silently reusing the application-wide training range. */
export function makeCaseParameterBounds(
  baseline: Record<ParamName, number>,
): Record<ParamName, Bound> {
  const physical: Record<ParamName, Bound> = {
    permeability: { min: Number.MIN_VALUE, max: Number.MAX_VALUE, log: true },
    young_modulus: { min: Number.MIN_VALUE, max: Number.MAX_VALUE },
    biot_coefficient: { min: 0, max: 1 },
    porosity: { min: 0, max: 0.999999 },
    poisson_ratio: { min: -0.999999, max: 0.498999 },
  };
  return Object.fromEntries(PARAM_NAMES.map((name) => {
    const value = baseline[name];
    const strictlyPositive = name === "permeability" || name === "young_modulus";
    if (!Number.isFinite(value) ||
      (strictlyPositive ? value <= physical[name].min : value < physical[name].min) ||
      value > physical[name].max) {
      throw new Error(`Invalid baseline for ${name}`);
    }
    const relativeLow = Math.min(value * 0.8, value * 1.2);
    const relativeHigh = Math.max(value * 0.8, value * 1.2);
    // At zero, a relative interval collapses and Sobol cannot estimate a
    // contribution. Use 20% of the valid physical interval instead.
    const zeroWidth = (physical[name].max - physical[name].min) * 0.2;
    return [name, {
      min: Math.max(physical[name].min, value === 0 ? 0 : relativeLow),
      max: Math.min(physical[name].max, value === 0 ? zeroWidth : relativeHigh),
      ...(physical[name].log ? { log: true } : {}),
    }];
  })) as Record<ParamName, Bound>;
}

/**
 * Closed-form confined (uniaxial-strain) Terzaghi scalar outputs for one set of
 * material parameters — identical constants to terzaghi-solver.ts:
 *   max_displacement  = final consolidation settlement  P0·H / K_v
 *   max_pressure      = initial excess pore pressure     gamma·P0
 *   consolidation_time= time to 90% dissipation          0.848·H² / cv
 */
export function analyticalScalars(
  p: Record<ParamName, number>,
  context: AnalyticalContext = {},
): Record<OutputName, number> {
  const height = context.height ?? H;
  const load = context.load ?? P0;
  if (!(height > 0) || !(load > 0)) throw new Error("Height and load must be positive");
  const { Kv: K_v, cv, gamma } = confinedConstants({
    ...p,
    fluid_viscosity: context.fluidViscosity ?? MU_F,
    fluid_bulk_modulus: context.fluidBulkModulus ?? K_F,
    grain_bulk_modulus: context.grainBulkModulus ?? K_S,
  });

  return {
    max_displacement: (load * height) / K_v,
    max_pressure: gamma * load,
    consolidation_time: (0.848 * height * height) / cv,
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
export function scaleParam(name: ParamName, u: number, bounds = PARAM_BOUNDS): number {
  const b = bounds[name];
  if (b.log) {
    const lo = Math.log10(b.min);
    const hi = Math.log10(b.max);
    return Math.pow(10, lo + u * (hi - lo));
  }
  return b.min + u * (b.max - b.min);
}

function rowToParams(row: number[], bounds = PARAM_BOUNDS): Record<ParamName, number> {
  const p = {} as Record<ParamName, number>;
  PARAM_NAMES.forEach((nm, j) => {
    p[nm] = scaleParam(nm, row[j], bounds);
  });
  return p;
}

export interface SobolResult {
  /** Per-output first-order (S1) and total-order (ST) indices per parameter. */
  perOutput: Record<OutputName, { S1: Record<ParamName, number>; ST: Record<ParamName, number> }>;
  /** Indices averaged across the 3 outputs, with a CI half-width (conf). */
  avg: Record<ParamName, { S1: number; ST: number; conf: number; ST_conf: number }>;
  /** Total model evaluations N·(d+2). */
  nEvals: number;
  /** Sample (paramValue→outputValue) pairs for scatter plots, from the A matrix. */
  scatter: Record<ParamName, Record<OutputName, { x: number; y: number }[]>>;
}

/**
 * Real Sobol sensitivity (Saltelli 2010 for S1, Jansen for ST) of the analytical
 * scalar outputs w.r.t. the 5 parameters, using a seeded sample design.
 */
export function sobolTerzaghi(
  N = 256,
  seed = 0x9e3779b9,
  context: AnalyticalContext = {},
): SobolResult {
  if (!Number.isInteger(N) || N < 16 || N > 8192) throw new Error("Sobol base sample must be 16–8192");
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
  const bounds = context.parameterBounds ?? PARAM_BOUNDS;
  const evalRow = (row: number[]) => analyticalScalars(rowToParams(row, bounds), context);
  const YA = A.map(evalRow);
  const YB = B.map(evalRow);

  const YAB = PARAM_NAMES.map((_, j) => A.map((row,r) => {
    const hybrid = row.slice(); hybrid[j]=B[r][j]; return evalRow(hybrid);
  }));
  const estimate = (rows: number[]) => {
    const perOutput = {} as SobolResult["perOutput"];
    for (const out of OUTPUT_NAMES) {
      const mean=rows.reduce((sum,r)=>sum+YA[r][out]+YB[r][out],0)/(2*rows.length);
      const variance=rows.reduce((sum,r)=>sum+(YA[r][out]-mean)**2+(YB[r][out]-mean)**2,0)/(2*rows.length);
      if (!(variance>0)) throw new Error("Sobol indices require nonzero output variance");
      const S1={} as Record<ParamName,number>, ST={} as Record<ParamName,number>;
      PARAM_NAMES.forEach((nm,j)=>{
        S1[nm]=rows.reduce((sum,r)=>sum+(YB[r][out]-mean)*(YAB[j][r][out]-YA[r][out]),0)/rows.length/variance;
        ST[nm]=rows.reduce((sum,r)=>sum+(YA[r][out]-YAB[j][r][out])**2,0)/(2*rows.length*variance);
      });
      perOutput[out]={S1,ST};
    }
    return perOutput;
  };
  const perOutput = estimate(Array.from({length:N},(_,r)=>r));
  const average = (e: SobolResult["perOutput"], nm: ParamName, key: "S1"|"ST") =>
    OUTPUT_NAMES.reduce((sum,out)=>sum+e[out][key][nm],0)/OUTPUT_NAMES.length;
  // Paired row bootstrap preserves A/B/hybrid and cross-output dependence.
  // Report normal 95% half-widths of the output-averaged estimator.
  const bootstrap=Array.from({length:128},()=>estimate(Array.from({length:N},()=>Math.floor(rng()*N))));
  const halfWidth=(values:number[])=>{
    const mean=values.reduce((s,v)=>s+v,0)/values.length;
    return 1.96*Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/(values.length-1));
  };
  const avg={} as SobolResult["avg"];
  for(const nm of PARAM_NAMES) avg[nm]={
    S1:average(perOutput,nm,"S1"), ST:average(perOutput,nm,"ST"),
    conf:halfWidth(bootstrap.map(e=>average(e,nm,"S1"))),
    ST_conf:halfWidth(bootstrap.map(e=>average(e,nm,"ST"))),
  };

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
