import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../../solver/_backend-proxy";

/**
 * GET /api/v1/optimization/evolutionary/status — requires the Python backend.
 * No backend → honest "requires backend" state (no fabricated progress).
 */

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "evo";

  const backendResp = await proxyToBackend(
    `/api/v1/optimization/evolutionary/status?run_id=${runId}`,
  );
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  return NextResponse.json(
    {
      status: "requires_backend",
      run_id: runId,
      message: "A otimização evolutiva (NSGA-II) requer o backend Python.",
    },
    { status: 503 },
  );
}
