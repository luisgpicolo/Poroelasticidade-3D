import { NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * GET /api/v1/surrogate/status
 *   Progress of surrogate training. Without a backend the real results are
 *   already persisted, so status is immediately "completed" (no fake progress).
 */

export async function GET() {
  const data = await proxyJson("/api/v1/analytics/surrogates/status");
  if (data) return NextResponse.json(data);

  return NextResponse.json({
    status: "completed",
    progress: 100,
    message: "Measured results from pretrained models are available.",
  });
}
