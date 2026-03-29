import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";

/**
 * POST /api/v1/optimization/bayesian
 *   Starts BoTorch Bayesian optimization.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise runs simulated in-memory analysis.
 *
 * GET /api/v1/optimization/bayesian
 *   Returns the latest Bayesian optimization results.
 */

// In-memory store for active runs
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

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));

    // ── Try backend proxy first ───────────────────────────────────────────
    const backendResp = await proxyToBackend("/api/v1/analytics/optimization/bayesian", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // ── No backend — simulated in-memory optimization ─────────────────────
    const runId = (body.run_id as string) || `bo-${Date.now()}`;
    const nEvals = (body.n_evals as number) || 200;

    const store = getStore();
    if (store.activeRunId) {
      return NextResponse.json(
        {
          status: "error",
          message: `Bayesian optimization already running (run_id: ${store.activeRunId}).`,
        },
        { status: 409 },
      );
    }

    store.activeRunId = runId;
    store.progress = {
      status: "running",
      progress: 0,
      run_id: runId,
      message: "Bayesian optimization started...",
    };

    // Simulate async optimization
    const runOptimization = async () => {
      const steps = Math.min(nEvals, 20);
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, 300));
        store.progress = {
          status: "running",
          progress: Math.round((i / steps) * 100),
          run_id: runId,
          current_evaluation: i,
          total_evaluations: steps,
          message: `Evaluation ${i}/${steps}...`,
        };
      }

      // Generate plausible convergence history
      const convergenceHistory = [];
      for (let i = 0; i < steps; i++) {
        const bestSoFar = 0.05 * Math.exp(-0.15 * i) + 0.0012;
        convergenceHistory.push({
          evaluation: i + 1,
          objective_value: parseFloat(bestSoFar.toFixed(5)),
          acquisition_value: parseFloat((0.1 * Math.exp(-0.1 * i)).toFixed(5)),
        });
      }

      store.results = {
        optimization_type: "bayesian_botorch",
        completed: true,
        run_id: runId,
        created_at: new Date().toISOString(),
        best_parameters: {
          E: 14.4e9,
          nu: 0.2,
          k: 190e-15,
          alpha: 0.79,
        },
        objective_value: 0.0012,
        evaluations_completed: steps,
        convergence_history: convergenceHistory,
        surrogate_model: {
          kernel: "Matern_5_2",
          lengthscales: [0.35, 0.42, 0.28, 0.51],
          noise_variance: 1.2e-6,
        },
        message:
          "Bayesian optimization completed (in-memory simulation — no backend available).",
      };

      store.activeRunId = null;
      store.progress = null;
    };

    runOptimization().catch(() => {
      store.progress = {
        status: "error",
        progress: 0,
        run_id: runId,
        message: "Bayesian optimization failed.",
      };
      store.activeRunId = null;
    });

    return NextResponse.json({
      status: "started",
      run_id: runId,
      message: `Bayesian optimization started. Poll GET /api/v1/optimization/bayesian/status?run_id=${runId} for progress.`,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error starting Bayesian optimization";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}

export async function GET() {
  // ── Try backend proxy first ─────────────────────────────────────────────
  const backendResp = await proxyToBackend("/api/v1/analytics/optimization/bayesian");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  const store = getStore();

  if (store.results) {
    return NextResponse.json({ status: "ok", ...store.results });
  }

  return NextResponse.json(
    {
      status: "not_found",
      message: "No Bayesian optimization results available.",
    },
    { status: 404 },
  );
}
