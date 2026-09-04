import { NextRequest, NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * /api/v1/timeseries/lstm — LSTM forecasting.
 *
 * Requires the Python backend (PyTorch). With no backend we do NOT fabricate a
 * forecast or training metrics; we return an honest "requires backend" state.
 * (The deployed time-series page uses the real analytical curve at
 * /api/v1/timeseries/[id] instead.)
 */

const REQUIRES_BACKEND = {
  status: "requires_backend",
  message:
    "LSTM forecasting requires the Python backend (PyTorch), which is unavailable in this deployment.",
};

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") ?? "";
  const data = await proxyJson(`/api/v1/timeseries/lstm?id=${id}`);
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const data = await proxyJson("/api/v1/timeseries/lstm", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (data) return NextResponse.json(data);
  return NextResponse.json(REQUIRES_BACKEND, { status: 503 });
}
