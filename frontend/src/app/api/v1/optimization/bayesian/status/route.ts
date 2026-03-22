import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../../solver/_backend-proxy";

/**
 * GET /api/v1/optimization/bayesian/status?run_id=bo-123
 *   Returns the current progress of the BoTorch Bayesian optimization.
 */

const STORE_KEY = "__bayesian_optimization_store__" as const;

interface BayesianStore {
  activeRunId: string | null;
  progress: Record<string, unknown> | null;
  results: Record<string, unknown> | null;
}

function getStore(): BayesianStore {
  const g = globalThis as unknown as Record<string, BayesianStore>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = { activeRunId: null, progress: null, results: null };
  }
  return g[STORE_KEY];
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id") || "bo";

  // ── Try backend proxy first ─────────────────────────────────────────────
  const backendResp = await proxyToBackend(
    `/api/v1/optimization/bayesian/status?run_id=${runId}`,
  );
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // ── No backend — read from in-memory store ──────────────────────────────
  const store = getStore();

  if (store.progress) {
    return NextResponse.json(store.progress);
  }

  if (store.results) {
    return NextResponse.json({
      status: "completed",
      progress: 100,
      run_id: runId,
      message:
        "Bayesian optimization completed. Fetch GET /api/v1/optimization/bayesian for results.",
    });
  }

  return NextResponse.json({
    status: "idle",
    progress: 0,
    run_id: runId,
    message: "No Bayesian optimization has been started with this run_id.",
  });
}
