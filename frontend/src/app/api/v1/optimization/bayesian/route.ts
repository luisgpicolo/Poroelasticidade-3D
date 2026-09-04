import { NextRequest, NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * /api/v1/optimization/bayesian — BoTorch Bayesian optimization.
 *
 * This requires the Python backend (BoTorch/Ax). With no backend we do NOT
 * fabricate a run; we return an honest "requires backend" state. (The deployed
 * UI uses the deterministic optimizer at /api/v1/optimization instead.)
 */

const REQUIRES_BACKEND = {
  status: "requires_backend",
  message:
    "Bayesian optimization (BoTorch) requires the Python backend, which is unavailable in this deployment. Use deterministic optimization at /api/v1/optimization.",
};

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const data = await proxyJson("/api/v1/analytics/optimization/bayesian", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}

export async function GET() {
  const data = await proxyJson("/api/v1/analytics/optimization/bayesian");
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}
