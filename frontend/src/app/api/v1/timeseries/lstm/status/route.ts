import { NextRequest, NextResponse } from "next/server";
import { proxyJson } from "../../../solver/_backend-proxy";

/**
 * GET /api/v1/timeseries/lstm/status — requires the Python backend.
 * No backend → honest "requires backend" state (no fabricated progress).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") ?? "";
  const data = await proxyJson(`/api/v1/timeseries/lstm/status?id=${id}`);
  if (data) return NextResponse.json(data);
  return NextResponse.json(
    {
      status: "requires_backend",
      message: "LSTM forecasting requires the Python backend (PyTorch).",
    },
    { status: 503 },
  );
}
