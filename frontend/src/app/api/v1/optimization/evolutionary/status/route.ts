import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/v1/optimization/evolutionary/status — not reachable in this project.
 * No fabricated progress, and no proxy to
 * `/api/v1/optimization/evolutionary/status`, which the FastAPI backend does
 * not expose.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "evo";

  return NextResponse.json(
    {
      status: "not_implemented",
      run_id: runId,
      message:
        "There is no NSGA-II run to report in this project. Poll /api/v1/optimization/status for the optimizer that this deployment actually runs.",
    },
    { status: 501 },
  );
}
