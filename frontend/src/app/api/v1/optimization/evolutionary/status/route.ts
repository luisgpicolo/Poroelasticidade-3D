import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs";

/**
 * GET /api/v1/optimization/evolutionary/status?run_id=evo-123
 *   Returns the current progress of the NSGA-II evolutionary optimization.
 *   Reads from the progress JSON file written by the Python process.
 */

const SOLVER_DIR = path.resolve(process.cwd(), "..", "backend", "solver");
const RESULTS_DIR = path.resolve(SOLVER_DIR, "results");

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "evo";

  const progressFile = path.join(RESULTS_DIR, `evolutionary_progress_${runId}.json`);

  try {
    if (fs.existsSync(progressFile)) {
      const data = JSON.parse(fs.readFileSync(progressFile, "utf-8"));
      return NextResponse.json(data);
    }
  } catch {
    // ignore read errors
  }

  // Check if results exist (completed without progress file)
  const resultsFile = path.join(RESULTS_DIR, `evolutionary_results_${runId}.json`);
  try {
    if (fs.existsSync(resultsFile)) {
      return NextResponse.json({
        status: "completed",
        progress: 100,
        run_id: runId,
        message: "NSGA-II optimization completed. Fetch GET /api/v1/optimization/evolutionary for results.",
      });
    }
  } catch {
    // ignore
  }

  return NextResponse.json({
    status: "idle",
    progress: 0,
    run_id: runId,
    message: "No evolutionary optimization has been started with this run_id.",
  });
}
