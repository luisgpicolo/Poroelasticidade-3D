import { NextRequest, NextResponse } from "next/server";
import { proxyJson } from "../../../solver/_backend-proxy";

/**
 * GET /api/v1/optimization/evolutionary/status — requires the Python backend.
 * No backend → honest "requires backend" state (no fabricated progress).
 */

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "evo";

  const data = await proxyJson(`/api/v1/optimization/evolutionary/status?run_id=${runId}`);
  if (data) return NextResponse.json(data);

  return NextResponse.json(
    {
      status: "requires_backend",
      run_id: runId,
      message: "Evolutionary optimization (NSGA-II) requires the Python backend.",
    },
    { status: 503 },
  );
}
