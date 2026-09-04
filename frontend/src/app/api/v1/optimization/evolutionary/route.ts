import { NextRequest, NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * /api/v1/optimization/evolutionary — NSGA-II evolutionary optimization.
 *
 * Requires the Python backend (pymoo/DEAP). With no backend we do NOT fabricate
 * a Pareto front; we return an honest "requires backend" state. (The deployed UI
 * uses the deterministic optimizer at /api/v1/optimization instead.)
 */

const REQUIRES_BACKEND = {
  status: "requires_backend",
  message:
    "Evolutionary optimization (NSGA-II) requires the Python backend, which is unavailable in this deployment. Use deterministic optimization at /api/v1/optimization.",
};

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const data = await proxyJson("/api/v1/analytics/optimization/evolutionary", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}

export async function GET() {
  const data = await proxyJson("/api/v1/analytics/optimization/evolutionary");
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}
