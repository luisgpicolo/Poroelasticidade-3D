import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";

/** GET /api/v1/simulations — list all simulations */
export async function GET() {
  const simulations = Array.from(store.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  return NextResponse.json(simulations);
}

/** POST /api/v1/simulations — create a new simulation */
export async function POST(request: NextRequest) {
  const body = await request.json();

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const simulation: Simulation = {
    id,
    name: body.name ?? "Untitled Simulation",
    description: body.description,
    status: "pending",
    progress: 0,
    current_step: 0,
    total_steps: body.solver_settings?.time_steps ?? 100,
    geometry_type: body.geometry_type ?? "cube",
    geometry_parameters: body.geometry_parameters ?? { length: 1.0, width: 1.0, height: 1.0 },
    material_properties: body.material_properties ?? {
      young_modulus: 1e9,
      poisson_ratio: 0.3,
      permeability: 1e-12,
      biot_coefficient: 1.0,
      porosity: 0.3,
      fluid_viscosity: 1e-3,
    },
    boundary_conditions: body.boundary_conditions ?? { displacement: [], pressure: [] },
    solver_settings: body.solver_settings ?? {
      time_steps: 100,
      total_time: 1.0,
      convergence_tolerance: 1e-6,
      solver_type: "direct",
      mesh_elements: 1000,
    },
    created_at: now,
    updated_at: now,
  };

  store.set(id, simulation);

  return NextResponse.json(simulation, { status: 201 });
}
