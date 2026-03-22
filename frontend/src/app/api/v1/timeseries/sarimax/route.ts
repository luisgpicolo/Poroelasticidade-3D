import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { sarimaxStore } from "../_timeseries-store";

/**
 * GET  /api/v1/timeseries/sarimax?id=<run_id>
 *   Returns SARIMAX results for the given run ID.
 *
 * POST /api/v1/timeseries/sarimax
 *   Starts SARIMAX analysis.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise runs simulated in-memory analysis.
 *   Body: { simulation_id, run_id?, n_forecast?, criterion? }
 */

// ── GET: return cached SARIMAX results ──────────────────────────────────────
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");

  if (!id) {
    return NextResponse.json(
      { status: "error", message: "Missing query parameter: id" },
      { status: 400 },
    );
  }

  // ── Try backend proxy first ─────────────────────────────────────────────
  const backendResp = await proxyToBackend(
    `/api/v1/timeseries/sarimax?id=${id}`,
  );
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // ── No backend — read from in-memory store ──────────────────────────────
  const data = sarimaxStore.getResults(id);
  if (!data) {
    return NextResponse.json(
      {
        status: "not_found",
        message: `No SARIMAX results for run '${id}'. POST to /api/v1/timeseries/sarimax to start.`,
      },
      { status: 404 },
    );
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch SARIMAX analysis ───────────────────────────────────────────
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // ── Try backend proxy first ───────────────────────────────────────────
    const backendResp = await proxyToBackend("/api/v1/timeseries/sarimax", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // ── No backend — simulated in-memory SARIMAX ──────────────────────────
    const simulationId: string =
      body.simulation_id ?? body.simulationId ?? "sim-default";
    const runId: string =
      body.run_id ?? body.runId ?? `sarimax-${Date.now()}`;
    const nForecast: number = body.n_forecast ?? body.nForecast ?? 10;
    const criterion: string = body.criterion ?? "aic";

    // Set initial progress
    sarimaxStore.setProgress(runId, {
      status: "running",
      progress: 0,
      message: "SARIMAX analysis started...",
      run_id: runId,
      simulation_id: simulationId,
    });

    // Simulate async SARIMAX analysis with progress updates
    const runSarimax = async () => {
      const phases = [
        { pct: 10, msg: "Detecting seasonal period via FFT..." },
        { pct: 25, msg: "Grid-searching SARIMAX orders (AIC/BIC)..." },
        { pct: 50, msg: "Fitting best SARIMAX model..." },
        { pct: 65, msg: "Computing ACF/PACF diagnostics..." },
        { pct: 75, msg: "Running Ljung-Box residual test..." },
        { pct: 85, msg: "Generating forecasts with confidence intervals..." },
        { pct: 95, msg: "Building QQ-plot and residual statistics..." },
        { pct: 100, msg: "Analysis complete." },
      ];

      for (const phase of phases) {
        await new Promise((r) => setTimeout(r, 600));
        sarimaxStore.setProgress(runId, {
          status: "running",
          progress: phase.pct,
          message: phase.msg,
          run_id: runId,
          simulation_id: simulationId,
        });
      }

      // Generate plausible forecast data
      const forecastValues: number[] = [];
      const forecastLower: number[] = [];
      const forecastUpper: number[] = [];
      const basePressure = 12e6; // 12 MPa
      for (let t = 0; t < nForecast; t++) {
        const trend = basePressure * Math.exp(-0.08 * t);
        const seasonal = basePressure * 0.02 * Math.sin((2 * Math.PI * t) / 4);
        const val = trend + seasonal;
        const ciWidth = basePressure * 0.015 * (1 + t * 0.1);
        forecastValues.push(parseFloat(val.toFixed(1)));
        forecastLower.push(parseFloat((val - ciWidth).toFixed(1)));
        forecastUpper.push(parseFloat((val + ciWidth).toFixed(1)));
      }

      // Store simulated SARIMAX results
      sarimaxStore.setResults(runId, {
        simulation_id: simulationId,
        run_id: runId,
        completed: true,
        created_at: new Date().toISOString(),
        order: [1, 1, 1],
        seasonal_order: [1, 0, 1, 4],
        seasonal_period_detected: 4,
        aic: -245.8,
        bic: -238.2,
        criterion_used: criterion,
        n_forecast: nForecast,
        forecast: {
          values: forecastValues,
          lower_ci_95: forecastLower,
          upper_ci_95: forecastUpper,
        },
        diagnostics: {
          ljung_box: {
            independent_at_005: true,
            p_values: [0.42, 0.38, 0.51, 0.61, 0.55],
          },
          residuals: {
            mean: 0.00012,
            std: 0.0034,
            skewness: -0.12,
            kurtosis: 3.05,
          },
          acf: [1.0, 0.04, -0.08, 0.03, -0.02, 0.01],
          pacf: [1.0, 0.04, -0.09, 0.02, -0.01, 0.005],
        },
        message:
          "SARIMAX analysis completed (in-memory simulation).",
      });

      sarimaxStore.clearProgress(runId);
    };

    // Fire and forget
    runSarimax().catch(() => {
      sarimaxStore.setProgress(runId, {
        status: "error",
        progress: 0,
        message: "SARIMAX analysis failed.",
        run_id: runId,
      });
    });

    return NextResponse.json({
      status: "started",
      run_id: runId,
      simulation_id: simulationId,
      message:
        "SARIMAX analysis started. Poll GET /api/v1/timeseries/sarimax?id=<run_id> for results.",
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error starting SARIMAX analysis";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
