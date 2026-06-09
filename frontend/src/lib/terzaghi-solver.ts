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

  // ── Derived poroelastic parameters — confined (uniaxial-strain) Biot ──
  // The FEM solves laterally-confined consolidation (roller + sealed sides),
  // so the response is EXACTLY 1-D in z. These are the exact constants for
  // that problem (cf. Cheng, "Poroelasticity"; Verruijt).
  const G = E / (2.0 * (1.0 + nu)); // shear modulus
  const lambda = (E * nu) / ((1.0 + nu) * (1.0 - 2.0 * nu)); // Lamé lambda
  const K_v = lambda + 2.0 * G; // constrained (oedometric) modulus = K_dr + 4G/3
  const K_f = 2.2e9; // fluid bulk modulus (water)
  const K_s = 36.0e9; // solid grain bulk modulus (quartz)
  const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s); // Biot modulus
  // Uniaxial-strain storage + consolidation coefficient.
  const storage = (alpha * alpha) / K_v + 1.0 / M_biot;
  const cv = k / (mu_f * storage);
  // Loading efficiency: instantaneous (undrained) excess pore pressure = gamma*P0.
  const gamma = (alpha * M_biot) / (K_v + alpha * alpha * M_biot);
  const p0 = gamma * P0;
  const H = Lz;

  // ── Grid resolution: divisions PER AXIS, proportional to the geometry, so
  //    the true aspect ratio is shown (a 1000x10000x10 slab is NOT a cube).
  //    Linear elements (tet4/hex8) use a finer mesh than quadratic ones.
  const baseDiv = elementType === "hex27" || elementType === "tet10" ? 5 : 8;
  const maxDim = Math.max(Lx, Ly, Lz, 1e-12);
  const divFor = (d: number) =>
    Math.max(2, Math.min(baseDiv, Math.round((baseDiv * d) / maxDim)));
  const nx = divFor(Lx),
    ny = divFor(Ly),
    nz = divFor(Lz);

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

  // ── Element edges for the wireframe overlay (VOLUMETRIC) ────────────────
  // Build genuine volumetric finite elements so the overlay reflects the
  // selected type and shows the real 3-D structure (the viewer fades the
  // surface to an x-ray while the overlay is on, so internal edges are seen):
  //   HEX (hex8/hex27) → the 12 edges of each hexahedral cell.
  //   TET (tet4/tet10) → split each cell into 6 tetrahedra (Freudenthal) and
  //                      take their edges (including face/body diagonals).
  const isTet = elementType.startsWith("tet");
  const edgeSet = new Set<string>();
  const addEdge = (i: number, j: number) =>
    edgeSet.add(i < j ? `${i}_${j}` : `${j}_${i}`);

  // Local hex corner order: 0:(0,0,0) 1:(1,0,0) 2:(1,1,0) 3:(0,1,0)
  //                         4:(0,0,1) 5:(1,0,1) 6:(1,1,1) 7:(0,1,1)
  const HEX_EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0], // bottom face
    [4, 5], [5, 6], [6, 7], [7, 4], // top face
    [0, 4], [1, 5], [2, 6], [3, 7], // verticals
  ];
  // 6-tetrahedra Freudenthal split of a hex (all share the 0-6 body diagonal).
  const TET_SPLIT = [
    [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6],
    [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6],
  ];
  const TET_EDGES = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];

  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const corner = [
          idx(ix, iy, iz),
          idx(ix + 1, iy, iz),
          idx(ix + 1, iy + 1, iz),
          idx(ix, iy + 1, iz),
          idx(ix, iy, iz + 1),
          idx(ix + 1, iy, iz + 1),
          idx(ix + 1, iy + 1, iz + 1),
          idx(ix, iy + 1, iz + 1),
        ];
        if (isTet) {
          for (const tet of TET_SPLIT) {
            for (const [a, b] of TET_EDGES) addEdge(corner[tet[a]], corner[tet[b]]);
          }
        } else {
          for (const [a, b] of HEX_EDGES) addEdge(corner[a], corner[b]);
        }
      }
    }
  }

  const edges: number[] = [];
  for (const key of edgeSet) {
    const u = key.indexOf("_");
    edges.push(Number(key.slice(0, u)), Number(key.slice(u + 1)));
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

  // Closed-form fields at a point (depth zNorm = z/H, dimensionless time T).
  // Uniform in x,y by construction — matches the confined FEM problem.
  //   p   = p0 * Σ (2/Mn) sin(Mn z/H) e^{-Mn^2 T}                  (drained at z=0)
  //   u_z = [ P0 H (1 - z/H) - α p0 H Σ (2/Mn^2) cos(Mn z/H) e^{-Mn^2 T} ] / K_v
  //   σvm = (2G/K_v) |α p - P0|   (von Mises of effective stress, uniaxial strain)
  const terzaghiPoint = (zNorm: number, T: number) => {
    let pSeries = 0.0;
    let uSeries = 0.0;
    for (const M of Ms) {
      const expTerm = Math.exp(-(M * M) * T);
      pSeries += (2.0 / M) * Math.sin(M * zNorm) * expTerm;
      uSeries += (2.0 / (M * M)) * Math.cos(M * zNorm) * expTerm;
    }
    const p = Math.max(0, p0 * pSeries);
    const uz = (P0 * H * (1.0 - zNorm) - alpha * p0 * H * uSeries) / K_v;
    const vmv = ((2.0 * G) / K_v) * Math.abs(alpha * p - P0);
    return { p, uz, vmv };
  };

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

    // Per-node fields — uniform in x,y (confined consolidation is 1-D in z).
    const disp: number[] = [];
    const pres: number[] = [];
    const vm: number[] = [];

    for (let pi = 0; pi < numPoints; pi++) {
      const zNorm = H > 0 ? vertices[pi * 3 + 2] / H : 0.0;
      const r = terzaghiPoint(zNorm, T);
      disp.push(parseFloat(r.uz.toFixed(10)));
      pres.push(parseFloat(r.p.toFixed(4)));
      vm.push(parseFloat(r.vmv.toFixed(4)));
    }

    displacementSteps.push(disp);
    pressureSteps.push(pres);
    vonMisesSteps.push(vm);

    // Probe line through the depth (x,y at the column centre)
    const probeDisp: number[] = [];
    const probePres: number[] = [];
    const probeVm: number[] = [];
    for (const z of zProbe) {
      const zN = H > 0 ? z / H : 0.0;
      const r = terzaghiPoint(zN, T);
      probeDisp.push(parseFloat(r.uz.toFixed(10)));
      probePres.push(parseFloat(r.p.toFixed(4)));
      probeVm.push(parseFloat(r.vmv.toFixed(4)));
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
      edges,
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
