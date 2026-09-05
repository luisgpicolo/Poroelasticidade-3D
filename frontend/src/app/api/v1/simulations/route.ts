import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";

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
        const backendItems = (data.items || []).map((s: Record<string, unknown>) => ({
          ...s,
          status: (s.status as string || "").toLowerCase(),
        }));

        // Also get completed FEniCSx solver runs from Redis
        try {
          const solverResp = await fetch(`${backendUrl}/api/v1/solver/list`, {
            headers: { "ngrok-skip-browser-warning": "true" },
            cache: "no-store",
          });
          if (solverResp.ok) {
            const solverData = await solverResp.json();
            if (Array.isArray(solverData)) {
              backendItems.push(...solverData);
            }
          }
        } catch { /* solver list not available */ }

        // Merge with local store (demo sims as fallback)
        const localSims = Array.from(store.values());
        const allIds = new Set(backendItems.map((s: Record<string, unknown>) => s.id));
        for (const local of localSims) {
          if (!allIds.has(local.id)) backendItems.push(local);
        }

        return NextResponse.json(
          backendItems.sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
            new Date(b.created_at as string).getTime() - new Date(a.created_at as string).getTime()
          )
        );
      }
    } catch { /* fall through */ }
  }

  // Fallback to in-memory store
  const simulations = Array.from(store.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  return NextResponse.json(simulations);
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
    geometry_type: body.geometry_type ?? "cube",
    geometry_parameters: body.geometry_parameters,
    material_properties: body.material_properties,
    boundary_conditions: body.boundary_conditions,
    solver_settings: body.solver_settings,
    created_at: now, updated_at: now,
  };
  store.set(simulation.id, simulation);
  return NextResponse.json(simulation, { status: 201 });
}
