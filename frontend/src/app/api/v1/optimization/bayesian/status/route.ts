import { NextRequest, NextResponse } from "next/server";
import { proxyJson } from "../../../solver/_backend-proxy";

/**
 * GET /api/v1/optimization/bayesian/status — requires the Python backend.
 * No backend → honest "requires backend" state (no fabricated progress).
 */

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "bo";

  const data = await proxyJson(`/api/v1/optimization/bayesian/status?run_id=${runId}`);
  if (data) return NextResponse.json(data);

  return NextResponse.json(
    {
      status: "requires_backend",
      run_id: runId,
      message: "Bayesian optimization (BoTorch) requires the Python backend.",
    },
    { status: 503 },
  );
}
