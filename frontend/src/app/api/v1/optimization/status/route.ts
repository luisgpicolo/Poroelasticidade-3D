import { NextResponse } from "next/server";
import { optimizationStore } from "../_optimization-store";

/**
 * GET /api/v1/optimization/status
 *   Returns the current progress of the Bayesian optimization.
 *   Reads from the in-memory optimization store.
 */

export async function GET() {
  // If final results exist and no progress data, optimization is complete
  if (optimizationStore.hasResults() && !optimizationStore.getProgress()) {
    return NextResponse.json({
      status: "completed",
      progress: 100,
      message:
        "Optimization completed. Fetch GET /api/v1/optimization for results.",
    });
  }

  // Read progress from store
  const progress = optimizationStore.getProgress();
  if (progress) {
    return NextResponse.json(progress);
  }

  // Nothing exists yet
  return NextResponse.json({
    status: "idle",
    progress: 0,
    message: "No optimization has been started.",
  });
}
