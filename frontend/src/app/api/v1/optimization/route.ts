import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../solver/_backend-proxy";
import { optimizationStore } from "./_optimization-store";

/**
 * GET  /api/v1/optimization
 *   Returns optimization results if they exist.
 *
 * POST /api/v1/optimization
 *   Starts Bayesian optimization.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise runs simulated in-memory optimization.
 */

// ── GET: return cached results ──────────────────────────────────────────────
export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/optimization");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  const data = optimizationStore.getResults();

  if (!data) {
    return NextResponse.json(
      {
        status: "not_found",
        message:
          "No optimization results yet. POST to /api/v1/optimization to start.",
      },
      { status: 404 },
    );
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch optimization ───────────────────────────────────────────────
export async function POST(_request: NextRequest) {
  try {
    const backendResp = await proxyToBackend("/api/v1/optimization", {
      method: "POST",
      body: "{}",
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // Set initial progress
    optimizationStore.setProgress({
      status: "running",
      progress: 0,
      message: "Bayesian optimization started...",
    });

    // Simulate async optimization with progress updates
    const runOptimization = async () => {
      const iterations = 10;
      for (let i = 1; i <= iterations; i++) {
        await new Promise((r) => setTimeout(r, 500));
        optimizationStore.setProgress({
          status: "running",
          progress: Math.round((i / iterations) * 100),
          message: `Optimization iteration ${i}/${iterations}...`,
          current_iteration: i,
          total_iterations: iterations,
        });
      }

      // Store final results
      optimizationStore.setResults({
        optimization_type: "bayesian",
        completed: true,
        created_at: new Date().toISOString(),
        best_parameters: {},
        objective_value: 0.001,
        iterations_completed: iterations,
        message:
          "Bayesian optimization completed successfully (in-memory simulation).",
      });

      // Clear progress to signal completion
      optimizationStore.clearProgress();
    };

    // Fire and forget
    runOptimization().catch(() => {
      optimizationStore.setProgress({
        status: "error",
        progress: 0,
        message: "Optimization failed.",
      });
    });

    return NextResponse.json({
      status: "started",
      message:
        "Bayesian optimization started. Poll GET /api/v1/optimization/status for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error starting optimization";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
