import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../solver/_backend-proxy";
import { sensitivityStore } from "./_sensitivity-store";

/**
 * GET  /api/v1/sensitivity
 *   Returns sensitivity results if they exist.
 *
 * POST /api/v1/sensitivity
 *   Starts sensitivity analysis.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise runs simulated in-memory analysis.
 */

// ── GET: return cached results ──────────────────────────────────────────────
export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/sensitivity");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  const data = sensitivityStore.getResults();

  if (!data) {
    return NextResponse.json(
      {
        status: "not_found",
        message:
          "No sensitivity results yet. POST to /api/v1/sensitivity to start an analysis.",
      },
      { status: 404 },
    );
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch sensitivity analysis ───────────────────────────────────────
export async function POST(_request: NextRequest) {
  try {
    const backendResp = await proxyToBackend("/api/v1/sensitivity", {
      method: "POST",
      body: "{}",
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // Set initial progress
    sensitivityStore.setProgress({
      status: "running",
      progress: 0,
      message: "Sensitivity analysis started...",
    });

    // Simulate async sensitivity analysis with progress updates
    const runAnalysis = async () => {
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, 500));
        sensitivityStore.setProgress({
          status: "running",
          progress: Math.round((i / steps) * 100),
          message: `Analysis step ${i}/${steps}...`,
          current_step: i,
          total_steps: steps,
        });
      }

      // Store final results
      sensitivityStore.setResults({
        analysis_type: "sensitivity",
        completed: true,
        created_at: new Date().toISOString(),
        parameters: [],
        sobol_indices: {},
        message:
          "Sensitivity analysis completed successfully (in-memory simulation).",
      });

      // Clear progress to signal completion
      sensitivityStore.clearProgress();
    };

    // Fire and forget
    runAnalysis().catch(() => {
      sensitivityStore.setProgress({
        status: "error",
        progress: 0,
        message: "Sensitivity analysis failed.",
      });
    });

    return NextResponse.json({
      status: "started",
      message:
        "Sensitivity analysis started. Poll GET /api/v1/sensitivity/status for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error starting analysis";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
