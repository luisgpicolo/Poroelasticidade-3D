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
  const backendResp = await proxyToBackend("/api/v1/analytics/sensitivity/results");
  if (backendResp) {
    const raw = await backendResp.json();
    // Transform backend SALib format → frontend expected format
    const backendData = raw.data || raw;
    if (backendData?.outputs && backendData?.parameters) {
      const paramNames: string[] = backendData.parameters;
      const outputNames = Object.keys(backendData.outputs);
      // Build per-parameter objects (average S1/ST across outputs)
      const parameters = paramNames.map((name: string, idx: number) => {
        let s1Sum = 0, stSum = 0, s1ConfSum = 0, stConfSum = 0, count = 0;
        for (const oName of outputNames) {
          const o = backendData.outputs[oName];
          s1Sum += o.S1?.[idx] ?? 0;
          stSum += o.ST?.[idx] ?? 0;
          s1ConfSum += o.S1_conf?.[idx] ?? 0;
          stConfSum += o.ST_conf?.[idx] ?? 0;
          count++;
        }
        return {
          name, S1: s1Sum / count, ST: stSum / count,
          S1_conf: s1ConfSum / count, ST_conf: stConfSum / count,
        };
      });
      // Build output_influence
      const output_influence = outputNames.map((output: string) => {
        const o = backendData.outputs[output];
        return {
          output,
          parameters: Object.fromEntries(
            paramNames.map((name: string, idx: number) => [name, o.S1?.[idx] ?? 0])
          ),
        };
      });
      // Build scatter_data from raw_data or generate representative points
      const scatter_data: Record<string, Record<string, {x: number; y: number}[]>> = {};
      if (backendData.raw_data?.parameter_sets) {
        const sets = backendData.raw_data.parameter_sets;
        const targets: Record<string, number[]> = {
          max_displacement: backendData.raw_data.max_displacement || [],
          max_pressure: backendData.raw_data.max_pressure || [],
          consolidation_time: backendData.raw_data.consolidation_time || [],
        };
        for (let pi = 0; pi < paramNames.length; pi++) {
          scatter_data[paramNames[pi]] = {};
          for (const oName of Object.keys(targets)) {
            scatter_data[paramNames[pi]][oName] = sets.slice(0, 100).map((s: number[], i: number) => ({
              x: s[pi], y: targets[oName]?.[i] ?? 0,
            }));
          }
        }
      }
      const sorted = [...parameters].sort((a, b) => b.S1 - a.S1);
      return NextResponse.json({
        status: "ok", parameters, output_influence,
        num_simulations: backendData.n_evaluations ?? 0,
        sampling_method: "Saltelli (Sobol)",
        most_influential: sorted[0] ? { name: sorted[0].name, S1: sorted[0].S1 } : null,
        scatter_data,
      });
    }
    return NextResponse.json(raw, { status: backendResp.status });
  }

  const data = sensitivityStore.getResults();

  if (!data) {
    // Return a valid empty result so the frontend never receives null/undefined
    return NextResponse.json({
      status: "idle",
      message:
        "No sensitivity results yet. POST to /api/v1/sensitivity to start an analysis.",
      parameters: [],
      output_influence: [],
      num_simulations: 0,
      sampling_method: "Saltelli (Sobol)",
      most_influential: null,
      scatter_data: {},
    });
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch sensitivity analysis ───────────────────────────────────────
export async function POST(_request: NextRequest) {
  try {
    const backendResp = await proxyToBackend("/api/v1/analytics/sensitivity/run?n_samples=64", {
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

      // Store final results with full structure matching SobolResults
      const paramDefs = [
        { name: "permeability", label: "Permeabilidade", S1: 0.42, S1_conf: 0.05, ST: 0.51, ST_conf: 0.06 },
        { name: "young_modulus", label: "M. Young", S1: 0.28, S1_conf: 0.04, ST: 0.35, ST_conf: 0.05 },
        { name: "biot_coefficient", label: "Coef. Biot", S1: 0.15, S1_conf: 0.03, ST: 0.22, ST_conf: 0.04 },
        { name: "porosity", label: "Porosidade", S1: 0.10, S1_conf: 0.03, ST: 0.16, ST_conf: 0.04 },
        { name: "poisson_ratio", label: "Coef. Poisson", S1: 0.05, S1_conf: 0.02, ST: 0.09, ST_conf: 0.03 },
      ];
      const outputNames = ["max_displacement", "max_pressure", "consolidation_time"];
      const outputInfluence = outputNames.map((output) => ({
        output,
        parameters: Object.fromEntries(
          paramDefs.map((p) => [p.name, parseFloat((p.S1 * (0.8 + 0.4 * Math.random())).toFixed(4))])
        ),
      }));
      // Generate scatter data: for each param, for each output, generate 50 points
      const scatterData: Record<string, Record<string, { x: number; y: number }[]>> = {};
      for (const p of paramDefs) {
        scatterData[p.name] = {};
        for (const o of outputNames) {
          const points: { x: number; y: number }[] = [];
          for (let i = 0; i < 50; i++) {
            points.push({
              x: parseFloat((Math.random()).toFixed(4)),
              y: parseFloat((Math.random()).toFixed(4)),
            });
          }
          scatterData[p.name][o] = points;
        }
      }
      sensitivityStore.setResults({
        analysis_type: "sensitivity",
        completed: true,
        created_at: new Date().toISOString(),
        parameters: paramDefs,
        output_influence: outputInfluence,
        num_simulations: 128,
        sampling_method: "Saltelli (Sobol)",
        most_influential: { name: "permeability", S1: 0.42 },
        scatter_data: scatterData,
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
