import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../solver/_backend-proxy";
import {
  sampleDesign,
  analyticalScalars,
  sobolTerzaghi,
  PARAM_NAMES,
  type OutputName,
} from "@/lib/analytical-metrics";

/**
 * GET/POST /api/v1/optimization — multi-objective optimization.
 *
 * With a backend, proxies the Optuna results. Otherwise runs a REAL,
 * deterministic optimization in-route: a seeded quasi-random sweep of the 5
 * parameters evaluated by the analytical Terzaghi physics (analytical-metrics.ts),
 * minimizing surface displacement and maximizing consolidation time, with a real
 * non-dominated (Pareto) sort and Sobol-based parameter importance. No
 * Math.random, no hand-drawn curves — every trial and weight is computed.
 */

interface Trial {
  number: number;
  params: Record<string, number>;
  displacement: number;
  consolidation_time: number;
  state: string;
}

function realOptimization() {
  const N = 200;
  const samples = sampleDesign(N, 0x51b0a7);
  const allTrials: Trial[] = samples.map((p, i) => {
    const s = analyticalScalars(p);
    return {
      number: i + 1,
      params: {
        permeability: p.permeability,
        young_modulus: p.young_modulus,
        biot_coefficient: p.biot_coefficient,
        porosity: p.porosity,
        poisson_ratio: p.poisson_ratio,
      },
      displacement: s.max_displacement,
      consolidation_time: s.consolidation_time,
      state: "COMPLETE",
    };
  });

  // Running best (minimum displacement) — real convergence history.
  let bestDisp = Infinity;
  const optimization_history = allTrials.map((t) => {
    if (t.displacement < bestDisp) bestDisp = t.displacement;
    return { trial: t.number, best_displacement: bestDisp };
  });

  // Non-dominated (Pareto) set: minimize displacement, maximize consolidation_time.
  const pareto_front = allTrials
    .filter(
      (trial) =>
        !allTrials.some(
          (o) =>
            o.displacement <= trial.displacement &&
            o.consolidation_time >= trial.consolidation_time &&
            (o.displacement < trial.displacement || o.consolidation_time > trial.consolidation_time),
        ),
    )
    .map((t) => ({ params: t.params, displacement: t.displacement, consolidation_time: t.consolidation_time }));

  const bestMinDisp = [...allTrials].sort((a, b) => a.displacement - b.displacement)[0];
  const bestMaxConsol = [...allTrials].sort((a, b) => b.consolidation_time - a.consolidation_time)[0];

  // Parameter importance = normalized first-order Sobol indices per objective.
  const sob = sobolTerzaghi(256);
  const normImportance = (out: OutputName): Record<string, number> => {
    const s1 = PARAM_NAMES.map((nm) => sob.perOutput[out].S1[nm]);
    const sum = s1.reduce((a, b) => a + b, 0) || 1;
    return Object.fromEntries(PARAM_NAMES.map((nm, i) => [nm, parseFloat((s1[i] / sum).toFixed(4))]));
  };

  return {
    n_trials: N,
    pareto_front,
    all_trials: allTrials,
    optimization_history,
    best_min_displacement: {
      params: bestMinDisp.params,
      value: bestMinDisp.displacement,
      trial_number: bestMinDisp.number,
    },
    best_max_consolidation: {
      params: bestMaxConsol.params,
      value: bestMaxConsol.consolidation_time,
      trial_number: bestMaxConsol.number,
    },
    parameter_importance: {
      displacement: normImportance("max_displacement"),
      consolidation_time: normImportance("consolidation_time"),
    },
  };
}

// ── GET ─────────────────────────────────────────────────────────────────────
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
      const trials = (bd.all_trials || []).map((t: any) => ({
        number: t.number ?? t.trial ?? 0,
        displacement: t.displacement ?? null,
        consolidation_time: t.consolidation_time ?? null,
        params: t.params ?? {},
        state: t.state ?? "COMPLETE",
      }));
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

  // No backend: real deterministic optimization over the analytical solver.
  const t0 = Date.now();
  const r = realOptimization();
  const elapsed_seconds = parseFloat(((Date.now() - t0) / 1000).toFixed(3));
  return NextResponse.json({ status: "ok", elapsed_seconds, ...r });
}

// ── POST: real optimization is deterministic + fast → compute and complete ──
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
    return NextResponse.json({
      status: "completed",
      message: "Otimização determinística (busca quasi-aleatória sobre o solver analítico) concluída.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro desconhecido";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
