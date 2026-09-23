import { analyticalSimulation } from "@/lib/analytical-simulation";
import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import { rememberVisitorRun } from "../../_visitor-runs";
import { solverStore } from "@/app/api/v1/solver/_solver-store";
import type { Simulation } from "@/types/simulation";
import { proxyJson } from "@/app/api/v1/_api-helpers";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Malha servida pelo backend FastAPI (Redis e, depois, MinIO).
 *
 * BE-R-03: a execução FEM guarda a geometria no servidor, mas o frontend só
 * sabia procurá-la no cache do navegador que a calculou — abrir a mesma
 * execução noutro lugar dava 404. `null` quando não há backend configurado,
 * ele está fora do ar, responde não-OK, ou devolve um bloco sem vértices.
 */
async function backendMesh(id: string): Promise<Record<string, unknown> | null> {
  const data = await proxyJson(
    `/api/v1/visualizations/simulations/${encodeURIComponent(id)}/mesh`,
  );
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const mesh = data as Record<string, unknown>;
  return Array.isArray(mesh.vertices) && mesh.vertices.length > 0 ? mesh : null;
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

    // Mode 2: Simulation params → generate mesh with user's actual parameters.
    // A execução fica num cache efêmero do servidor: responde por id (link
    // compartilhado), mas nunca entra na listagem pública nem substitui um
    // exemplo de referência. Ver `../../_visitor-runs.ts`.
    if (body && body.simulation) {
      const sim = body.simulation as Simulation;
      if (!rememberVisitorRun(id, sim)) {
        return NextResponse.json(
          { error: "This identifier belongs to a built-in reference example and cannot be overwritten." },
          { status: 409 },
        );
      }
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

  if (solverStore.getResults(id)?.mesh || !simulation) {
    // Solver-generated results cached in the in-memory store.
    const solverResults = solverStore.getResults(id);
    if (solverResults) {
      const mesh = solverResults.mesh || {};
      return NextResponse.json({
        vertices: mesh.vertices || [],
        cells: mesh.cells || [],
        edges: mesh.edges || [],
        element_type: mesh.element_type,
        elements: mesh.elements,
        node_indices: mesh.node_indices,
        time_steps: mesh.time_steps || [],
        fields: mesh.fields || {},
      analytical_frames: mesh.analytical_frames,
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
    const fromBackend = await backendMesh(id);
    if (fromBackend) return NextResponse.json(fromBackend);

    return NextResponse.json(
      {
        error: "This simulation is not registered on this server instance",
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
      { error: "This simulation has no geometry on record", reason: "missing_geometry" },
      { status: 422 },
    );
  }
  if (simulation.solver_settings?.solver_type?.startsWith("fenicsx")) {
    // A FEM run is not reproducible in the browser, but the backend keeps the
    // geometry it computed (Redis, then MinIO). Ask it before giving up.
    const fromBackend = await backendMesh(id);
    if (fromBackend) return NextResponse.json(fromBackend);
    return NextResponse.json(
      {
        error:
          "FEM mesh results are not available on this instance. Start the FEniCSx backend, or re-run this case with the analytical solver.",
        reason: "fem_mesh_unavailable",
      },
      { status: 404 },
    );
  }
  if(simulation.status !== "completed") return NextResponse.json({error:"Simulation has no completed result"},{status:409});
  try {
    const result=await analyticalSimulation(simulation);
    return NextResponse.json(result.mesh);
  } catch (error) {
    // FE-A-02: o `catch` mudo trocava QUALQUER recusa por "no supported
    // reservoir dimensions" — inclusive a recusa por `geometry_type`, que era o
    // defeito real e ficava escondido atrás de uma mensagem sobre dimensões.
    return NextResponse.json({
      reason:"missing_geometry",
      error: error instanceof Error ? error.message : "Simulation has no supported reservoir dimensions",
    },{status:422});
  }
}
