import { NextResponse } from "next/server";

/**
 * GET /api/v1/health
 *   Reports real health. With a backend configured, proxies its health probe.
 *   Otherwise this is the serverless deployment (no FEM backend): report the
 *   analytical mode honestly — no fabricated "demo" version or process uptime.
 *
 *   The probe lives at `/api/v1/health`, not `/health`: FastAPI mounts the
 *   health router under `API_V1_PREFIX` (backend/src/api/main.py). Asking for
 *   `/health` always got a 404, so this route silently fell through to the
 *   analytical answer and the dashboard reported `backend: false` while the
 *   FEM stack was up.
 */
export async function GET() {
  const backendUrl =
    process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || null;

  if (backendUrl) {
    try {
      const resp = await fetch(`${backendUrl}/api/v1/health`, {
        headers: { "ngrok-skip-browser-warning": "true" },
        cache: "no-store",
      });
      if (resp.ok) {
        const data = await resp.json();
        // The backend answers { status, version, uptime }. Keep those fields
        // and say which stack answered, so callers can tell a real FEM backend
        // from the in-browser analytical mode.
        return NextResponse.json(
          { ...data, mode: "fem", backend: true },
          { status: resp.status },
        );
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
