import { NextRequest, NextResponse } from "next/server";
import { publicCatalogue, rememberVisitorRun } from "./_visitor-runs";
import { normalizeBackendSimulation } from "@/lib/backend-simulation";
import { ensureBoundaryConditions } from "@/lib/boundary-conditions";
import { DEFAULT_GEOMETRY_TYPE } from "@/lib/geometry-type";
import { type Simulation } from "@/types/simulation";

export const dynamic = "force-dynamic";

/** GET /api/v1/simulations — list all simulations (backend + local store) */
export async function GET() {
  // Try backend first
  const backendUrl = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || null;
  if (backendUrl) {
    try {
      const resp = await fetch(`${backendUrl}/api/v1/simulations/`, {
        headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "true" },
        cache: "no-store",
      });
      if (resp.ok) {
        const data = await resp.json();
        // EVERY item the backend hands over is normalized here, once, at the
        // edge: `normalizeBackendSimulation` maps the CRUD `config` block and
        // the solver listing's six scalars onto the shape the interface reads.
        // Before it, those items went into the list — and into `localStorage`
        // — without `geometry_type`, `material_properties` or
        // `solver_settings`, which is what crashed `/dashboard` and the result
        // page opened from a direct URL. It also folds in
        // `normalizeSimulationStatus`: the CRUD endpoints serialise the DOMAIN
        // enum (`PENDING`, `MESHING`, `CANCELLED`), not the API one.
        const backendItems: Simulation[] = [];
        for (const item of (data.items || []) as unknown[]) {
          const simulation = normalizeBackendSimulation(item);
          if (simulation) backendItems.push(simulation);
        }

        // Also get completed FEniCSx solver runs from Redis
        try {
          const solverResp = await fetch(`${backendUrl}/api/v1/solver/list`, {
            headers: { "ngrok-skip-browser-warning": "true" },
            cache: "no-store",
          });
          if (solverResp.ok) {
            const solverData = await solverResp.json();
            if (Array.isArray(solverData)) {
              for (const item of solverData as unknown[]) {
                const simulation = normalizeBackendSimulation(item);
                if (simulation) backendItems.push(simulation);
              }
            }
          }
        } catch { /* solver list not available */ }

        // Merge with the public catalogue (reference examples as fallback).
        // Execuções de visitantes NÃO entram: ver `_visitor-runs.ts`.
        const allIds = new Set(backendItems.map((s) => s.id));
        for (const local of publicCatalogue()) {
          if (!allIds.has(local.id)) backendItems.push(local);
        }

        // A run whose `created_at` the backend could not resolve sorts last
        // instead of poisoning the comparison with NaN.
        return NextResponse.json(backendItems.sort((a, b) => instant(b) - instant(a)));
      }
    } catch { /* fall through */ }
  }

  // Fallback: the public catalogue only. A resposta é a mesma em qualquer
  // instância serverless — o que torna a contagem do Dashboard estável — e
  // nunca expõe a execução de outro visitante.
  const simulations = publicCatalogue().sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  return NextResponse.json(simulations);
}

/** Sortable instant of a record; `-Infinity` when it declares no usable date. */
function instant(simulation: Simulation): number {
  const value = new Date(simulation.created_at).getTime();
  return Number.isFinite(value) ? value : -Infinity;
}

/** Create a configuration; completion is recorded only after computation. */
export async function POST(request: NextRequest) {
  let body;
  try { body = await request.json(); }
  catch { return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 }); }
  if (!body?.material_properties || !body?.solver_settings || !body?.geometry_parameters)
    return NextResponse.json({ detail: "Material, solver and geometry parameters are required" }, { status: 422 });
  const now = new Date().toISOString();
  const simulation: Simulation = {
    id: crypto.randomUUID(),
    name: body.name ?? "Untitled simulation",
    description: body.description ?? "",
    status: "pending", progress: 0, current_step: 0,
    total_steps: body.solver_settings.time_steps,
    geometry_type: body.geometry_type ?? DEFAULT_GEOMETRY_TYPE,
    geometry_parameters: body.geometry_parameters,
    material_properties: body.material_properties,
    // NEW-2: o registro guardado nunca fica sem condições de contorno. Sem
    // elas, a mesma simulação que esta rota cria seria recusada pelo backend e
    // pela física analítica logo depois — um registro que só falha adiante.
    boundary_conditions: ensureBoundaryConditions(
      body.boundary_conditions,
      body.solver_settings?.load_magnitude,
    ),
    solver_settings: body.solver_settings,
    created_at: now, updated_at: now,
  };
  rememberVisitorRun(simulation.id, simulation);
  return NextResponse.json(simulation, { status: 201 });
}
