import { NextRequest, NextResponse } from "next/server";
import { writeFileSync, existsSync } from "fs";
import path from "path";

/**
 * POST /api/v1/solver/stop
 * Stops a running simulation by writing a stop signal file.
 * The Python solver checks for this file every step and exits gracefully.
 */
export async function POST(request: NextRequest) {
  try {
    const { simulation_id } = await request.json();
    if (!simulation_id) {
      return NextResponse.json({ error: "simulation_id required" }, { status: 400 });
    }

    const resultsDir = path.join(process.cwd(), "..", "backend", "solver", "results");
    const stopFile = path.join(resultsDir, `${simulation_id}_stop`);

    writeFileSync(stopFile, "stop");

    return NextResponse.json({ status: "stop_requested", simulation_id });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}
