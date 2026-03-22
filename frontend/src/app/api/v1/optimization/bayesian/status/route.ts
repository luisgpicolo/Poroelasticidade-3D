import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs";

/**
 * GET /api/v1/optimization/bayesian/status?run_id=bo-123
 *   Returns the current progress of the BoTorch Bayesian optimization.
 *   Reads from the progress JSON file written by the Python process.
 */

const SOLVER_DIR = path.resolve(process.cwd(), "..", "backend", "solver");
const RESULTS_DIR = path.resolve(SOLVER_DIR, "results");

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "bo";

  const progressFile = path.join(RESULTS_DIR, `bayesian_progress_${runId}.json`);

  try {
    if (fs.existsSync(progressFile)) {
      const data = JSON.parse(fs.readFileSync(progressFile, "utf-8"));
      return NextResponse.json(data);
    }
  } catch {
    // ignore read errors
  }

  // Check if results exist (completed without progress file)
  const resultsFile = path.join(RESULTS_DIR, `bayesian_results_${runId}.json`);
  try {
    if (fs.existsSync(resultsFile)) {
      return NextResponse.json({
        status: "completed",
        progress: 100,
        run_id: runId,
        message: "Bayesian optimization completed. Fetch GET /api/v1/optimization/bayesian for results.",
      });
    }
  } catch {
    // ignore
  }

  return NextResponse.json({
    status: "idle",
    progress: 0,
    run_id: runId,
    message: "No Bayesian optimization has been started with this run_id.",
  });
}
