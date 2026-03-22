import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../_backend-proxy";
import { solverStore } from "../../_solver-store";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: simId } = await params;

  // ── Try backend proxy first ─────────────────────────────────────────────
  const backendResp = await proxyToBackend(`/api/v1/simulations/${simId}/results`);

  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // ── No backend — use in-memory store ────────────────────────────────────
  if (!solverStore.hasResults(simId)) {
    // Check if simulation is still running
    const progress = solverStore.getProgress(simId);
    if (progress) {
      return NextResponse.json(
        {
          simulation_id: simId,
          status: progress.status || "running",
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

  try {
    const results = solverStore.getResults(simId);
    return NextResponse.json(results);
  } catch {
    return NextResponse.json(
      {
        simulation_id: simId,
        status: "error",
        error: "Failed to read results",
      },
      { status: 500 },
    );
  }
}
