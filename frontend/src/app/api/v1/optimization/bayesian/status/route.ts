import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/v1/optimization/bayesian/status — not reachable in this project.
 * No fabricated progress, and no proxy to
 * `/api/v1/optimization/bayesian/status`, which the FastAPI backend does not
 * expose. Progress of the real study is at /api/v1/optimization/status.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "bo";

  return NextResponse.json(
    {
      status: "not_implemented",
      run_id: runId,
      message:
        "There is no BoTorch/Ax run to report in this project. Poll /api/v1/optimization/status for the Optuna study instead.",
    },
    { status: 501 },
  );
}
