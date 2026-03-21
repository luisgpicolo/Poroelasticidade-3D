import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import path from "path";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: simId } = await params;
  const resultsDir = path.join(
    process.cwd(),
    "..",
    "backend",
    "solver",
    "results"
  );
  const resultsPath = path.join(resultsDir, `${simId}.json`);

  if (!existsSync(resultsPath)) {
    // Check if there is a progress file (simulation still running)
    const progressPath = path.join(resultsDir, `${simId}_progress.json`);
    if (existsSync(progressPath)) {
      try {
        const progress = JSON.parse(readFileSync(progressPath, "utf-8"));
        return NextResponse.json(
          {
            simulation_id: simId,
            status: progress.status || "running",
            progress: progress.progress || 0,
            error: "Results not ready yet. Simulation is still running.",
          },
          { status: 202 }
        );
      } catch {
        return NextResponse.json(
          {
            simulation_id: simId,
            status: "running",
            error: "Results not ready yet.",
          },
          { status: 202 }
        );
      }
    }

    return NextResponse.json(
      { simulation_id: simId, status: "not_found", error: "Simulation not found" },
      { status: 404 }
    );
  }

  try {
    const results = JSON.parse(readFileSync(resultsPath, "utf-8"));
    return NextResponse.json(results);
  } catch {
    return NextResponse.json(
      {
        simulation_id: simId,
        status: "error",
        error: "Failed to parse results file",
      },
      { status: 500 }
    );
  }
}
