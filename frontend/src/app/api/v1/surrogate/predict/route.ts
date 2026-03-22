import { NextRequest, NextResponse } from "next/server";

/**
 * POST /api/v1/surrogate/predict
 *   Receives parameters {k, E, alpha, phi, nu} and returns an analytical
 *   prediction based on Terzaghi consolidation theory.
 *   (No Python needed — runs entirely in-memory on Vercel.)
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

    // Analytical prediction using Terzaghi consolidation parameters
    const G = E / (2.0 * (1.0 + nu));
    const K_dr = E / (3.0 * (1.0 - 2.0 * nu));
    const K_f = 2.2e9;
    const K_s = 36.0e9;
    const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s);
    const S_e = (alpha * alpha) / K_dr + 1.0 / M_biot;
    const cv = k / (1e-3 * S_e); // assume mu_f = 1e-3
    const mv = 1.0 / (K_dr + (4.0 * G) / 3.0);

    const P0 = 1e6;
    const H = 1.0;
    const maxSettlement = mv * P0 * H;

    // Predict consolidation at t = 10s
    const T = (cv * 10.0) / (H * H);
    const nFourier = 20;
    let U = 1.0;
    for (let n = 0; n < nFourier; n++) {
      const M = ((2 * n + 1) * Math.PI) / 2.0;
      U -= (2.0 / (M * M)) * Math.exp(-M * M * T);
    }

    return NextResponse.json({
      status: "ok",
      cv,
      mv,
      max_settlement: maxSettlement,
      consolidation_ratio: U,
      settlement_at_10s: maxSettlement * U,
      parameters: { k, E, alpha, phi, nu },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Prediction failed";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
