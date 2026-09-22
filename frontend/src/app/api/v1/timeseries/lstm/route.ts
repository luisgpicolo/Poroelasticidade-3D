import { NextResponse } from "next/server";

/**
 * /api/v1/timeseries/lstm — LSTM forecasting.
 *
 * Not available in this project: no service implements it. This route used to
 * proxy `/api/v1/timeseries/lstm` on the FastAPI backend, a path that does not
 * exist there (grep for `lstm` in `backend/src` returns nothing), so every call
 * paid a round-trip that could only 404 before landing here anyway. We do NOT
 * fabricate a forecast or training metrics; the deployed time-series page uses
 * the real analytical curve at /api/v1/timeseries/[id] instead.
 */

const NOT_IMPLEMENTED = {
  status: "not_implemented",
  message:
    "LSTM forecasting is not implemented in this project — neither the browser nor the FastAPI backend provides it. Use the analytical forecast at /api/v1/timeseries/{id}.",
};

export async function GET() {
  return NextResponse.json(NOT_IMPLEMENTED, { status: 501 });
}

export async function POST() {
  return NextResponse.json(NOT_IMPLEMENTED, { status: 501 });
}
