/**
 * Terzaghi 1-D consolidation — analytical solver (TypeScript).
 *
 * Pure, framework-agnostic port of the Python `run_analytical_fallback`
 * (backend/solver/run_standalone.py). Has NO I/O, NO store and NO Node APIs,
 * so it runs anywhere — in the browser or in a serverless function. It returns
 * a fully-populated `SolverResults` object identical in shape to the FastAPI
 * solver response, so a caller can treat an analytical run exactly like a real
 * FEniCSx FEM run (same mesh/fields/probes contract).
 *
 * Consumers:
 *   - `app/solver/page.tsx` — runs this client-side when the Docker/FEniCSx
 *     API is offline, so the user still gets a result instead of a fetch error.
 *   - `app/api/v1/solver/_solver-store.ts` — the Next.js serverless fallback.
 *
 * Keep this the single source of truth for the analytical physics.
 */
import type { SolverResults } from "@/types/solver";

export const ANALYTICAL_SOLVER_TYPE = "analytical_terzaghi" as const;

export interface TerzaghiConfig {
  geometry?: {
    length?: number;
    width?: number;
    height?: number;
  };
  material?: {
    young_modulus?: number;
    poisson_ratio?: number;
    permeability?: number;
    biot_coefficient?: number;
    porosity?: number;
    fluid_viscosity?: number;
  };
  solver?: {
    total_time?: number;
    time_steps?: number;
  };
  load_magnitude?: number;
  element_type?: string;
}

export interface TerzaghiProgress {
  status: "running";
  step: number;
  total_steps: number;
  time: number;
  progress: number;
  elapsed: number;
  solver_type: typeof ANALYTICAL_SOLVER_TYPE;
  element_type: string;
}

export interface TerzaghiRunOptions {
  /** Stable id for the produced simulation. Auto-generated when omitted. */
  simId?: string;
  /** Invoked once per time step so callers can render live progress. */
  onProgress?: (progress: TerzaghiProgress) => void;
  /** Polled each step; return `true` to stop early (truncates the run). */
  shouldStop?: () => boolean;
  /** Number of steps between event-loop yields. Keeps the UI responsive. */
  yieldEvery?: number;
}

/**
 * Runs the Terzaghi analytical consolidation solver and returns the full
 * result object. Yields to the event loop periodically so a UI driving this
 * directly stays responsive and `shouldStop` can take effect.
 */
export async function computeTerzaghiAnalytical(
  config: TerzaghiConfig,
  options: TerzaghiRunOptions = {},
): Promise<SolverResults> {
  const { onProgress, shouldStop, yieldEvery = 5 } = options;
  const simId = options.simId ?? `fem-${Date.now()}`;
  const tStart = Date.now();

  // ── Extract parameters ────────────────────────────────────────────────
  const geo = config.geometry ?? {};
  const Lx = geo.length ?? 1.0;
  const Ly = geo.width ?? 1.0;
  const Lz = geo.height ?? 1.0;

  const mat = config.material ?? {};
  const E = mat.young_modulus ?? 14.4e9;
  const nu = mat.poisson_ratio ?? 0.2;
  const k = mat.permeability ?? 190e-15;
  const alpha = mat.biot_coefficient ?? 0.79;
  const phi = mat.porosity ?? 0.21;
  const mu_f = mat.fluid_viscosity ?? 1e-3;

  const solverCfg = config.solver ?? {};
  const totalTime = solverCfg.total_time ?? 10.0;
  const numSteps = solverCfg.time_steps ?? 100;
  const P0 = config.load_magnitude ?? 1e6;
  const elementType = config.element_type ?? "tet4";

  // ── Derived parameters ────────────────────────────────────────────────
  const G = E / (2.0 * (1.0 + nu));
  const K_dr = E / (3.0 * (1.0 - 2.0 * nu));
  const K_f = 2.2e9;
  const K_s = 36.0e9;
  const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s);
  const S_e = (alpha * alpha) / K_dr + 1.0 / M_biot;
  const cv = k / (mu_f * S_e);
  const mv = 1.0 / (K_dr + (4.0 * G) / 3.0);
  const H = Lz;

  // ── Grid resolution per element type ──────────────────────────────────
  const nPerSideMap: Record<string, number> = {
    tet4: 5,
    tet10: 4,
    hex8: 5,
    hex27: 4,
  };
  const n = nPerSideMap[elementType] ?? 5;
  const nx = n,
    ny = n,
    nz = n;

  // ── Generate vertices ─────────────────────────────────────────────────
  const vertices: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        vertices.push((ix / nx) * Lx, (iy / ny) * Ly, (iz / nz) * Lz);
      }
    }
  }
  const numPoints = (nx + 1) * (ny + 1) * (nz + 1);

  // ── Generate surface cells (triangles for visualisation) ──────────────
  const cells: number[] = [];
  const idx = (ix: number, iy: number, iz: number) =>
    iz * (ny + 1) * (nx + 1) + iy * (nx + 1) + ix;

  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        if (iz === 0) {
          cells.push(3, idx(ix, iy, 0), idx(ix + 1, iy, 0), idx(ix + 1, iy + 1, 0));
          cells.push(3, idx(ix, iy, 0), idx(ix + 1, iy + 1, 0), idx(ix, iy + 1, 0));
        }
        if (iz === nz - 1) {
          cells.push(3, idx(ix, iy, nz), idx(ix + 1, iy + 1, nz), idx(ix + 1, iy, nz));
          cells.push(3, idx(ix, iy, nz), idx(ix, iy + 1, nz), idx(ix + 1, iy + 1, nz));
        }
        if (iy === 0) {
          cells.push(3, idx(ix, 0, iz), idx(ix + 1, 0, iz), idx(ix + 1, 0, iz + 1));
          cells.push(3, idx(ix, 0, iz), idx(ix + 1, 0, iz + 1), idx(ix, 0, iz + 1));
        }
        if (iy === ny - 1) {
          cells.push(3, idx(ix, ny, iz), idx(ix + 1, ny, iz + 1), idx(ix + 1, ny, iz));
          cells.push(3, idx(ix, ny, iz), idx(ix, ny, iz + 1), idx(ix + 1, ny, iz + 1));
        }
        if (ix === 0) {
          cells.push(3, idx(0, iy, iz), idx(0, iy + 1, iz + 1), idx(0, iy + 1, iz));
          cells.push(3, idx(0, iy, iz), idx(0, iy, iz + 1), idx(0, iy + 1, iz + 1));
        }
        if (ix === nx - 1) {
          cells.push(3, idx(nx, iy, iz), idx(nx, iy + 1, iz), idx(nx, iy + 1, iz + 1));
          cells.push(3, idx(nx, iy, iz), idx(nx, iy + 1, iz + 1), idx(nx, iy, iz + 1));
        }
      }
    }
  }

  // ── Time stepping ─────────────────────────────────────────────────────
  const dt = totalTime / numSteps;
  const timeSteps: number[] = [];
  for (let i = 0; i <= numSteps; i++) {
    timeSteps.push(parseFloat((i * dt).toFixed(8)));
  }

  // ── Fourier series terms ──────────────────────────────────────────────
  const nFourier = 20;
  const Ms: number[] = [];
  for (let nn = 0; nn < nFourier; nn++) {
    Ms.push(((2 * nn + 1) * Math.PI) / 2.0);
  }

  const displacementSteps: number[][] = [];
  const pressureSteps: number[][] = [];
  const vonMisesSteps: number[][] = [];

  // Probe data
  const nProbe = 50;
  const zProbe: number[] = [];
  for (let i = 0; i < nProbe; i++) {
    zProbe.push((i / (nProbe - 1)) * Lz);
  }
  const probeTimesteps: SolverResults["probes"]["probe_lines"][number]["timesteps"] = [];

  for (let si = 0; si <= numSteps; si++) {
    // Cooperative cancellation
    if (shouldStop?.()) {
      break;
    }

    const t = timeSteps[si];
    const T = H > 0 ? (cv * t) / (H * H) : 0.0;

    // Consolidation ratio
    let U = 1.0;
    for (const M of Ms) {
      U -= (2.0 / (M * M)) * Math.exp(-(M * M) * T);
    }

    // Per-vertex fields
    const disp: number[] = [];
    const pres: number[] = [];
    const vm: number[] = [];

    for (let pi = 0; pi < numPoints; pi++) {
      const z = vertices[pi * 3 + 2];
      const zNorm = H > 0 ? z / H : 0.0;

      let pVal = 0.0;
      let dpdz = 0.0;
      for (const M of Ms) {
        const expTerm = Math.exp(-(M * M) * T);
        pVal += (2.0 / M) * Math.sin(M * zNorm) * expTerm;
        dpdz += (2.0 / H) * Math.cos(M * zNorm) * expTerm;
      }
      pVal *= P0;
      dpdz *= P0;

      const maxSettlement = mv * P0 * H;
      const u_z = maxSettlement * (1.0 - zNorm) * U;

      const vmVal =
        Math.abs(dpdz) * 0.5 +
        2e5 * U * (1.0 - zNorm) * (1.0 - 0.5 * (1.0 - zNorm));

      disp.push(parseFloat(u_z.toFixed(10)));
      pres.push(parseFloat(pVal.toFixed(4)));
      vm.push(parseFloat(vmVal.toFixed(4)));
    }

    displacementSteps.push(disp);
    pressureSteps.push(pres);
    vonMisesSteps.push(vm);

    // Probe line at centre of column
    const probeDisp: number[] = [];
    const probePres: number[] = [];
    const probeVm: number[] = [];
    for (const z of zProbe) {
      const zN = H > 0 ? z / H : 0.0;
      let pv = 0.0;
      let dp = 0.0;
      for (const M of Ms) {
        const expTerm = Math.exp(-(M * M) * T);
        pv += (2.0 / M) * Math.sin(M * zN) * expTerm;
        dp += (2.0 / H) * Math.cos(M * zN) * expTerm;
      }
      pv *= P0;
      dp *= P0;
      const uz = mv * P0 * H * (1.0 - zN) * U;
      const vmv =
        Math.abs(dp) * 0.5 + 2e5 * U * (1.0 - zN) * (1.0 - 0.5 * (1.0 - zN));

      probeDisp.push(parseFloat(uz.toFixed(10)));
      probePres.push(parseFloat(pv.toFixed(4)));
      probeVm.push(parseFloat(vmv.toFixed(4)));
    }

    probeTimesteps.push({
      time: t,
      step: si,
      displacement_z: probeDisp,
      pressure: probePres,
      von_mises: probeVm,
    });

    // Emit progress
    const elapsedNow = parseFloat(((Date.now() - tStart) / 1000).toFixed(2));
    onProgress?.({
      status: "running",
      step: si,
      total_steps: numSteps,
      time: t,
      progress: parseFloat(((si / numSteps) * 100).toFixed(1)),
      elapsed: elapsedNow,
      solver_type: ANALYTICAL_SOLVER_TYPE,
      element_type: elementType,
    });

    // Yield to the event loop so progress can paint / be polled
    if (si % yieldEvery === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // ── Final results ─────────────────────────────────────────────────────
  const elapsed = parseFloat(((Date.now() - tStart) / 1000).toFixed(2));

  return {
    simulation_id: simId,
    solver_type: ANALYTICAL_SOLVER_TYPE,
    element_type: elementType,
    status: "completed",
    elapsed_seconds: elapsed,
    mesh: {
      vertices,
      cells,
      time_steps: timeSteps,
      fields: {
        displacement: displacementSteps,
        pressure: pressureSteps,
        von_mises: vonMisesSteps,
      },
    },
    probes: {
      probe_lines: [
        {
          id: "center",
          label: `Centro (x=${Lx / 2}, y=${Ly / 2})`,
          positions: zProbe,
          timesteps: probeTimesteps,
        },
      ],
    },
    parameters: {
      E,
      nu,
      k,
      alpha,
      phi,
      mu_f,
      P0,
      cv,
      H,
      total_time: totalTime,
      num_steps: numSteps,
    },
  };
}
