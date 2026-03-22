import { NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import path from "path";

/**
 * GET /api/v1/optimization/status
 *   Returns the current progress of the Bayesian optimization.
 *   Reads from optimization_progress.json written by the Python script.
 */

export async function GET() {
  const resultsDir = path.join(
    process.cwd(),
    "..",
    "backend",
    "solver",
    "results"
  );
  const progressFile = path.join(resultsDir, "optimization_progress.json");
  const resultsFile = path.join(resultsDir, "optimization_results.json");

  // If final results exist and no progress file, analysis is complete
  if (existsSync(resultsFile) && !existsSync(progressFile)) {
    return NextResponse.json({
      status: "completed",
      progress: 100,
      message:
        "Optimization completed. Fetch GET /api/v1/optimization for results.",
    });
  }

  // Read progress file
  if (existsSync(progressFile)) {
    try {
      const data = JSON.parse(readFileSync(progressFile, "utf-8"));
      return NextResponse.json(data);
    } catch {
      return NextResponse.json({
        status: "running",
        progress: 0,
        message: "Progress file is being written...",
      });
    }
  }

  // Nothing exists yet
  return NextResponse.json({
    status: "idle",
    progress: 0,
    message: "No optimization has been started.",
  });
}
