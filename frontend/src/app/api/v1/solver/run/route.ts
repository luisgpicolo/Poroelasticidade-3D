import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../_backend-proxy";
import { solverStore, runTerzaghiAnalytical } from "../_solver-store";

export async function POST(request: NextRequest) {
  try {
    const config = await request.json();
    const simId = `fem-${Date.now()}`;

    // ── Try backend proxy first ─────────────────────────────────────────
    const backendResp = await proxyToBackend("/api/v1/simulations", {
      method: "POST",
      body: JSON.stringify(config),
    });

    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // ── No backend — run TypeScript analytical solver ───────────────────
    solverStore.setProgress(simId, {
      status: "starting",
      step: 0,
      total_steps: config.solver?.time_steps ?? 100,
      time: 0,
      progress: 0,
      elapsed: 0,
      solver_type: "analytical_terzaghi",
      element_type: config.element_type ?? "tet4",
    });

    // Fire and forget — progress is polled via /status/{id}
    runTerzaghiAnalytical(config, simId).catch((err) => {
      solverStore.setProgress(simId, {
        status: "error",
        progress: 0,
        message: err instanceof Error ? err.message : "Solver failed",
      });
    });

    return NextResponse.json({
      simulation_id: simId,
      status: "running",
      message: "Simulation started. Poll /api/v1/solver/status/{id} for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error spawning solver";
    return NextResponse.json(
      { error: message, status: "error" },
      { status: 500 },
    );
  }
}
