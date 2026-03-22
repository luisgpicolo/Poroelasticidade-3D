import { NextRequest, NextResponse } from "next/server";
import { solverStore } from "../_solver-store";
import type { SolverResults } from "../_solver-store";

/**
 * POST /api/v1/solver/run
 *
 * Runs the Terzaghi analytical solver entirely in-memory (no filesystem, no Python).
 * Works on Vercel serverless functions.
 */
export async function POST(request: NextRequest) {
  try {
    const config = await request.json();
    const simId = `fem-${Date.now()}`;

    // Run the solver synchronously (analytical solution is fast)
    runTerzaghiSolver(config, simId);

    return NextResponse.json({
      simulation_id: simId,
      status: "running",
      message:
        "Simulation started. Poll /api/v1/solver/status/{id} for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error running solver";
    return NextResponse.json(
      { error: message, status: "error" },
      { status: 500 },
    );
  }
}

function runTerzaghiSolver(config: Record<string, unknown>, simId: string) {
  const tStart = performance.now();

  // ── Extract parameters ──────────────────────────────────────────────
  const geo = (config.geometry || {}) as Record<string, number>;
  const Lx = geo.length ?? 1.0;
  const Ly = geo.width ?? 1.0;
  const Lz = geo.height ?? 1.0;

  const mat = (config.material || {}) as Record<string, number>;
  const E = mat.young_modulus ?? 14.4e9;
  const nu = mat.poisson_ratio ?? 0.2;
  const k = mat.permeability ?? 190e-15;
  const alpha = mat.biot_coefficient ?? 0.79;
  const phi = mat.porosity ?? 0.21;
  const mu_f = mat.fluid_viscosity ?? 1e-3;

  const solverCfg = (config.solver || {}) as Record<string, number>;
  const totalTime = solverCfg.total_time ?? 10.0;
  const numSteps = solverCfg.time_steps ?? 100;
  const P0 = (config.load_magnitude as number) ?? 1e6;

  const elementType = (config.element_type as string) ?? "tet4";

  // ── Derived parameters ──────────────────────────────────────────────
  const G = E / (2.0 * (1.0 + nu));
  const K_dr = E / (3.0 * (1.0 - 2.0 * nu));
  const K_f = 2.2e9;
  const K_s = 36.0e9;
  const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s);
  const S_e = (alpha * alpha) / K_dr + 1.0 / M_biot;
  const cv = k / (mu_f * S_e);
  const mv = 1.0 / (K_dr + (4.0 * G) / 3.0);
  const H = Lz;

  // ── Grid resolution per element type ────────────────────────────────
  const nPerSide: Record<string, number> = {
    tet4: 5,
    tet10: 4,
    hex8: 5,
    hex27: 4,
  };
  const n = nPerSide[elementType] ?? 5;
  const nx = n,
    ny = n,
    nz = n;

  // ── Generate vertices ───────────────────────────────────────────────
  const vertices: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        vertices.push((ix / nx) * Lx, (iy / ny) * Ly, (iz / nz) * Lz);
      }
    }
  }
  const numPoints = (nx + 1) * (ny + 1) * (nz + 1);

  // ── Generate surface cells (triangles for visualisation) ────────────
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

  // ── Time stepping ───────────────────────────────────────────────────
  const dt = totalTime / numSteps;
  const timeSteps: number[] = [];
  for (let i = 0; i <= numSteps; i++) {
    timeSteps.push(parseFloat((i * dt).toFixed(8)));
  }

  // ── Fourier series terms ────────────────────────────────────────────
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
  const probeTimesteps: Array<{
    time: number;
    step: number;
    displacement_z: number[];
    pressure: number[];
    von_mises: number[];
  }> = [];

  for (let si = 0; si < timeSteps.length; si++) {
    const t = timeSteps[si];

    // Check for stop signal
    if (solverStore.isStopRequested(simId)) {
      solverStore.clearStop(simId);
      break;
    }

    const T = H > 0 ? (cv * t) / (H * H) : 0.0;

    // Consolidation ratio
    let U = 1.0;
    for (const M of Ms) {
      U -= (2.0 / (M * M)) * Math.exp(-M * M * T);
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
        const expTerm = Math.exp(-M * M * T);
        pVal += (2.0 / M) * Math.sin(M * zNorm) * expTerm;
        dpdz += (2.0 / H) * Math.cos(M * zNorm) * expTerm;
      }
      pVal *= P0;
      dpdz *= P0;

      const maxSettlement = mv * P0 * H;
      const uZ = maxSettlement * (1.0 - zNorm) * U;

      const vmVal =
        Math.abs(dpdz) * 0.5 +
        2e5 * U * (1.0 - zNorm) * (1.0 - 0.5 * (1.0 - zNorm));

      disp.push(parseFloat(uZ.toFixed(10)));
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
      let pVal = 0.0;
      let dpdzP = 0.0;
      for (const M of Ms) {
        const expTerm = Math.exp(-M * M * T);
        pVal += (2.0 / M) * Math.sin(M * zN) * expTerm;
        dpdzP += (2.0 / H) * Math.cos(M * zN) * expTerm;
      }
      pVal *= P0;
      dpdzP *= P0;
      const uZ = mv * P0 * H * (1.0 - zN) * U;
      const vmVal =
        Math.abs(dpdzP) * 0.5 +
        2e5 * U * (1.0 - zN) * (1.0 - 0.5 * (1.0 - zN));
      probeDisp.push(parseFloat(uZ.toFixed(10)));
      probePres.push(parseFloat(pVal.toFixed(4)));
      probeVm.push(parseFloat(vmVal.toFixed(4)));
    }

    probeTimesteps.push({
      time: t,
      step: si,
      displacement_z: probeDisp,
      pressure: probePres,
      von_mises: probeVm,
    });

    // Update progress in memory
    const elapsed = parseFloat(
      ((performance.now() - tStart) / 1000).toFixed(2),
    );
    solverStore.setProgress(simId, {
      status: "running",
      step: si,
      total_steps: numSteps,
      time: t,
      progress: parseFloat(((si / numSteps) * 100).toFixed(1)),
      elapsed,
      solver_type: "analytical_terzaghi",
      element_type: elementType,
    });
  }

  // ── Final results ───────────────────────────────────────────────────
  const elapsed = parseFloat(
    ((performance.now() - tStart) / 1000).toFixed(2),
  );

  const results: SolverResults = {
    simulation_id: simId,
    solver_type: "analytical_terzaghi",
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
      Lx,
      Ly,
    },
  };

  solverStore.setResults(simId, results);
  solverStore.setProgress(simId, {
    status: "completed",
    step: numSteps,
    total_steps: numSteps,
    time: timeSteps[timeSteps.length - 1],
    progress: 100,
    elapsed,
    solver_type: "analytical_terzaghi",
    element_type: elementType,
  });
}
