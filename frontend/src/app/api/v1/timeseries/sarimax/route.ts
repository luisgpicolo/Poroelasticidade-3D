import { NextRequest, NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * /api/v1/timeseries/sarimax — SARIMAX analysis.
 *
 * Requires the Python backend (statsmodels). Without it we do NOT fabricate a
 * forecast, AIC/BIC, Ljung-Box or ACF/PACF; we return an honest "requires
 * backend" state. (The deployed page uses the real analytical curve at
 * /api/v1/timeseries/[id] instead.)
 */

const REQUIRES_BACKEND = {
  status: "requires_backend",
  message:
    "SARIMAX analysis requires the Python backend (statsmodels), which is unavailable in this deployment.",
};

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") ?? "";
  const data = await proxyJson(`/api/v1/timeseries/sarimax?id=${id}`);
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const data = await proxyJson("/api/v1/timeseries/sarimax", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}
