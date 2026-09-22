import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FE-A-05 — rótulos em português nos resultados ("Min Subsidencia",
 * "Solucoes Pareto", "min desl.", "highlighted with a e tamanho maior.").
 * FE-A-25 — o explicador descrevia "Bayesian optimization" numa página cujo
 * próprio cabeçalho diz que Optuna/BoTorch não estão disponíveis.
 * MISSED-FRONTEND-1 — ticks do eixo X como floats crus
 * ("0.00020966914149500498").
 */

vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));

import OptimizationPage from "@/app/optimization/page";

const TRIALS = [
  { number: 0, params: { permeability: 1e-13, young_modulus: 1e10, biot_coefficient: 0.8, porosity: 0.2, poisson_ratio: 0.3 }, displacement: 0.00020966914149500498, consolidation_time: 3.1, state: "COMPLETE" },
  { number: 1, params: { permeability: 2e-13, young_modulus: 2e10, biot_coefficient: 0.7, porosity: 0.25, poisson_ratio: 0.28 }, displacement: 0.0007098969861131274, consolidation_time: 9.4, state: "COMPLETE" },
];

const RESULTS = {
  status: "ok",
  n_trials: 2,
  elapsed_seconds: 0.4,
  pareto_front: TRIALS.map((t) => ({ params: t.params, displacement: t.displacement!, consolidation_time: t.consolidation_time! })),
  best_min_displacement: { params: TRIALS[0].params, value: TRIALS[0].displacement, trial_number: 0 },
  best_max_consolidation: { params: TRIALS[1].params, value: TRIALS[1].consolidation_time, trial_number: 1 },
  all_trials: TRIALS,
  optimization_history: [
    { trial: 0, best_displacement: 0.00020966914149500498 },
    { trial: 1, best_displacement: 0.00020966914149500498 },
  ],
  parameter_importance: {
    displacement: { young_modulus: 0.67, permeability: 0.15, biot_coefficient: -0.0065 },
    consolidation_time: { permeability: 0.59, young_modulus: 0.29 },
  },
};

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const originalRO = globalThis.ResizeObserver;
const originalGBCR = Element.prototype.getBoundingClientRect;

beforeEach(() => {
  // @ts-expect-error test polyfill
  globalThis.ResizeObserver = MockResizeObserver;
  Element.prototype.getBoundingClientRect = function (this: Element): DOMRect {
    if (this.classList?.contains("recharts-responsive-container")) {
      return { width: 600, height: 320, top: 0, left: 0, bottom: 320, right: 600, x: 0, y: 0, toJSON() {} } as DOMRect;
    }
    return originalGBCR.call(this);
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(RESULTS), { status: 200 })),
  );
});

afterEach(() => {
  globalThis.ResizeObserver = originalRO;
  Element.prototype.getBoundingClientRect = originalGBCR;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("OptimizationPage", () => {
  it("writes every result label in English", async () => {
    const { container } = render(<OptimizationPage />);
    await screen.findByText("Pareto front");

    expect(screen.getByText("Min. subsidence")).toBeInTheDocument();
    expect(screen.getByText("Max. stability")).toBeInTheDocument();
    expect(screen.getByText("Pareto solutions")).toBeInTheDocument();
    expect(
      screen.getByText(/Pareto-optimal points are drawn as larger amber diamonds/),
    ).toBeInTheDocument();

    const text = container.textContent ?? "";
    for (const portuguese of [
      "tamanho maior",
      "min desl.",
      "max consol.",
      "Subsidencia",
      "Estabilidade",
      "Solucoes",
      "frente de Pareto",
      "M. Young",
      "Coef. Biot",
      "Coef. Poisson",
    ]) {
      expect(text).not.toContain(portuguese);
    }
  });

  it("describes the deterministic search it actually runs, not Bayesian optimization", async () => {
    render(<OptimizationPage />);
    const summary = await screen.findByText(
      "How this deterministic search works and how to read the results",
    );
    expect(
      screen.queryByText("What Bayesian optimization is and how to read the results"),
    ).not.toBeInTheDocument();

    fireEvent.click(summary);
    expect(
      await screen.findByText(/deterministic, seeded quasi-random sweep of 200 samples/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/adaptive Bayesian optimization \(Optuna\/BoTorch\) needs the Python backend/),
    ).toBeInTheDocument();
  });

  it("formats the Pareto axis ticks instead of printing raw floats", async () => {
    render(<OptimizationPage />);
    const title = await screen.findByText("Pareto front");
    const card = title.closest(".rounded-lg") as HTMLElement;

    await waitFor(() => {
      expect(card.querySelector(".recharts-xAxis")).toBeTruthy();
    });
    const ticks = Array.from(
      card.querySelectorAll(".recharts-xAxis .recharts-cartesian-axis-tick-value tspan"),
    ).map((node) => node.textContent ?? "");
    expect(ticks.length).toBeGreaterThan(0);
    for (const tick of ticks) {
      expect(tick).toMatch(/^-?\d(\.\d+)?e[+-]\d+$/);
    }
    const text = card.textContent ?? "";
    expect(text).not.toContain("0.00020966914149500498");
    expect(text).not.toContain("0.0007098969861131274");
  });

  it("clips negative Sobol importance out of the bars and explains the clipping", async () => {
    render(<OptimizationPage />);
    await screen.findByText("Importance - Displacement");

    expect(await screen.findByText(/Bars are clipped at 0/)).toBeInTheDocument();
  });
});
