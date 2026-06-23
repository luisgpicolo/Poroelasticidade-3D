import { NextResponse } from "next/server";

/**
 * GET /api/v1/health
 *   Reports real health. With a backend configured, proxies its /health.
 *   Otherwise this is the serverless deployment (no FEM backend): report the
 *   analytical mode honestly — no fabricated "demo" version or process uptime.
 */
export async function GET() {
  const backendUrl =
    process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || null;

  if (backendUrl) {
    try {
      const resp = await fetch(`${backendUrl}/health`, {
        headers: { "ngrok-skip-browser-warning": "true" },
        cache: "no-store",
      });
      if (resp.ok) {
        return NextResponse.json(await resp.json(), { status: resp.status });
      }
    } catch {
      // backend unreachable — fall through to analytical mode
    }
  }

  return NextResponse.json({
    status: "ok",
    mode: "analytical",
    version: "0.1.0",
    backend: false,
  });
}
