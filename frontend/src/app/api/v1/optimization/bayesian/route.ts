import { NextResponse } from "next/server";

/**
 * /api/v1/optimization/bayesian — BoTorch/Ax Bayesian optimization.
 *
 * Not reachable from this project. The route used to proxy
 * `/api/v1/analytics/optimization/bayesian`, a path the FastAPI backend does
 * not expose (its routers publish `/analytics/optimization`,
 * `/analytics/optimization/run`, `/results` and `/status` only), so the call
 * could only 404 before falling through to the message below. The dead
 * round-trip is gone; the answer names the route that really runs a
 * Bayesian (Optuna) study.
 */

const NOT_HERE = {
  status: "not_implemented",
  message:
    "There is no BoTorch/Ax endpoint in this project. Run Bayesian (Optuna) optimization through /api/v1/optimization, which dispatches to the backend when one is configured.",
};

export async function POST() {
  return NextResponse.json(NOT_HERE, { status: 501 });
}

export async function GET() {
  return NextResponse.json(NOT_HERE, { status: 501 });
}
