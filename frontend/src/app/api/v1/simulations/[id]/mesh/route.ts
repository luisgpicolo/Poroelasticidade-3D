import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import { solverStore } from "@/app/api/v1/solver/_solver-store";
import type { Simulation } from "@/types/simulation";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/simulations/[id]/mesh
 * Returns a demo mesh with time-varying scalar field data for 3D timeline visualization.
 * Generates a cube mesh (5x5x5 grid = 216 points) with displacement, pressure,
 * and von Mises stress fields that evolve over ~20 time steps.
 *
 * Also serves solver results when the id starts with "fem-" (solver-generated).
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
/**
 * POST /api/v1/simulations/[id]/mesh
 * Two modes:
 * 1. If body has `vertices` + `cells` → caches pre-computed mesh data
 * 2. If body has `simulation` → generates mesh using those params (solves
 *    the Vercel serverless cold-start problem where GET's in-memory store
 *    is empty and falls back to hardcoded defaults)
 */
export async function POST(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  try {
    const body = await request.json();

    // Mode 1: Pre-computed mesh data (from solver page)
    if (body && body.vertices && body.cells) {
      solverStore.setResults(id, { mesh: body });
      return NextResponse.json({ ok: true });
    }

    // Mode 2: Simulation params → generate mesh with user's actual parameters
    if (body && body.simulation) {
      // Temporarily put the simulation in the store so the GET handler picks it up
      const sim = body.simulation as Simulation;
      store.set(id, sim);
      // Now delegate to the GET handler logic by generating inline
      // (we can't call GET from POST, so redirect the client to GET)
      return NextResponse.json({ ok: true, use_get: true });
    }

    return NextResponse.json({ error: "Invalid mesh data" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Failed to parse body" }, { status: 400 });
  }
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  let simulation = store.get(id);

  if (!simulation) {
    // Check for solver results in the in-memory store
    const solverResults = solverStore.getResults(id);
    if (solverResults) {
      const mesh = solverResults.mesh || {};
      return NextResponse.json({
        vertices: mesh.vertices || [],
        cells: mesh.cells || [],
        edges: mesh.edges || [],
        time_steps: mesh.time_steps || [],
        fields: mesh.fields || {},
      });
    }

    // On Vercel serverless, the in-memory store from POST may not be
    // available on a different instance handling GET.  Rather than 404,
    // generate mesh data with sensible defaults so the 3D viewer still
    // works after page refresh.
    simulation = {
      id,
      name: "Simulation",
      status: "completed",
      geometry_type: "cube",
      geometry_parameters: { length: 1, width: 1, height: 1 },
      material_properties: {
        young_modulus: 14.4e9,
        poisson_ratio: 0.2,
        permeability: 190e-15,
        biot_coefficient: 0.79,
        porosity: 0.21,
        fluid_viscosity: 1e-3,
      },
      solver_settings: {
        time_steps: 100,
        total_time: 10,
        convergence_tolerance: 1e-6,
        solver_type: "direct",
        mesh_elements: 1000,
      },
      created_at: new Date().toISOString(),
    };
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
  const solverSteps = solver.time_steps ?? 100;
  // Use the actual number of solver steps, but cap at 200 for payload size
  const numOutputSteps = Math.min(solverSteps, 200);
  const dt = totalTime / numOutputSteps;
  const timeSteps: number[] = [];
  for (let s = 0; s <= numOutputSteps; s++) {
    timeSteps.push(parseFloat((s * dt).toFixed(8)));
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
  // Physical model: Drained consolidation of a porous rock cube saturated
  // with fluid (Terzaghi 1D consolidation).
  //
  // Boundary conditions (from _store.ts):
  //   BOTTOM (z=0): compressive traction sigma_zz = -1 MPa, DRAINED (p=0)
  //   TOP    (z=H): FIXED displacement (u=0), IMPERMEABLE (dp/dn=0)
  //   LATERAL:      SEALED (no flux), constrained normal displacement
  //
  // Pressure dissipates from the bottom upward (base is the drainage face).
  // The top is fixed, so settlement occurs downward — maximum at z=0.
  //
  // Terzaghi series (drainage at z=0, impermeable at z=H):
  //   p(z,t) = p0 * sum [ (2/M_n) * sin(M_n * z/H) * exp(-M_n^2 * T) ]
  //   M_n = (2n+1)*pi/2,  T = cv*t/H^2
  //
  //   Verification:
  //     p(0,t) = 0                          (drained: sin(0)=0)
  //     dp/dz(H,t) = 0                      (impermeable: cos(M_n)=0)
  //
  // Displacement (fixed at top z=H, settles at bottom z=0):
  //   u_z(z,t) = maxSettlement * ((H-z)/H) * U(t) * lateralModulation
  //   U(t) = 1 - sum [ (2/M^2) * exp(-M^2*T) ]   (consolidation ratio)
  //
  // Von Mises: proxy from |dp/dz| + deviatoric stress
  // -------------------------------------------------------------------------

  // --- Material properties (from user input) ---------------------------------
  const mat = simulation.material_properties ?? {};
  const E = mat.young_modulus ?? 14.4e9;
  const nu = mat.poisson_ratio ?? 0.2;
  const k_perm = mat.permeability ?? 190e-15;
  const alpha = mat.biot_coefficient ?? 0.79;
  const phi = mat.porosity ?? 0.21;
  const mu_f = mat.fluid_viscosity ?? 1e-3;

  // --- Derived poroelastic parameters (Biot theory) -------------------------
  const G = E / (2.0 * (1.0 + nu));
  const K_dr = E / (3.0 * (1.0 - 2.0 * nu));
  const K_f = 2.2e9;   // fluid bulk modulus (water)
  const K_s = 36.0e9;  // solid grain bulk modulus (quartz)
  const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s);
  const S_e = (alpha * alpha) / K_dr + 1.0 / M_biot;
  const cv = k_perm / (mu_f * S_e); // coefficient of consolidation
  const mv = 1.0 / (K_dr + (4.0 * G) / 3.0); // coefficient of volume change

  const p0 = 1e6; // initial uniform excess pore pressure (Pa) = 1 MPa
  const safeLz = Math.max(lz, 1e-12);
  const safeLx = Math.max(lx, 1e-12);
  const safeLy = Math.max(ly, 1e-12);
  const H = safeLz; // drainage path length = cube height

  const maxSettlement = mv * p0 * H; // settlement depends on material compressibility

  // Fourier coefficients for Terzaghi series (20 terms for accuracy)
  const fourierTerms = 20;
  const Ms: number[] = [];
  for (let n = 0; n < fourierTerms; n++) {
    Ms.push(((2 * n + 1) * Math.PI) / 2);
  }

  // Lateral variation parameters (pressure slightly higher at centre)
  const cx = safeLx / 2;
  const cy = safeLy / 2;
  const diag = Math.sqrt(cx ** 2 + cy ** 2);

  const displacementSteps: number[][] = [];
  const pressureSteps: number[][] = [];
  const vonMisesSteps: number[][] = [];

  for (let si = 0; si < timeSteps.length; si++) {
    const t = timeSteps[si];
    const T = (cv * t) / (H * H); // dimensionless time factor

    const dispArr: number[] = new Array(numPoints);
    const presArr: number[] = new Array(numPoints);
    const vmsArr: number[] = new Array(numPoints);

    // Consolidation ratio U(T) — global, used for displacement
    // U = 1 - sum [ (2/M^2) * exp(-M^2*T) ]
    let uSum = 0;
    for (let n = 0; n < fourierTerms; n++) {
      const M = Ms[n];
      uSum += (2 / (M * M)) * Math.exp(-M * M * T);
    }
    const consolidationRatio = 1 - uSum; // 0 at t=0, ~1 at t->inf

    for (let pi = 0; pi < numPoints; pi++) {
      const x = vertices[pi * 3];
      const y = vertices[pi * 3 + 1];
      const z = vertices[pi * 3 + 2];

      const zNorm = z / H; // 0 at bottom (drained), 1 at top (impermeable)

      // --- Pore pressure (Terzaghi, drainage at z=0) ---
      // p(z,t) = p0 * sum [ (2/M_n) * sin(M_n * z/H) * exp(-M_n^2*T) ]
      // At z=0 (base, drained): sin(0) = 0  ->  p = 0  (correct BC)
      // At z=H (top, impermeable): cos(M_n) = 0  ->  dp/dz = 0  (correct BC)
      // Pressure is highest near the top (farthest from drain) and dissipates
      // over time as the drainage front moves upward from z=0.
      let pSeries = 0;
      let dpdzSeries = 0; // dp/dz for von Mises calculation
      for (let n = 0; n < fourierTerms; n++) {
        const M = Ms[n];
        const expTerm = Math.exp(-M * M * T);
        pSeries += (2 / M) * Math.sin(M * zNorm) * expTerm;
        // dp/dz = p0 * sum [ (2/H) * M * cos(M*z/H) * exp(-M^2*T) ]
        //       = p0 * sum [ (2/H) * cos(M*z/H) * exp(-M^2*T) ]
        dpdzSeries += (2 / H) * Math.cos(M * zNorm) * expTerm;
      }

      // Lateral variation: pressure slightly higher at centre of cross-section
      const rNorm = diag > 0
        ? Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / diag
        : 0;
      const lateralFactor = 1.0 - 0.3 * rNorm; // 1.0 at centre, 0.7 at corners

      const pressure = Math.max(0, p0 * pSeries * lateralFactor);

      // --- Displacement (top fixed at z=H, settlement at z=0) ---
      // u_z(z,t) = maxSettlement * ((H-z)/H) * U(t) * lateralModulation
      // u_z = 0 at z=H (fixed), maximum at z=0 (settling downward)
      const zFromTop = 1 - zNorm; // 1 at bottom (z=0), 0 at top (z=H)
      const lateralModulation = 1 + 0.15 * Math.sin((Math.PI * x) / safeLx);
      const disp = maxSettlement * zFromTop * consolidationRatio * lateralModulation;

      // --- Von Mises stress (proxy from |dp/dz| + deviatoric) ---
      const dpdzMag = Math.abs(p0 * dpdzSeries * lateralFactor);
      // Base deviatoric stress from confinement and settlement
      // Scale with G (shear modulus) so von Mises varies with material
      const deviatoricBase =
        (G * mv * p0) * consolidationRatio * zFromTop * (1 - 0.5 * zFromTop);
      const vonMises = dpdzMag * 0.5 + deviatoricBase;

      // Sanitize against NaN/Infinity (defensive)
      dispArr[pi] = isFinite(disp) ? parseFloat(disp.toFixed(8)) : 0;
      presArr[pi] = isFinite(pressure) ? parseFloat(pressure.toFixed(2)) : 0;
      vmsArr[pi] = isFinite(vonMises) ? parseFloat(vonMises.toFixed(2)) : 0;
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
