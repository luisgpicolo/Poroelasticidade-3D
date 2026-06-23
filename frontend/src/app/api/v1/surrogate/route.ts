import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../solver/_backend-proxy";
import surrogateResults from "@/lib/model-results/surrogate_results.json";

/**
 * GET  /api/v1/surrogate  — returns the surrogate training results.
 * POST /api/v1/surrogate  — (re)loads results; real training needs the backend.
 *
 * When BACKEND_URL is set, proxies to FastAPI. Otherwise (e.g. on Vercel) it
 * serves the REAL persisted results from data/models/surrogate_results.json
 * (bundled at frontend/src/lib/model-results/). No fabricated/random data: the
 * classical scikit-learn surrogates (GP/MLP/RF) genuinely perform poorly here
 * (R² ≤ ~0,12, several negative) — reported honestly. Training NEW models needs
 * the Python backend, so POST does not simulate a run.
 */

// ── GET: return the real surrogate results ──────────────────────────────────
export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/surrogates");
  if (backendResp) {
    try {
      const data = await backendResp.json();
      if (data.models && Object.keys(data.models).length > 0) {
        return NextResponse.json({ ...data, status: "ok" }, { status: 200 });
      }
    } catch {
      // ngrok/HTML — fall through to the real persisted results
    }
  }
  return NextResponse.json({ status: "ok", ...surrogateResults });
}

// ── POST: real models are pre-trained; training new ones needs the backend ──
export async function POST(_request: NextRequest) {
  try {
    const backendResp = await proxyToBackend("/api/v1/analytics/surrogates/train", {
      method: "POST",
      body: "{}",
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }
    return NextResponse.json({
      status: "completed",
      message:
        "Modelos substitutos pré-treinados (resultados reais já disponíveis). O treinamento de novos modelos requer o backend Python (scikit-learn).",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro desconhecido";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
