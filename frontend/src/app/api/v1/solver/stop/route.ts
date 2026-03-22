import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../_backend-proxy";
import { solverStore } from "../_solver-store";

/**
 * POST /api/v1/solver/stop
 * Stops a running simulation.
 * When backend is available, proxies the request.
 * Otherwise sets a stop flag in the in-memory store.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { simulation_id } = body;

    if (!simulation_id) {
      return NextResponse.json(
        { error: "simulation_id required" },
        { status: 400 },
      );
    }

    // ── Try backend proxy first ───────────────────────────────────────────
    const backendResp = await proxyToBackend(
      `/api/v1/simulations/${simulation_id}/cancel`,
      {
        method: "POST",
        body: JSON.stringify({ simulation_id }),
      },
    );

    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // ── No backend — set stop flag in memory ──────────────────────────────
    solverStore.requestStop(simulation_id);

    return NextResponse.json({ status: "stop_requested", simulation_id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
