import { NextResponse } from "next/server";
import { store } from "@/app/api/_store";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/simulations/[id]/mesh
 * Returns a demo mesh with time-varying scalar field data for 3D timeline visualization.
 * Generates a cube mesh (5x5x5 grid = 216 points) with displacement, pressure,
 * and von Mises stress fields that evolve over ~20 time steps.
 *
 * Response shape:
 *   vertices: number[]          — flat [x,y,z, x,y,z, ...]
 *   cells:    number[]          — flat triangle connectivity with size prefix
 *   time_steps: number[]        — e.g. [0.0, 0.5, 1.0, ...]
 *   fields: {
 *     displacement: number[][]  — fields[field][stepIdx][pointIdx]
 *     pressure:     number[][]
 *     von_mises:    number[][]
 *   }
 */
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const simulation = store.get(id);

  if (!simulation) {
    return NextResponse.json(
      { detail: "Simulation not found" },
      { status: 404 },
    );
  }

  // --- Geometry dimensions ---------------------------------------------------
  const geo = simulation.geometry_parameters ?? {
    length: 1,
    width: 1,
    height: 1,
  };
  const lx = geo.length ?? geo.outer_radius ?? 1;
  const ly = geo.width ?? 1;
  const lz = geo.height ?? 1;

  // --- Time discretisation ---------------------------------------------------
  const solver = simulation.solver_settings ?? {
    total_time: 1.0,
    time_steps: 100,
  };
  const totalTime = Math.max(solver.total_time ?? 1.0, 1e-12);
  const numDemoSteps = 20; // keep payload small
  const dt = totalTime / numDemoSteps;
  const timeSteps: number[] = [];
  for (let s = 0; s <= numDemoSteps; s++) {
    timeSteps.push(parseFloat((s * dt).toFixed(6)));
  }

  // --- Structured grid — resolution based on mesh_elements setting -----------
  const meshElements = solver.mesh_elements ?? 1000;
  const nodesPerSide = Math.max(3, Math.min(12, Math.round(Math.cbrt(meshElements))));
  const nx = nodesPerSide,
    ny = nodesPerSide,
    nz = nodesPerSide;
  const vertices: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        vertices.push((ix / nx) * lx, (iy / ny) * ly, (iz / nz) * lz);
      }
    }
  }
  const numPoints = (nx + 1) * (ny + 1) * (nz + 1); // 216

  // --- Surface triangulation (only outer faces) ------------------------------
  const cells: number[] = [];
  const idx = (ix: number, iy: number, iz: number) =>
    iz * (ny + 1) * (nx + 1) + iy * (nx + 1) + ix;

  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        // Bottom face (iz === 0)
        if (iz === 0) {
          cells.push(
            3,
            idx(ix, iy, 0),
            idx(ix + 1, iy, 0),
            idx(ix + 1, iy + 1, 0),
          );
          cells.push(
            3,
            idx(ix, iy, 0),
            idx(ix + 1, iy + 1, 0),
            idx(ix, iy + 1, 0),
          );
        }
        // Top face (iz === nz - 1)
        if (iz === nz - 1) {
          cells.push(
            3,
            idx(ix, iy, nz),
            idx(ix + 1, iy + 1, nz),
            idx(ix + 1, iy, nz),
          );
          cells.push(
            3,
            idx(ix, iy, nz),
            idx(ix, iy + 1, nz),
            idx(ix + 1, iy + 1, nz),
          );
        }
        // Front face (iy === 0)
        if (iy === 0) {
          cells.push(
            3,
            idx(ix, 0, iz),
            idx(ix + 1, 0, iz),
            idx(ix + 1, 0, iz + 1),
          );
          cells.push(
            3,
            idx(ix, 0, iz),
            idx(ix + 1, 0, iz + 1),
            idx(ix, 0, iz + 1),
          );
        }
        // Back face (iy === ny - 1)
        if (iy === ny - 1) {
          cells.push(
            3,
            idx(ix, ny, iz),
            idx(ix + 1, ny, iz + 1),
            idx(ix + 1, ny, iz),
          );
          cells.push(
            3,
            idx(ix, ny, iz),
            idx(ix, ny, iz + 1),
            idx(ix + 1, ny, iz + 1),
          );
        }
        // Left face (ix === 0)
        if (ix === 0) {
          cells.push(
            3,
            idx(0, iy, iz),
            idx(0, iy + 1, iz + 1),
            idx(0, iy + 1, iz),
          );
          cells.push(
            3,
            idx(0, iy, iz),
            idx(0, iy, iz + 1),
            idx(0, iy + 1, iz + 1),
          );
        }
        // Right face (ix === nx - 1)
        if (ix === nx - 1) {
          cells.push(
            3,
            idx(nx, iy, iz),
            idx(nx, iy + 1, iz),
            idx(nx, iy + 1, iz + 1),
          );
          cells.push(
            3,
            idx(nx, iy, iz),
            idx(nx, iy + 1, iz + 1),
            idx(nx, iy, iz + 1),
          );
        }
      }
    }
  }

  // --- Time-varying scalar fields --------------------------------------------
  //
  // Physical model (Terzaghi 1D consolidation analogy extended to 3D):
  //   cv = coefficient of consolidation (normalised to 1 for the demo)
  //   T  = cv * t / H^2   (dimensionless time factor)
  //
  // Pressure:  p(z, t) = p0 * sum_n [ (2/M) sin(M z/H) exp(-M^2 T) ]
  //            Approximated with first 4 Fourier terms.
  //            Radial decay from centre adds lateral variation.
  //
  // Displacement: u(z, t) = integral of strain ~ mv * (p0 - p) * z
  //               Grows from 0 toward steady-state settlement.
  //
  // Von Mises:  sigma_vm ~ |dp/dz| proxy, peaks where pressure gradient is
  //             steepest and evolves as the front moves.
  // -------------------------------------------------------------------------

  const p0 = 1e6; // initial uniform excess pore pressure (Pa)
  const safeLz = Math.max(lz, 1e-12);
  const safeLx = Math.max(lx, 1e-12);
  const H = safeLz; // drainage path length

  // Calibrate cv so that the dimensionless time T reaches ~2.0 at the final
  // timestep.  T_final = cv * totalTime / H^2  =>  cv = T_final * H^2 / totalTime.
  // T_final ≈ 2.0 gives ~95 % consolidation, spreading the evolution across
  // the full set of demo timesteps instead of collapsing it into the first few.
  const T_final = 2.0;
  const cv = (T_final * H * H) / totalTime;

  const maxSettlement = 0.01 * safeLz; // max surface settlement

  // Fourier coefficients for Terzaghi series (first 4 terms)
  const fourierTerms = 4;
  const Ms: number[] = [];
  for (let n = 0; n < fourierTerms; n++) {
    Ms.push(((2 * n + 1) * Math.PI) / 2);
  }

  const displacementSteps: number[][] = [];
  const pressureSteps: number[][] = [];
  const vonMisesSteps: number[][] = [];

  for (let si = 0; si < timeSteps.length; si++) {
    const t = timeSteps[si];
    const T = (cv * t) / (H * H); // time factor

    const dispArr: number[] = new Array(numPoints);
    const presArr: number[] = new Array(numPoints);
    const vmsArr: number[] = new Array(numPoints);

    for (let pi = 0; pi < numPoints; pi++) {
      const x = vertices[pi * 3];
      const y = vertices[pi * 3 + 1];
      const z = vertices[pi * 3 + 2];

      const zNorm = H > 0 ? z / H : 0; // 0 at bottom (impermeable), 1 at top (drained)

      // --- Pore pressure (Terzaghi series + radial decay) ---
      let pSeries = 0;
      let dpdzSeries = 0; // derivative for stress calculation
      for (let n = 0; n < fourierTerms; n++) {
        const M = Ms[n];
        const expTerm = Math.exp(-M * M * T);
        const sinTerm = Math.sin(M * zNorm);
        const cosTerm = Math.cos(M * zNorm);
        pSeries += (2 / M) * sinTerm * expTerm;
        dpdzSeries += (2 / H) * cosTerm * expTerm; // dp/dz contribution
      }

      // Lateral variation: pressure slightly higher at centre
      const cx = safeLx / 2,
        cy = Math.max(ly, 1e-12) / 2;
      const diag = Math.sqrt(cx ** 2 + cy ** 2);
      const rNorm = diag > 0
        ? Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / diag
        : 0;
      const lateralFactor = 1.0 - 0.3 * rNorm; // 1.0 at centre, 0.7 at corners

      const pressure = Math.max(0, p0 * pSeries * lateralFactor);

      // --- Displacement (settlement grows as pressure dissipates) ---
      // Average degree of consolidation at this depth
      let uDegree = 0;
      for (let n = 0; n < fourierTerms; n++) {
        const M = Ms[n];
        uDegree += (2 / (M * M)) * Math.exp(-M * M * T);
      }
      const consolidationRatio = 1 - uDegree; // 0 at t=0, ~1 at t->inf
      // Displacement increases linearly with z (top settles more)
      const disp =
        maxSettlement *
        zNorm *
        consolidationRatio *
        (1 + 0.15 * Math.sin((Math.PI * x) / safeLx));

      // --- Von Mises stress (proxy from pressure gradient magnitude) ---
      const dpdzMag = Math.abs(p0 * dpdzSeries * lateralFactor);
      // Add a base deviatoric stress from settlement that grows over time
      const deviatoricBase =
        2e5 * consolidationRatio * zNorm * (1 - 0.5 * zNorm);
      const vonMises = dpdzMag * 0.5 + deviatoricBase;

      dispArr[pi] = parseFloat(disp.toFixed(8));
      presArr[pi] = parseFloat(pressure.toFixed(2));
      vmsArr[pi] = parseFloat(vonMises.toFixed(2));
    }

    displacementSteps.push(dispArr);
    pressureSteps.push(presArr);
    vonMisesSteps.push(vmsArr);
  }

  return NextResponse.json({
    vertices,
    cells,
    time_steps: timeSteps,
    fields: {
      displacement: displacementSteps,
      pressure: pressureSteps,
      von_mises: vonMisesSteps,
    },
  });
}
