import { NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";

/**
 * GET /api/v1/optimization/status
 *   Progress of the optimization. Without a backend it is computed
 *   deterministically and synchronously, so status is immediately "completed".
 */

export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/optimization/status");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  return NextResponse.json({
    status: "completed",
    progress: 100,
    message: "Otimização determinística concluída.",
  });
}
