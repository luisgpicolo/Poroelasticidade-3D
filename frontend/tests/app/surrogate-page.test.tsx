import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FE-A-07 — "Train Models" encenava um treinamento: barra de progresso, 0.0% e
 * o selo "Training completed", enquanto a rota respondia 200 dizendo que treinar
 * exige o backend Python. A mensagem nunca aparecia.
 * FE-A-08 — a predição vinha rotulada com a chave crua "analytical_terzaghi" e
 * um card comparava "Surrogate 2.6ms vs FEM 10s" com um 10s literal.
 * FE-A-09 — dois botões de alvo escritos "Max." e duas métricas "R2 - MAX.".
 * FE-A-24 — sliders com abreviações em português.
 * FE-A-27 — uma predição rejeitada não dizia nada e deixava o valor anterior.
 */

vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));

import SurrogatePage from "@/app/surrogate/page";

const RESULTS = {
  status: "ok",
  training_samples: 350,
  test_samples: 75,
  best_model: "gaussian_process",
  feature_names: ["k", "E", "alpha", "phi", "nu"],
  target_names: ["max_displacement", "max_pressure", "consolidation_time"],
  models: {
    gaussian_process: {
      r2: { max_displacement: 1, max_pressure: 0.9999, consolidation_time: 0.9996 },
      mae: { max_displacement: 1e-8, max_pressure: 102, consolidation_time: 0.01 },
      rmse: { max_displacement: 2e-8, max_pressure: 334, consolidation_time: 0.02 },
      training_time_seconds: 3.2,
      inference_time_ms: 2.6,
      speedup_vs_fem: 4559.078,
    },
  },
  predictions_test: { actual: [[1e-5, 3e5, 2]], predicted: { gaussian_process: [[1e-5, 3e5, 2]] } },
};

const TRAIN_MESSAGE =
  "Pretrained surrogate models have measured results available. Training new models requires the Python backend (scikit-learn).";

const ANALYTICAL_PREDICTION = {
  status: "ok",
  input: {},
  predictions: {
    analytical_terzaghi: {
      values: { max_displacement: 1.2461e-5, max_pressure: 3.4e5, consolidation_time: 2.1 },
    },
  },
  message: "Prediction using analytical Terzaghi physics (ML surrogate models require the Python backend).",
};

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const originalRO = globalThis.ResizeObserver;

function mockFetch(handlers: Partial<Record<string, () => Response>> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      const handler = handlers[key];
      if (handler) return handler();
      if (key === "GET /api/v1/surrogate") {
        return new Response(JSON.stringify(RESULTS), { status: 200 });
      }
      if (key === "POST /api/v1/surrogate") {
        return new Response(JSON.stringify({ status: "completed", message: TRAIN_MESSAGE }), {
          status: 200,
        });
      }
      if (key === "POST /api/v1/surrogate/predict") {
        return new Response(JSON.stringify(ANALYTICAL_PREDICTION), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    }),
  );
}

beforeEach(() => {
  // @ts-expect-error test polyfill
  globalThis.ResizeObserver = MockResizeObserver;
  mockFetch();
});

afterEach(() => {
  globalThis.ResizeObserver = originalRO;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("SurrogatePage", () => {
  it("reports what the training endpoint actually did instead of staging a run", async () => {
    render(<SurrogatePage />);
    fireEvent.click(await screen.findByRole("button", { name: /Train Models/ }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      /Training new models requires the Python backend/,
    );
    expect(screen.queryByText("Starting training...")).not.toBeInTheDocument();
    expect(screen.queryByText("0.0%")).not.toBeInTheDocument();
    expect(screen.queryByText("Training completed")).not.toBeInTheDocument();
    expect(screen.getByText("Pretrained results loaded")).toBeInTheDocument();
  });

  it("names each output target distinctly in the buttons and in the expanded metrics", async () => {
    render(<SurrogatePage />);
    await screen.findByText("Model Comparison");

    for (const label of ["Displacement", "Pressure", "Consolidation"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Max." })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Gaussian Process — expand/ }));
    expect(await screen.findByText("R² — Displacement")).toBeInTheDocument();
    expect(screen.getByText("R² — Pressure")).toBeInTheDocument();
    expect(screen.queryByText("R2 - MAX.")).not.toBeInTheDocument();
  });

  it("uses English parameter names on the predictor sliders", async () => {
    render(<SurrogatePage />);
    await screen.findByText("Interactive Predictor");

    expect(screen.getByLabelText("Young's modulus (E)")).toBeInTheDocument();
    expect(screen.getByLabelText("Biot coefficient (alpha)")).toBeInTheDocument();
    expect(screen.getByLabelText("Poisson's ratio (nu)")).toBeInTheDocument();
    expect(screen.queryByLabelText("Mod. Young (E)")).not.toBeInTheDocument();
  });

  it("labels an analytical prediction honestly and drops the invented FEM time", async () => {
    render(<SurrogatePage />);
    await screen.findByText("Interactive Predictor");
    fireEvent.click(screen.getByRole("button", { name: /Predict/ }));

    expect(await screen.findByText("Analytical Terzaghi (closed form)")).toBeInTheDocument();
    expect(screen.queryByText("analytical_terzaghi")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Surrogate inference \(scikit-learn\) requires the Python backend/),
    ).toBeInTheDocument();
    // O card de tempo comparava um surrogate que não produziu este número com
    // um "FEM 10s" literal.
    expect(screen.queryByText("Time Comparison")).not.toBeInTheDocument();
    expect(screen.queryByText("10s")).not.toBeInTheDocument();
  });

  it("shows why a rejected prediction failed and drops the stale result", async () => {
    render(<SurrogatePage />);
    await screen.findByText("Interactive Predictor");
    fireEvent.click(screen.getByRole("button", { name: /Predict/ }));
    await screen.findByText("Analytical Terzaghi (closed form)");

    mockFetch({
      "POST /api/v1/surrogate/predict": () =>
        new Response(
          JSON.stringify({
            status: "error",
            message: "Young's modulus (E) = -5 is outside the supported range (0 < value < 10000000000000, in Pa).",
          }),
          { status: 422 },
        ),
    });
    fireEvent.click(screen.getByRole("button", { name: /Predict/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Young's modulus \(E\) = -5 is outside the supported range/,
    );
    await waitFor(() => {
      expect(screen.queryByText("Analytical Terzaghi (closed form)")).not.toBeInTheDocument();
    });
  });
});
