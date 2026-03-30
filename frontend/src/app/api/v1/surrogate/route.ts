import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../solver/_backend-proxy";
import { surrogateStore } from "./_surrogate-store";

/**
 * GET  /api/v1/surrogate
 *   Returns surrogate results if they exist.
 *
 * POST /api/v1/surrogate
 *   Starts surrogate model training.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise runs simulated in-memory training.
 */

// ── GET: return cached results ──────────────────────────────────────────────
export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/surrogates");
  if (backendResp) {
    try {
      const data = await backendResp.json();
      // Use backend data if it has trained models (accept both "completed" and "ok")
      const hasModels = data.models && Object.keys(data.models).length > 0;
      if (hasModels) {
        return NextResponse.json({ ...data, status: "ok" }, { status: 200 });
      }
    } catch {
      // JSON parse failed — ngrok may have returned HTML
    }
  }

  const data = surrogateStore.getResults();

  if (!data) {
    // Return a valid empty result object so the frontend never receives null/undefined
    return NextResponse.json({
      status: "idle",
      message:
        "No surrogate results yet. POST to /api/v1/surrogate to start training.",
      training_samples: 0,
      test_samples: 0,
      models: {},
      best_model: "",
      feature_names: [],
      target_names: [],
      predictions_test: { actual: [], predicted: {} },
    });
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch surrogate training ─────────────────────────────────────────
export async function POST(_request: NextRequest) {
  try {
    const backendResp = await proxyToBackend("/api/v1/analytics/surrogates/train", {
      method: "POST",
      body: "{}",
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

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

      // Store final results with full structure matching SurrogateResults
      const featureNames = ["k", "E", "alpha", "phi", "nu"];
      const targetNames = ["max_displacement", "max_pressure", "consolidation_time"];

      // Generate synthetic test predictions (20 samples)
      const nTest = 20;
      const actual: number[][] = [];
      const predictedGP: number[][] = [];
      const predictedMLP: number[][] = [];
      const predictedRF: number[][] = [];
      for (let i = 0; i < nTest; i++) {
        const d = 1e-4 * (1 + Math.sin(i * 0.5));
        const p = 5e5 * (1 + 0.3 * Math.cos(i * 0.3));
        const t = 2.0 + 0.5 * Math.sin(i * 0.7);
        actual.push([d, p, t]);
        predictedGP.push([d * (1 + 0.01 * (Math.random() - 0.5)), p * (1 + 0.02 * (Math.random() - 0.5)), t * (1 + 0.01 * (Math.random() - 0.5))]);
        predictedMLP.push([d * (1 + 0.03 * (Math.random() - 0.5)), p * (1 + 0.04 * (Math.random() - 0.5)), t * (1 + 0.03 * (Math.random() - 0.5))]);
        predictedRF.push([d * (1 + 0.02 * (Math.random() - 0.5)), p * (1 + 0.03 * (Math.random() - 0.5)), t * (1 + 0.02 * (Math.random() - 0.5))]);
      }

      surrogateStore.setResults({
        training_samples: 80,
        test_samples: nTest,
        best_model: "gaussian_process",
        feature_names: featureNames,
        target_names: targetNames,
        models: {
          gaussian_process: {
            r2: { max_displacement: 0.987, max_pressure: 0.962, consolidation_time: 0.991 },
            mae: { max_displacement: 2.1e-6, max_pressure: 8400, consolidation_time: 0.04 },
            rmse: { max_displacement: 3.5e-6, max_pressure: 12000, consolidation_time: 0.06 },
            training_time_seconds: 1.2,
            inference_time_ms: 0.8,
            speedup_vs_fem: 12500,
          },
          mlp_neural_network: {
            r2: { max_displacement: 0.952, max_pressure: 0.931, consolidation_time: 0.968 },
            mae: { max_displacement: 5.4e-6, max_pressure: 18000, consolidation_time: 0.09 },
            rmse: { max_displacement: 7.2e-6, max_pressure: 24000, consolidation_time: 0.12 },
            training_time_seconds: 3.4,
            inference_time_ms: 0.3,
            speedup_vs_fem: 33000,
          },
          random_forest: {
            r2: { max_displacement: 0.974, max_pressure: 0.948, consolidation_time: 0.982 },
            mae: { max_displacement: 3.2e-6, max_pressure: 12000, consolidation_time: 0.06 },
            rmse: { max_displacement: 4.8e-6, max_pressure: 16000, consolidation_time: 0.08 },
            training_time_seconds: 0.8,
            inference_time_ms: 1.5,
            speedup_vs_fem: 6700,
          },
        },
        predictions_test: {
          actual,
          predicted: {
            gaussian_process: predictedGP,
            mlp_neural_network: predictedMLP,
            random_forest: predictedRF,
          },
        },
        created_at: new Date().toISOString(),
        message:
          "Surrogate model trained successfully (in-memory simulation).",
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
      error instanceof Error
        ? error.message
        : "Unknown error starting training";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
