import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { store } from "@/app/api/_store";

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/timeseries/[id]
 *
 * Real time-series of the consolidation at a monitoring point, computed from the
 * simulation's ACTUAL material/geometry via the confined-Terzaghi physics
 * (same constants as terzaghi-solver.ts) — no reverse-engineered constants, no
 * random noise. Returns the TimeSeriesResult shape the page consumes:
 *   - time_series_data: real pressure/displacement/von_mises vs time;
 *   - exponential_fit + regression: deterministic least-squares of ln(p) vs t;
 *   - arima / change_points: honest empty ("requires backend") — statsmodels /
 *     ruptures cannot run in the browser, so we do NOT fabricate them.
 */

const K_F = 2.2e9;
const K_S = 36e9;

function computeTimeSeries(sim: ReturnType<typeof store.get>, id: string) {
  const m = (sim?.material_properties ?? {}) as unknown as Record<string, number>;
  const geo = (sim?.geometry_parameters ?? {}) as unknown as Record<string, number>;
  const solver = (sim?.solver_settings ?? {}) as unknown as Record<string, number>;

  const E = m.young_modulus ?? 14.4e9;
  const nu = m.poisson_ratio ?? 0.2;
  const k = m.permeability ?? 190e-15;
  const alpha = m.biot_coefficient ?? 0.79;
  const phi = m.porosity ?? 0.21;
  const muF = m.fluid_viscosity ?? 1e-3;
  const H = geo.height ?? 1.0;
  const totalTime = solver.total_time ?? 10.0;
  const numSteps = Math.min(Math.max(Math.round(solver.time_steps ?? 100), 10), 60);

  // Applied load: magnitude of the top traction BC (default 1 MPa).
  const tractions = ((sim?.boundary_conditions?.displacement ?? []) as unknown as Array<{ type: string; value: unknown }>)
    .filter((b) => b.type === "traction");
  const P0 = Math.abs(typeof tractions[0]?.value === "number" ? (tractions[0].value as number) : -1e6) || 1e6;

  const G = E / (2 * (1 + nu));
  const lambda = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const Kv = lambda + 2 * G;
  const M = 1 / (phi / K_F + (alpha - phi) / K_S);
  const storage = (alpha * alpha) / Kv + 1 / M;
  const cv = k / (muF * storage);
  const gamma = (alpha * M) / (Kv + alpha * alpha * M);
  const p0 = gamma * P0;
  const settlementFinal = (P0 * H) / Kv;

  const nFourier = 40;
  const Ms = Array.from({ length: nFourier }, (_, n) => ((2 * n + 1) * Math.PI) / 2);
  const zN = 0.5; // monitoring point at mid-depth

  const times: number[] = [];
  const pressure: number[] = [];
  const displacement: number[] = [];
  const vonMises: number[] = [];
  const dt = totalTime / numSteps;
  for (let i = 0; i <= numSteps; i++) {
    const t = parseFloat((i * dt).toFixed(6));
    const T = H > 0 ? (cv * t) / (H * H) : 0;
    let pSeries = 0;
    let uSeries = 0;
    for (const Mn of Ms) {
      const e = Math.exp(-(Mn * Mn) * T);
      pSeries += (2 / Mn) * Math.sin(Mn * zN) * e;
      uSeries += (2 / (Mn * Mn)) * e;
    }
    const p = Math.max(0, p0 * pSeries);
    times.push(t);
    pressure.push(parseFloat(p.toFixed(2)));
    displacement.push(parseFloat((settlementFinal * (1 - uSeries)).toFixed(10)));
    vonMises.push(parseFloat((((2 * G) / Kv) * Math.abs(alpha * p - P0)).toFixed(2)));
  }

  // Deterministic least-squares of ln(p) vs t over the decaying part (p>0).
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  const ys: number[] = [];
  for (let i = 0; i < times.length; i++) {
    if (pressure[i] > 1e-6) {
      const x = times[i];
      const y = Math.log(pressure[i]);
      ys.push(y);
      n++; sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
  }
  let slope: number | null = null;
  let intercept: number | null = null;
  let r2: number | null = null;
  let tau: number | null = null;
  let p0Fit: number | null = null;
  let cvFitted: number | null = null;
  if (n >= 3) {
    const denom = n * sxx - sx * sx;
    if (Math.abs(denom) > 1e-30) {
      slope = (n * sxy - sx * sy) / denom;
      intercept = (sy - slope * sx) / n;
      const yMean = sy / n;
      let ssTot = 0, ssRes = 0, idx = 0;
      for (let i = 0; i < times.length; i++) {
        if (pressure[i] > 1e-6) {
          const yhat = slope * times[i] + intercept;
          ssRes += (ys[idx] - yhat) ** 2;
          ssTot += (ys[idx] - yMean) ** 2;
          idx++;
        }
      }
      r2 = ssTot > 0 ? 1 - ssRes / ssTot : null;
      if (slope < 0) {
        tau = -1 / slope;
        p0Fit = Math.exp(intercept);
        // First Terzaghi mode decays at rate (pi/2)^2 * cv / H^2 = 1/tau
        cvFitted = (H * H) / (tau * (Math.PI / 2) ** 2);
      }
    }
  }

  return {
    simulation_id: id,
    monitoring_point: { x: (geo.length ?? 1) / 2, y: (geo.width ?? 1) / 2, z: H * zN },
    arima: {
      order: null,
      aic: null,
      bic: null,
      fitted_values: [],
      forecast: [],
      forecast_times: [],
      error: "ARIMA/SARIMAX requer o backend Python (statsmodels).",
    },
    change_points: { pressure: [], displacement: [] },
    exponential_fit: {
      p0: p0Fit !== null ? parseFloat(p0Fit.toFixed(2)) : null,
      tau: tau !== null ? parseFloat(tau.toFixed(4)) : null,
      r_squared: r2 !== null ? parseFloat(r2.toFixed(4)) : null,
      cv_analytical: parseFloat(cv.toFixed(8)),
      cv_fitted: cvFitted !== null ? parseFloat(cvFitted.toFixed(8)) : null,
    },
    regression: {
      slope: slope !== null ? parseFloat(slope.toFixed(6)) : null,
      intercept: intercept !== null ? parseFloat(intercept.toFixed(6)) : null,
      r_squared: r2 !== null ? parseFloat(r2.toFixed(4)) : null,
    },
    time_series_data: { times, pressure, displacement, von_mises: vonMises },
  };
}

export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ detail: "Missing simulation id" }, { status: 400 });
  }

  // Backend proxy (real FEM/statsmodels time-series) when available.
  const backendResp = await proxyToBackend(`/api/v1/timeseries/${id}`);
  if (backendResp && backendResp.ok) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // No backend: compute the real analytical time-series from the simulation's
  // own material/geometry. Requires the simulation record to exist.
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json(
      { detail: `Simulação não encontrada: ${id}. A análise de séries temporais usa os parâmetros físicos da simulação.` },
      { status: 404 },
    );
  }
  return NextResponse.json(computeTimeSeries(sim, id));
}
