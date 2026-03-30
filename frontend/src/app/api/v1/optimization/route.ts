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
  const backendResp = await proxyToBackend("/api/v1/analytics/optimization/results");
  if (backendResp) {
    const raw = await backendResp.json();
    const bd = raw.data || raw;
    if ((bd?.pareto_front && bd.pareto_front.length > 0) || (bd?.all_trials && bd.all_trials.length > 0)) {
      const pareto = (bd.pareto_front || []).map((p: any, i: number) => ({
        displacement: p.displacement ?? 0,
        consolidation_time: p.consolidation_time ?? 0,
        trial_number: p.trial_number ?? i,
        params: p.params ?? {},
      }));
      // Use all_trials (has full data), not convergence_history
      const trials = (bd.all_trials || []).map((t: any) => ({
        number: t.number ?? t.trial ?? 0,
        displacement: t.displacement ?? null,
        consolidation_time: t.consolidation_time ?? null,
        params: t.params ?? {},
        state: t.state ?? "COMPLETE",
      }));
      // Build convergence history (running best displacement)
      let bestSoFar = Infinity;
      const history = trials.map((t: any) => {
        if (t.displacement != null && t.displacement > 0 && t.displacement < bestSoFar) bestSoFar = t.displacement;
        return { trial: t.number, best_displacement: bestSoFar === Infinity ? null : bestSoFar };
      });
      const bestDisp = pareto.length
        ? pareto.reduce((a: any, b: any) => a.displacement < b.displacement ? a : b)
        : trials.length ? trials.reduce((a: any, b: any) => (a.displacement > 0 && a.displacement < (b.displacement || Infinity)) ? a : b) : null;
      const bestCons = pareto.length
        ? pareto.reduce((a: any, b: any) => a.consolidation_time > b.consolidation_time ? a : b)
        : trials.length ? trials.reduce((a: any, b: any) => a.consolidation_time > b.consolidation_time ? a : b) : null;
      return NextResponse.json({
        status: "ok", n_trials: bd.n_trials ?? trials.length,
        elapsed_seconds: bd.elapsed_seconds ?? 0,
        pareto_front: pareto, all_trials: trials,
        optimization_history: history,
        best_min_displacement: bestDisp ? { params: bestDisp.params, value: bestDisp.displacement, trial_number: bestDisp.trial_number ?? bestDisp.trial } : { params: {}, value: 0, trial_number: 0 },
        best_max_consolidation: bestCons ? { params: bestCons.params, value: bestCons.consolidation_time, trial_number: bestCons.trial_number ?? bestCons.trial } : { params: {}, value: 0, trial_number: 0 },
        parameter_importance: bd.parameter_importance ?? {},
      });
    }
    return NextResponse.json(raw, { status: backendResp.status });
  }

  const data = optimizationStore.getResults();

  if (!data) {
    // Return a valid empty result so the frontend never receives null/undefined
    return NextResponse.json({
      status: "idle",
      message:
        "No optimization results yet. POST to /api/v1/optimization to start.",
      n_trials: 0,
      elapsed_seconds: 0,
      pareto_front: [],
      best_min_displacement: { params: {}, value: 0, trial_number: 0 },
      best_max_consolidation: { params: {}, value: 0, trial_number: 0 },
      all_trials: [],
      optimization_history: [],
      parameter_importance: { displacement: {}, consolidation_time: {} },
    });
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch optimization ───────────────────────────────────────────────
export async function POST(_request: NextRequest) {
  try {
    const backendResp = await proxyToBackend("/api/v1/analytics/optimization/run?n_trials=50&n_objectives=2", {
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

      // Store final results with full structure matching OptimizationResults
      const nTrials = 200;
      const allTrials: Array<{
        number: number;
        params: Record<string, number>;
        displacement: number | null;
        consolidation_time: number | null;
        state: string;
      }> = [];
      const optimizationHistory: Array<{ trial: number; best_displacement: number | null }> = [];
      let bestDisp = Infinity;

      for (let t = 0; t < nTrials; t++) {
        const k = 1e-16 + Math.random() * (1e-12 - 1e-16);
        const E = 1e8 + Math.random() * (50e9 - 1e8);
        const alpha = 0.3 + Math.random() * 0.7;
        const phi = 0.05 + Math.random() * 0.4;
        const nu = 0.1 + Math.random() * 0.25;
        const disp = 1e-5 + Math.random() * 5e-4;
        const consTime = 0.5 + Math.random() * 10;
        const failed = Math.random() < 0.05;

        allTrials.push({
          number: t + 1,
          params: { permeability: k, young_modulus: E, biot_coefficient: alpha, porosity: phi, poisson_ratio: nu },
          displacement: failed ? null : disp,
          consolidation_time: failed ? null : consTime,
          state: failed ? "FAIL" : "COMPLETE",
        });

        if (!failed && disp < bestDisp) bestDisp = disp;
        optimizationHistory.push({ trial: t + 1, best_displacement: bestDisp === Infinity ? null : bestDisp });
      }

      // Pareto front: non-dominated solutions
      const completed = allTrials.filter((t) => t.state === "COMPLETE" && t.displacement != null && t.consolidation_time != null);
      const paretoFront: Array<{ params: Record<string, number>; displacement: number; consolidation_time: number }> = [];
      for (const trial of completed) {
        const dominated = completed.some(
          (other) =>
            other.displacement! <= trial.displacement! &&
            other.consolidation_time! >= trial.consolidation_time! &&
            (other.displacement! < trial.displacement! || other.consolidation_time! > trial.consolidation_time!),
        );
        if (!dominated) {
          paretoFront.push({
            params: trial.params,
            displacement: trial.displacement!,
            consolidation_time: trial.consolidation_time!,
          });
        }
      }

      // Best solutions
      const sortedByDisp = completed.sort((a, b) => a.displacement! - b.displacement!);
      const sortedByConsol = [...completed].sort((a, b) => b.consolidation_time! - a.consolidation_time!);
      const bestMinDisp = sortedByDisp[0];
      const bestMaxConsol = sortedByConsol[0];

      optimizationStore.setResults({
        optimization_type: "bayesian",
        completed: true,
        created_at: new Date().toISOString(),
        n_trials: nTrials,
        elapsed_seconds: parseFloat((iterations * 0.5).toFixed(1)),
        pareto_front: paretoFront,
        best_min_displacement: {
          params: bestMinDisp?.params ?? {},
          value: bestMinDisp?.displacement ?? 0,
          trial_number: bestMinDisp?.number ?? 0,
        },
        best_max_consolidation: {
          params: bestMaxConsol?.params ?? {},
          value: bestMaxConsol?.consolidation_time ?? 0,
          trial_number: bestMaxConsol?.number ?? 0,
        },
        all_trials: allTrials,
        optimization_history: optimizationHistory,
        parameter_importance: {
          displacement: {
            permeability: 0.35,
            young_modulus: 0.28,
            biot_coefficient: 0.18,
            porosity: 0.12,
            poisson_ratio: 0.07,
          },
          consolidation_time: {
            permeability: 0.45,
            young_modulus: 0.22,
            biot_coefficient: 0.15,
            porosity: 0.11,
            poisson_ratio: 0.07,
          },
        },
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
