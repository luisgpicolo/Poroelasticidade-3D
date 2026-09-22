import { NextResponse } from "next/server";

/**
 * GET /api/v1/timeseries/lstm/status — not available in this project.
 * No fabricated progress, and no proxy to `/api/v1/timeseries/lstm/status`,
 * which does not exist on the FastAPI backend.
 */
export async function GET() {
  return NextResponse.json(
    {
      status: "not_implemented",
      message:
        "LSTM forecasting is not implemented in this project, so there is no training run to report. Use the analytical forecast at /api/v1/timeseries/{id}.",
    },
    { status: 501 },
  );
}
