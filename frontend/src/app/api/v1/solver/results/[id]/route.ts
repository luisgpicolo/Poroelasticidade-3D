import { NextRequest, NextResponse } from "next/server";
import { solverStore } from "../../_solver-store";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: simId } = await params;

  const results = solverStore.getResults(simId);
  if (results) {
    return NextResponse.json(results);
  }

  // Check if simulation is still running
  const progress = solverStore.getProgress(simId);
  if (progress) {
    return NextResponse.json(
      {
        simulation_id: simId,
        status: progress.status,
        progress: progress.progress || 0,
        error: "Results not ready yet. Simulation is still running.",
      },
      { status: 202 },
    );
  }

  return NextResponse.json(
    { simulation_id: simId, status: "not_found", error: "Simulation not found" },
    { status: 404 },
  );
}
