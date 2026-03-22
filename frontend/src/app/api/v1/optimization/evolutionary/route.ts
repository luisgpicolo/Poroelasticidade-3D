import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";

/**
 * POST /api/v1/optimization/evolutionary
 *   Starts NSGA-II evolutionary optimization.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise runs simulated in-memory analysis.
 *
 * GET /api/v1/optimization/evolutionary
 *   Returns the latest evolutionary optimization results.
 */

// In-memory store for active runs
const STORE_KEY = "__evo_optimization_store__" as const;

interface EvoStore {
  activeRunId: string | null;
  progress: Record<string, unknown> | null;
  results: Record<string, unknown> | null;
}

function getStore(): EvoStore {
  const g = globalThis as unknown as Record<string, EvoStore>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = { activeRunId: null, progress: null, results: null };
  }
  return g[STORE_KEY];
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));

    // ── Try backend proxy first ───────────────────────────────────────────
    const backendResp = await proxyToBackend(
      "/api/v1/optimization/evolutionary",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // ── No backend — simulated in-memory optimization ─────────────────────
    const runId = (body.run_id as string) || `evo-${Date.now()}`;
    const nGen = (body.n_gen as number) || 50;

    const store = getStore();
    if (store.activeRunId) {
      return NextResponse.json(
        {
          status: "error",
          message: `Evolutionary optimization already running (run_id: ${store.activeRunId}).`,
        },
        { status: 409 },
      );
    }

    store.activeRunId = runId;
    store.progress = {
      status: "running",
      progress: 0,
      run_id: runId,
      message: "NSGA-II optimization started...",
    };

    // Simulate async optimization
    const runOptimization = async () => {
      const steps = Math.min(nGen, 20);
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, 300));
        store.progress = {
          status: "running",
          progress: Math.round((i / steps) * 100),
          run_id: runId,
          current_generation: i,
          total_generations: steps,
          message: `Generation ${i}/${steps}...`,
        };
      }

      // Generate a scientifically plausible Pareto front for poroelastic calibration
      const paretoFront = [];
      const nPareto = 12;
      for (let p = 0; p < nPareto; p++) {
        const t = p / (nPareto - 1); // 0..1
        // Trade-off: lower fitting error vs higher regularization penalty
        const obj1 = 0.0005 + 0.004 * (1 - t) ** 2; // fitting error (Pa)
        const obj2 = 0.6 + 0.38 * t; // model plausibility score
        paretoFront.push({
          E: parseFloat((10e9 + 8e9 * t).toFixed(0)), // Young's modulus 10-18 GPa
          nu: parseFloat((0.15 + 0.15 * t).toFixed(3)), // Poisson's ratio 0.15-0.30
          k: parseFloat((50e-15 + 300e-15 * (1 - t)).toFixed(2)), // Permeability 50-350 mD
          alpha: parseFloat((0.7 + 0.25 * t).toFixed(3)), // Biot coefficient
          obj1: parseFloat(obj1.toFixed(5)),
          obj2: parseFloat(obj2.toFixed(3)),
        });
      }

      store.results = {
        optimization_type: "evolutionary_nsga2",
        completed: true,
        run_id: runId,
        created_at: new Date().toISOString(),
        pareto_front: paretoFront,
        hypervolume: 0.847,
        generations_completed: steps,
        population_size: 40,
        message:
          "NSGA-II optimization completed (in-memory simulation — no backend available).",
      };

      store.activeRunId = null;
      store.progress = null;
    };

    runOptimization().catch(() => {
      store.progress = {
        status: "error",
        progress: 0,
        run_id: runId,
        message: "NSGA-II optimization failed.",
      };
      store.activeRunId = null;
    });

    return NextResponse.json({
      status: "started",
      run_id: runId,
      message: `NSGA-II optimization started. Poll GET /api/v1/optimization/evolutionary/status?run_id=${runId} for progress.`,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error starting evolutionary optimization";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}

export async function GET() {
  // ── Try backend proxy first ─────────────────────────────────────────────
  const backendResp = await proxyToBackend(
    "/api/v1/optimization/evolutionary",
  );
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
      message: "No evolutionary optimization results available.",
    },
    { status: 404 },
  );
}
