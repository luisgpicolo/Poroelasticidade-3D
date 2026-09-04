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
  const simulation = store.get(id);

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

    // Sem registro NESTA instancia. Antes, aqui se fabricava uma simulacao
    // "completed" de 1x1x1 m e devolvia a malha dela com HTTP 200 — um cubo
    // indistinguivel de resultado real (foi o "cubo" que o dono viu nos
    // reservatorios reais). A motivacao original era legitima (na Vercel o
    // POST e o GET podem cair em lambdas diferentes), mas a resposta certa
    // e dizer a verdade: 404 com o motivo. O cliente (`resolveMesh`) ja
    // tenta cache e regeneracao pela receita ANTES de chegar aqui, entao
    // nada que existia deixa de funcionar — so deixa de aparecer dado inventado.
    return NextResponse.json(
      {
        error: "Simulacao nao encontrada nesta instancia",
        reason: "not_found_on_this_instance",
      hint: "Regenerate the mesh in the browser from the saved run configuration (recipe).",
      },
      { status: 404 },
    );
  }

  // Generate the mesh + fields with the same analytical solver as the solver
  // page, so the offline fallback is physically faithful to the FEM problem.
  // Simulacao registrada mas SEM geometria nao vira cubo unitario em silencio:
  // falta de dado de entrada e 422, nao um resultado.
  if (!simulation.geometry_parameters) {
    return NextResponse.json(
      { error: "Simulacao sem geometria registrada", reason: "missing_geometry" },
      { status: 422 },
    );
  }
  const geo = simulation.geometry_parameters;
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
