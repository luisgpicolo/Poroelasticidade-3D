import { NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * GET /api/v1/optimization/status
 *   Progress of the optimization. Without a backend it is computed
 *   deterministically and synchronously, so status is immediately "completed".
 */

export async function GET() {
  const data = await proxyJson("/api/v1/analytics/optimization/status");
  if (data) return NextResponse.json(data);

  return NextResponse.json({
    status: "completed",
    progress: 100,
    message: "Deterministic optimization completed.",
  });
}
