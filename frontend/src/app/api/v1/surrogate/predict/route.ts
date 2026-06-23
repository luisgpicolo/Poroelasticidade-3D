import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { analyticalScalars } from "@/lib/analytical-metrics";

/**
 * POST /api/v1/surrogate/predict
 *   Receives parameters {k, E, alpha, phi, nu}, returns a prediction.
 *   When BACKEND_URL is set, proxies to FastAPI (real trained surrogates).
 *   Otherwise returns the REAL analytical Terzaghi physics (same closed-form
 *   the surrogates were trained against) — labelled honestly as analytical,
 *   since the scikit-learn surrogates cannot run in the browser.
 */

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { k, E, alpha, phi, nu } = body;

    if (k == null || E == null || alpha == null || phi == null || nu == null) {
      return NextResponse.json(
        {
          status: "error",
          message: "Missing required parameters: k, E, alpha, phi, nu",
        },
        { status: 400 },
      );
    }

    // ── Try backend proxy first ───────────────────────────────────────────
    const backendResp = await proxyToBackend("/api/v1/analytics/surrogates/predict", {
      method: "POST",
      body: JSON.stringify(body),
    });

    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // ── No backend — real analytical Terzaghi physics (closed-form) ───────
    // Same constants/derivation as terzaghi-solver.ts (single source of truth).
    const s = analyticalScalars({
      young_modulus: E,
      poisson_ratio: nu,
      permeability: k,
      biot_coefficient: alpha,
      porosity: phi,
    });

    const values: Record<string, number> = {
      max_displacement: parseFloat(s.max_displacement.toFixed(10)),
      max_pressure: parseFloat(s.max_pressure.toFixed(2)),
      consolidation_time: parseFloat(s.consolidation_time.toFixed(4)),
    };

    return NextResponse.json({
      status: "ok",
      input: { k, E, alpha, phi, nu },
      predictions: {
        analytical_terzaghi: {
          values,
        },
      },
      message:
        "Predição pela física analítica de Terzaghi (modelos surrogate de ML requerem o backend Python).",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Prediction failed";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
