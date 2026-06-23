import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";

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
    "A otimização evolutiva (NSGA-II) requer o backend Python; indisponível nesta implantação. Use a otimização determinística em /api/v1/optimization.",
};

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const backendResp = await proxyToBackend("/api/v1/analytics/optimization/evolutionary", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}

export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/optimization/evolutionary");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}
