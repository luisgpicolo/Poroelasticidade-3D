import { NextRequest, NextResponse } from "next/server";
import { analyticalSimulation } from "@/lib/analytical-simulation";
import { solverStore } from "../../solver/_solver-store";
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

async function computeTimeSeries(sim: NonNullable<ReturnType<typeof store.get>>, id: string) {
  if (sim.status !== "completed") throw new Error("No completed result for this simulation");
  // O store guarda o que a página do solver mandou, e ela manda a MALHA sozinha
  // (`POST /simulations/{id}/mesh`, modo 1). Aceitar esse registro parcial aqui
  // fazia a análise de uma execução do navegador morrer em "No computed probe
  // history available" — havia história de sondas, só não naquele registro. Só
  // vale o que realmente traz a linha de sondas; o resto recalcula.
  const stored = solverStore.getResults(id);
  const results = stored?.probes?.probe_lines?.length ? stored : await analyticalSimulation(sim);
  const line = results.probes?.probe_lines?.[0];
  if (!line?.positions?.length || !line.timesteps?.length) throw new Error("No computed probe history available");
  const index = Math.floor(line.positions.length / 2);
  const H = line.positions.at(-1) - line.positions[0];
  const cv = results.parameters?.cv ?? null;
  const times: number[] = [], pressure: number[] = [], displacement: number[] = [], vonMises: number[] = [];
  for (const step of line.timesteps) {
    const values = [step.time, step.pressure[index], step.displacement_z[index], step.von_mises[index]];
    if (!values.every(Number.isFinite)) throw new Error("Incomplete or nonfinite probe history");
    times.push(values[0]); pressure.push(values[1]); displacement.push(values[2]); vonMises.push(values[3]);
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
    monitoring_point: { x: line.x ?? null, y: line.y ?? null, z: line.positions[index] },
    solver_type: results.solver_type,
    fit_method: "Log-linear least squares; cv_fitted assumes the late-time first consolidation mode.",
    arima: {
      order: null,
      aic: null,
      bic: null,
      fitted_values: [],
      forecast: [],
      forecast_times: [],
      error:
        "ARIMA/SARIMAX requires the Python backend (statsmodels) and did not run for this simulation.",
    },
    change_points: {
      pressure: [],
      displacement: [],
      error:
        "Change-point detection (PELT/ruptures) requires the Python backend and did not run for this simulation.",
    },
    exponential_fit: {
      p0: p0Fit,
      tau: tau,
      r_squared: r2,
      cv_analytical: cv,
      cv_fitted: cvFitted,
    },
    regression: {
      slope: slope,
      intercept: intercept,
      r_squared: r2,
    },
    time_series_data: { times, pressure, displacement, von_mises: vonMises },
  };
}

export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ detail: "Missing simulation id" }, { status: 400 });
  }

  // No backend proxy: FastAPI publishes no `/api/v1/timeseries/{id}` route
  // (grep for `timeseries` in `backend/src/api` returns nothing), so the call
  // this route used to make could only 404 before reaching the analytical
  // series below — which is the real answer, computed from this simulation's
  // own material and geometry.

  // No backend: compute the real analytical time-series from the simulation's
  // own material/geometry. Requires the simulation record to exist.
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json(
      {
        detail:
          `Simulation not found on the server: ${id}. This run exists only in your browser — ` +
          `reopen /timeseries and pick it from the selector so its physical parameters are sent with the request.`,
      },
      { status: 404 },
    );
  }
  try { return NextResponse.json(await computeTimeSeries(sim, id)); }
  catch (error) { return NextResponse.json({ detail: error instanceof Error ? error.message : "Time series unavailable" }, { status: 422 }); }
}

/**
 * POST /api/v1/timeseries/[id]  body: { simulation }
 *
 * Em nuvem cada invocação serverless tem um store vazio, então a simulação que
 * o usuário acabou de rodar só existe no navegador (`localStorage`). O mesmo
 * recurso que /api/v1/sensitivity já oferece: o cliente envia o registro
 * completo e a análise roda sobre os parâmetros físicos DELE — nada é
 * adivinhado nem substituído por um caso de referência.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ detail: "Missing simulation id" }, { status: 400 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    simulation?: NonNullable<ReturnType<typeof store.get>>;
  };

  const submitted = body.simulation;
  if (submitted && submitted.id !== id) {
    return NextResponse.json(
      { detail: "The submitted simulation does not match the requested id." },
      { status: 422 },
    );
  }
  const sim = store.get(id) ?? submitted;
  if (!sim) {
    return NextResponse.json(
      {
        detail:
          `Simulation not found: ${id}. Send the simulation record in the request body ` +
          `({ "simulation": … }); time-series analysis needs its physical parameters.`,
      },
      { status: 404 },
    );
  }
  try { return NextResponse.json(await computeTimeSeries(sim, id)); }
  catch (error) { return NextResponse.json({ detail: error instanceof Error ? error.message : "Time series unavailable" }, { status: 422 }); }
}
