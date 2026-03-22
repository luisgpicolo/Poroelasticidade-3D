import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { lstmStore } from "../_timeseries-store";

/**
 * GET  /api/v1/timeseries/lstm?id=<run_id>
 *   Returns LSTM results for the given run ID.
 *
 * POST /api/v1/timeseries/lstm
 *   Starts LSTM training/prediction.
 *   When BACKEND_URL is set, proxies to FastAPI.
 *   Otherwise runs simulated in-memory analysis.
 *   Body: { simulation_id, run_id?, lookback?, hidden_size?, epochs?, ... }
 */

// ── GET: return cached LSTM results ─────────────────────────────────────────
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
    `/api/v1/timeseries/lstm?id=${id}`,
  );
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // ── No backend — read from in-memory store ──────────────────────────────
  const data = lstmStore.getResults(id);
  if (!data) {
    return NextResponse.json(
      {
        status: "not_found",
        message: `No LSTM results for run '${id}'. POST to /api/v1/timeseries/lstm to start.`,
      },
      { status: 404 },
    );
  }

  return NextResponse.json({ status: "ok", ...data });
}

// ── POST: launch LSTM training ──────────────────────────────────────────────
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    // ── Try backend proxy first ───────────────────────────────────────────
    const backendResp = await proxyToBackend("/api/v1/timeseries/lstm", {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // ── No backend — simulated in-memory LSTM ─────────────────────────────
    const simulationId: string =
      body.simulation_id ?? body.simulationId ?? "sim-default";
    const runId: string = body.run_id ?? body.runId ?? `lstm-${Date.now()}`;
    const lookback: number = body.lookback ?? 20;
    const hiddenSize: number = body.hidden_size ?? body.hiddenSize ?? 64;
    const epochs: number = body.epochs ?? 200;
    const forecastHorizon: number =
      body.forecast_horizon ?? body.forecastHorizon ?? 20;

    // Set initial progress
    lstmStore.setProgress(runId, {
      status: "running",
      progress: 0,
      message: "LSTM training started...",
      run_id: runId,
      simulation_id: simulationId,
    });

    // Simulate async LSTM training with progress updates
    const runLstm = async () => {
      const totalSteps = 10;
      const phases = [
        "Preparing data and sliding windows...",
        "Normalizing features (MinMaxScaler)...",
        "Initializing LSTM model (2 layers, hidden=64)...",
        "Training epoch 1-20...",
        "Training epoch 21-50...",
        "Training epoch 51-100...",
        "Training epoch 101-150...",
        "Evaluating on test set...",
        "Running MC-Dropout forecasting (50 passes)...",
        "Computing metrics and confidence intervals...",
      ];

      for (let i = 0; i < totalSteps; i++) {
        await new Promise((r) => setTimeout(r, 800));
        lstmStore.setProgress(runId, {
          status: "running",
          progress: Math.round(((i + 1) / totalSteps) * 100),
          message: phases[i] || `Step ${i + 1}/${totalSteps}`,
          run_id: runId,
          simulation_id: simulationId,
          current_step: i + 1,
          total_steps: totalSteps,
        });
      }

      // Generate plausible LSTM predictions (pressure decay curve with noise)
      const timeSteps: number[] = [];
      const observed: number[] = [];
      const predicted: number[] = [];
      const lowerCI: number[] = [];
      const upperCI: number[] = [];
      const basePressure = 15e6; // 15 MPa initial pore pressure
      for (let t = 0; t < lookback + forecastHorizon; t++) {
        const tNorm = t / (lookback + forecastHorizon);
        const trueVal =
          basePressure * Math.exp(-1.2 * tNorm) * (1 + 0.05 * Math.sin(6 * tNorm));
        const noise = (Math.random() - 0.5) * basePressure * 0.01;
        timeSteps.push(t);
        if (t < lookback) {
          observed.push(parseFloat((trueVal + noise).toFixed(1)));
          predicted.push(parseFloat((trueVal + noise * 0.3).toFixed(1)));
        } else {
          observed.push(parseFloat((trueVal + noise).toFixed(1)));
          predicted.push(parseFloat((trueVal).toFixed(1)));
        }
        const ciWidth = basePressure * 0.02 * (1 + (t >= lookback ? (t - lookback) * 0.05 : 0));
        lowerCI.push(parseFloat((predicted[t] - ciWidth).toFixed(1)));
        upperCI.push(parseFloat((predicted[t] + ciWidth).toFixed(1)));
      }

      // Store simulated LSTM results
      lstmStore.setResults(runId, {
        simulation_id: simulationId,
        run_id: runId,
        completed: true,
        created_at: new Date().toISOString(),
        model: {
          architecture: "LSTM",
          input_size: 3,
          hidden_size: hiddenSize,
          num_layers: 2,
          dropout: 0.2,
          lookback,
          device: "cpu",
        },
        training_history: {
          epochs_trained: epochs,
          final_train_loss: 0.00042,
          final_val_loss: 0.00068,
          loss_curve: Array.from({ length: 10 }, (_, i) => ({
            epoch: Math.round(((i + 1) / 10) * epochs),
            train_loss: parseFloat((0.05 * Math.exp(-0.3 * (i + 1))).toFixed(5)),
            val_loss: parseFloat((0.06 * Math.exp(-0.28 * (i + 1))).toFixed(5)),
          })),
        },
        metrics: {
          mse: 0.00015,
          mae: 0.0089,
          mape: 2.34,
          r_squared: 0.987,
        },
        predictions: {
          forecast_horizon: forecastHorizon,
          mc_dropout_samples: 50,
          time_steps: timeSteps,
          observed,
          predicted,
          lower_ci_95: lowerCI,
          upper_ci_95: upperCI,
        },
        message:
          "LSTM training and forecasting completed (in-memory simulation).",
      });

      lstmStore.clearProgress(runId);
    };

    // Fire and forget
    runLstm().catch(() => {
      lstmStore.setProgress(runId, {
        status: "error",
        progress: 0,
        message: "LSTM training failed.",
        run_id: runId,
      });
    });

    return NextResponse.json({
      status: "started",
      run_id: runId,
      simulation_id: simulationId,
      message:
        "LSTM training started. Poll GET /api/v1/timeseries/lstm/status?id=<run_id> for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error starting LSTM training";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
