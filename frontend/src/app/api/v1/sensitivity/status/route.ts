import { NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * GET /api/v1/sensitivity/status
 *   Progress of the Sobol analysis. Without a backend the analysis is computed
 *   deterministically and synchronously, so status is immediately "completed".
 */

export async function GET() {
  const data = await proxyJson("/api/v1/analytics/sensitivity/status");
  if (data) return NextResponse.json(data);

  return NextResponse.json({
    status: "completed",
    progress: 100,
    message: "Análise de sensibilidade de Sobol concluída.",
  });
}
