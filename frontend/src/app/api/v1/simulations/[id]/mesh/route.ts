import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import { solverStore } from "@/app/api/v1/solver/_solver-store";
import { computeTerzaghiAnalytical, type ReservoirStructure } from "@/lib/terzaghi-solver";
import type { Simulation } from "@/types/simulation";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/v1/simulations/[id]/mesh
 * Two modes:
 * 1. If body has `vertices` + `cells` → caches pre-computed mesh data.
 * 2. If body has `simulation` → stores the params so GET generates the mesh
 *    with the user's actual parameters (Vercel serverless cold-start problem).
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
      const sim = body.simulation as Simulation;
      store.set(id, sim);
      return NextResponse.json({ ok: true, use_get: true });
    }

    return NextResponse.json({ error: "Invalid mesh data" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Failed to parse body" }, { status: 400 });
  }
}

/**
 * GET /api/v1/simulations/[id]/mesh
 * Returns mesh + time-varying scalar fields for the 3D viewer.
 *
 * Source of truth:
 *  - solver results cached in the in-memory store (id starting with "fem-"), else
 *  - generated with `computeTerzaghiAnalytical` — the SAME confined-consolidation
 *    solver the solver page uses — so this fallback matches it exactly (physically
 *    faithful: 1-D in z, uniform in x,y; no fabricated lateral variation).
 *
 * NOTE: the client (`apiClient.getSimulationMesh`) prefers the localStorage mesh,
 * so this route is only hit when that cache is absent (e.g. a shared link).
 */
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  let simulation = store.get(id);

  if (!simulation) {
    // Solver-generated results cached in the in-memory store.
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

    // On Vercel serverless the store from POST may live on another instance.
    // Rather than 404, generate a mesh with sensible defaults.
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

  // Generate the mesh + fields with the same analytical solver as the solver
  // page, so the offline fallback is physically faithful to the FEM problem.
  const geo = simulation.geometry_parameters ?? { length: 1, width: 1, height: 1 };
  const mat = simulation.material_properties ?? {};
  const solver = simulation.solver_settings ?? {};
  // The element type comes from the user's selection (stored on the
  // simulation). It MUST be honoured so hex/tet render correctly — never
  // hardcode it (that made every run look like hex boxes).
  const elementType =
    (solver as { element_type?: string }).element_type ?? "hex8";
  const loadMagnitude =
    (solver as { load_magnitude?: number }).load_magnitude ?? 1e6;

  // Real-reservoir presets persist their structural shape on the simulation;
  // pass it through so the regenerated mesh matches the original geometry.
  const structure = (geo as { structure?: ReservoirStructure }).structure;

  const result = await computeTerzaghiAnalytical({
    geometry: {
      length: geo.length ?? geo.outer_radius ?? 1,
      width: geo.width ?? 1,
      height: geo.height ?? 1,
    },
    ...(structure ? { structure } : {}),
    material: {
      young_modulus: mat.young_modulus,
      poisson_ratio: mat.poisson_ratio,
      permeability: mat.permeability,
      biot_coefficient: mat.biot_coefficient,
      porosity: mat.porosity,
      fluid_viscosity: mat.fluid_viscosity,
    },
    solver: {
      total_time: solver.total_time,
      time_steps: solver.time_steps,
    },
    load_magnitude: loadMagnitude,
    element_type: elementType,
  });

  return NextResponse.json(result.mesh);
}
