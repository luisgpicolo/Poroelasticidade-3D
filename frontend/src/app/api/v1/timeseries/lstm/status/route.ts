import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../../solver/_backend-proxy";

/**
 * GET /api/v1/timeseries/lstm/status — requires the Python backend.
 * No backend → honest "requires backend" state (no fabricated progress).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id") ?? "";
  const backendResp = await proxyToBackend(`/api/v1/timeseries/lstm/status?id=${id}`);
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }
  return NextResponse.json(
    {
      status: "requires_backend",
      message: "A previsão por LSTM requer o backend Python (PyTorch).",
    },
    { status: 503 },
  );
}
