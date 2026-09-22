import { NextResponse } from "next/server";

/**
 * /api/v1/timeseries/sarimax — SARIMAX analysis.
 *
 * Not available in this project: no service implements it. This route used to
 * proxy `/api/v1/timeseries/sarimax` on the FastAPI backend, a path that does
 * not exist there. We do NOT fabricate a forecast, AIC/BIC, Ljung-Box or
 * ACF/PACF; the deployed page uses the real analytical curve at
 * /api/v1/timeseries/[id] instead.
 */

const NOT_IMPLEMENTED = {
  status: "not_implemented",
  message:
    "SARIMAX analysis is not implemented in this project — neither the browser nor the FastAPI backend provides it. Use the analytical forecast at /api/v1/timeseries/{id}.",
};

export async function GET() {
  return NextResponse.json(NOT_IMPLEMENTED, { status: 501 });
}

export async function POST() {
  return NextResponse.json(NOT_IMPLEMENTED, { status: 501 });
}
