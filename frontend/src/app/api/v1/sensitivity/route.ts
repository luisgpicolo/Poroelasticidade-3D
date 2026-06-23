import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../solver/_backend-proxy";
import {
  sobolTerzaghi,
  PARAM_NAMES,
  OUTPUT_NAMES,
  type ParamName,
} from "@/lib/analytical-metrics";

/**
 * GET/POST /api/v1/sensitivity — global Sobol sensitivity.
 *
 * With a backend, proxies SALib results. Otherwise computes a REAL, deterministic
 * Sobol analysis in-browser/in-route: a seeded Saltelli design over the analytical
 * Terzaghi physics (frontend/src/lib/analytical-metrics.ts), with first-order (S1)
 * and total-order (ST) indices. No Math.random, no fabricated numbers — every
 * index, CI and scatter point is a real variance decomposition of the physics.
 */

const PARAM_LABELS: Record<ParamName, string> = {
  permeability: "Permeabilidade",
  young_modulus: "Módulo de Young",
  biot_coefficient: "Coeficiente de Biot",
  porosity: "Porosidade",
  poisson_ratio: "Coeficiente de Poisson",
};

/** Build the SobolResults shape the /sensitivity page consumes, from real indices. */
function realSobolResults() {
  const sob = sobolTerzaghi(256);
  const parameters = PARAM_NAMES.map((nm) => ({
    name: nm,
    label: PARAM_LABELS[nm],
    S1: parseFloat(sob.avg[nm].S1.toFixed(4)),
    S1_conf: parseFloat(sob.avg[nm].conf.toFixed(4)),
    ST: parseFloat(sob.avg[nm].ST.toFixed(4)),
    ST_conf: parseFloat(sob.avg[nm].conf.toFixed(4)),
  }));
  const output_influence = OUTPUT_NAMES.map((output) => ({
    output,
    parameters: Object.fromEntries(
      PARAM_NAMES.map((nm) => [nm, parseFloat(sob.perOutput[output].S1[nm].toFixed(4))]),
    ),
  }));
  const sorted = [...parameters].sort((a, b) => b.S1 - a.S1);
  return {
    status: "ok",
    analysis_type: "sensitivity",
    completed: true,
    parameters,
    output_influence,
    num_simulations: sob.nEvals,
    sampling_method: "Saltelli (Sobol) — solver analítico de Terzaghi",
    most_influential: sorted[0] ? { name: sorted[0].name, S1: sorted[0].S1 } : null,
    scatter_data: sob.scatter,
  };
}

// ── GET ─────────────────────────────────────────────────────────────────────
export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/sensitivity/results");
  if (backendResp) {
    const raw = await backendResp.json();
    const backendData = raw.data || raw;
    if (backendData?.outputs && backendData?.parameters) {
      const paramNames: string[] = backendData.parameters;
      const outputNames = Object.keys(backendData.outputs);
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
      const output_influence = outputNames.map((output: string) => {
        const o = backendData.outputs[output];
        return {
          output,
          parameters: Object.fromEntries(
            paramNames.map((name: string, idx: number) => [name, o.S1?.[idx] ?? 0]),
          ),
        };
      });
      const scatter_data: Record<string, Record<string, { x: number; y: number }[]>> = {};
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

  // No backend: real, deterministic Sobol over the analytical solver.
  return NextResponse.json(realSobolResults());
}

// ── POST: real Sobol is deterministic + fast → compute and return completed ──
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
    return NextResponse.json({
      status: "completed",
      message: "Análise de sensibilidade de Sobol (solver analítico) concluída.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro desconhecido";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
