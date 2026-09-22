import { NextResponse } from "next/server";

/**
 * /api/v1/optimization/evolutionary — NSGA-II evolutionary optimization.
 *
 * Not reachable from this project. The route used to proxy
 * `/api/v1/analytics/optimization/evolutionary`, a path the FastAPI backend
 * does not expose, so the call could only 404 before falling through to the
 * message below. We do NOT fabricate a Pareto front.
 */

const NOT_HERE = {
  status: "not_implemented",
  message:
    "There is no NSGA-II endpoint in this project. Use /api/v1/optimization, which returns a Pareto front from the deterministic optimizer, or from the backend when one is configured.",
};

export async function POST() {
  return NextResponse.json(NOT_HERE, { status: 501 });
}

export async function GET() {
  return NextResponse.json(NOT_HERE, { status: 501 });
}
