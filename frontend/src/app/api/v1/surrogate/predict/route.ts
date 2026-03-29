import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";

/**
 * POST /api/v1/surrogate/predict
 *   Receives parameters {k, E, alpha, phi, nu}, returns prediction.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise returns a simple analytical estimate.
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

    // ── No backend — return analytical prediction ─────────────────────────
    // Simplified Terzaghi consolidation estimate
    const G = E / (2.0 * (1.0 + nu));
    const K_dr = E / (3.0 * (1.0 - 2.0 * nu));
    const K_f = 2.2e9;
    const K_s = 36.0e9;
    const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s);
    const S_e = (alpha * alpha) / K_dr + 1.0 / M_biot;
    const cv = k / (1e-3 * S_e); // mu_f = 1e-3
    const mv = 1.0 / (K_dr + (4.0 * G) / 3.0);
    const P0 = 1e6; // reference load
    const H = 1.0; // reference height

    // Consolidation at t=10s (dimensionless time T = cv*t/H^2)
    const T = (cv * 10.0) / (H * H);
    const nFourier = 20;
    let U = 1.0;
    for (let n = 0; n < nFourier; n++) {
      const M = ((2 * n + 1) * Math.PI) / 2.0;
      U -= (2.0 / (M * M)) * Math.exp(-(M * M) * T);
    }

    const maxSettlement = mv * P0 * H;
    const settlement = maxSettlement * U;

    // Return in the PredictionResult shape the frontend expects:
    // { status, input, predictions: Record<string, { values, uncertainty? }> }
    const values: Record<string, number> = {
      max_displacement: parseFloat(settlement.toFixed(10)),
      max_pressure: parseFloat((P0 * (1 - U)).toFixed(2)),
      consolidation_time: parseFloat((T > 0 ? (10.0 / T) * 0.848 : 0).toFixed(4)),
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
        "Prediction from TypeScript analytical model (surrogate model not available without backend).",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Prediction failed";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
