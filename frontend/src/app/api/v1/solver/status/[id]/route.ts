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

  const progressPath = path.join(resultsDir, `${simId}_progress.json`);
  const resultsPath = path.join(resultsDir, `${simId}.json`);

  // Check if the final results file exists (simulation completed)
  if (existsSync(resultsPath)) {
    try {
      const results = JSON.parse(readFileSync(resultsPath, "utf-8"));
      return NextResponse.json({
        simulation_id: simId,
        status: "completed",
        solver_type: results.solver_type || "unknown",
        element_type: results.element_type || "unknown",
        progress: 100,
        total_steps: results.mesh?.time_steps?.length
          ? results.mesh.time_steps.length - 1
          : 0,
        step: results.mesh?.time_steps?.length
          ? results.mesh.time_steps.length - 1
          : 0,
      });
    } catch {
      return NextResponse.json(
        { simulation_id: simId, status: "error", error: "Failed to read results" },
        { status: 500 }
      );
    }
  }

  // Check if a progress file exists (simulation running)
  if (existsSync(progressPath)) {
    try {
      const progress = JSON.parse(readFileSync(progressPath, "utf-8"));
      return NextResponse.json({
        simulation_id: simId,
        status: progress.status || "running",
        solver_type: progress.solver_type || "unknown",
        element_type: progress.element_type || "unknown",
        progress: progress.progress || 0,
        step: progress.step || 0,
        total_steps: progress.total_steps || 0,
        time: progress.time || 0,
        elapsed: progress.elapsed || 0,
      });
    } catch {
      return NextResponse.json({
        simulation_id: simId,
        status: "running",
        progress: 0,
        message: "Progress file being written...",
      });
    }
  }

  // Neither file exists — simulation may still be starting up
  const configPath = path.join(
    process.cwd(),
    "..",
    "backend",
    "solver",
    "configs",
    `${simId}.json`
  );

  if (existsSync(configPath)) {
    return NextResponse.json({
      simulation_id: simId,
      status: "starting",
      progress: 0,
      message: "Solver is initializing...",
    });
  }

  return NextResponse.json(
    { simulation_id: simId, status: "not_found", error: "Simulation not found" },
    { status: 404 }
  );
}
