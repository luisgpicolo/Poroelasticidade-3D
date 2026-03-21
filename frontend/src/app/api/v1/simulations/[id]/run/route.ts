import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";

interface Params {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/simulations/[id]/run — start a simulation run */
export async function POST(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }

  if (sim.status === "running") {
    return NextResponse.json(
      { detail: "Simulation is already running" },
      { status: 409 }
    );
  }

  const now = new Date().toISOString();
  const taskId = crypto.randomUUID();

  // Set status to running
  store.set(id, {
    ...sim,
    status: "running",
    progress: 0,
    current_step: 0,
    started_at: now,
    updated_at: now,
    completed_at: undefined,
    error_message: undefined,
  });

  // Simulate progress — advance every 500ms until complete
  const totalSteps = sim.total_steps ?? sim.solver_settings.time_steps;
  const stepsPerTick = Math.max(1, Math.ceil(totalSteps / 10));

  const tick = () => {
    const current = store.get(id);
    if (!current || current.status !== "running") return;

    const nextStep = Math.min(
      (current.current_step ?? 0) + stepsPerTick,
      totalSteps
    );
    const progress = Math.round((nextStep / totalSteps) * 100);

    if (nextStep >= totalSteps) {
      store.set(id, {
        ...current,
        status: "completed",
        progress: 100,
        current_step: totalSteps,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    } else {
      store.set(id, {
        ...current,
        progress,
        current_step: nextStep,
        updated_at: new Date().toISOString(),
      });
      setTimeout(tick, 500);
    }
  };

  setTimeout(tick, 500);

  return NextResponse.json({ task_id: taskId });
}
