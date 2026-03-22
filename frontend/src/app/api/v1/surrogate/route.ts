import { NextRequest, NextResponse } from "next/server";
import { surrogateStore } from "./_surrogate-store";

/**
 * GET  /api/v1/surrogate
 *   Returns surrogate results if they exist in memory.
 *
 * POST /api/v1/surrogate
 *   Starts surrogate model training (simulated in-memory for Vercel).
 */

// ── GET: return cached results ──────────────────────────────────────────────
export async function GET() {
  const data = surrogateStore.getResults();

  if (!data) {
    return NextResponse.json(
      {
        status: "not_found",
        message:
          "No surrogate results yet. POST to /api/v1/surrogate to start training.",
      },
      { status: 404 }
    );
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch surrogate training ─────────────────────────────────────────
export async function POST(_request: NextRequest) {
  try {
    // Set initial progress
    surrogateStore.setProgress({
      status: "running",
      progress: 0,
      message: "Surrogate model training started...",
    });

    // Simulate async training with progress updates
    const runTraining = async () => {
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, 500));
        surrogateStore.setProgress({
          status: "running",
          progress: Math.round((i / steps) * 100),
          message: `Training step ${i}/${steps}...`,
          current_step: i,
          total_steps: steps,
        });
      }

      // Store final results
      surrogateStore.setResults({
        model_type: "surrogate",
        training_completed: true,
        created_at: new Date().toISOString(),
        metrics: {
          r2_score: 0.95,
          rmse: 0.02,
          mae: 0.015,
        },
        message: "Surrogate model trained successfully (in-memory simulation).",
      });

      // Clear progress to signal completion
      surrogateStore.clearProgress();
    };

    // Fire and forget
    runTraining().catch(() => {
      surrogateStore.setProgress({
        status: "error",
        progress: 0,
        message: "Surrogate training failed.",
      });
    });

    return NextResponse.json({
      status: "started",
      message:
        "Surrogate model training started. Poll GET /api/v1/surrogate/status for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error starting training";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
