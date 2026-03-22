import { NextRequest, NextResponse } from "next/server";
import { solverStore } from "../_solver-store";

/**
 * POST /api/v1/solver/stop
 * Stops a running simulation by setting a stop signal in memory.
 */
export async function POST(request: NextRequest) {
  try {
    const { simulation_id } = await request.json();
    if (!simulation_id) {
      return NextResponse.json(
        { error: "simulation_id required" },
        { status: 400 },
      );
    }

    solverStore.requestStop(simulation_id);

    return NextResponse.json({ status: "stop_requested", simulation_id });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
