import { NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";

/**
 * GET /api/v1/surrogate/status
 *   Progress of surrogate training. Without a backend the real results are
 *   already persisted, so status is immediately "completed" (no fake progress).
 */

export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/surrogates/status");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  return NextResponse.json({
    status: "completed",
    progress: 100,
    message: "Resultados reais pré-treinados disponíveis.",
  });
}
