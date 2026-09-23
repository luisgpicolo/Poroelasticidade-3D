import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import { solverStore } from "../../../solver/_solver-store";
import { analyticalSimulation } from "@/lib/analytical-simulation";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sim = store.get(id);
  if (!sim) return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  if (sim.status === "running")
    return NextResponse.json({ detail: "Simulation is already running" }, { status: 409 });
  const started = new Date().toISOString();
  try {
    store.set(id, { ...sim, status: "running", started_at: started });
    const result = await analyticalSimulation(sim);
    if (result.status !== "completed") throw new Error("Computation did not finish");
    solverStore.setResults(id, result);
    const completed = new Date().toISOString();
    store.set(id, { ...sim, status: "completed", progress: 100,
      current_step: sim.solver_settings?.time_steps, started_at: started,
      completed_at: completed, updated_at: completed,
      solver_settings: { ...sim.solver_settings, mesh_elements: result.mesh.elements?.length } });
    return NextResponse.json({ simulation_id: id, status: "completed", solver_type: result.solver_type });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Computation failed";
    store.set(id, { ...sim, status: "failed", error_message: detail });
    return NextResponse.json({ detail }, { status: 422 });
  }
}
