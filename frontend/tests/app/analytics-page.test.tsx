import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, waitFor, cleanup, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

import AnalyticsPage from "@/app/analytics/page";
import type { SurrogateModel } from "@/types/analytics";

/**
 * Regression test for the "Desempenho" bar chart bug: axes render but zero
 * bars appear. Root cause (confirmed by an isolated Recharts repro against
 * the real `recharts` package, not a mock): the `<Bar>` in the Desempenho
 * chart relies on Recharts' default mount animation (`isAnimationActive`
 * defaults to `true`), which tweens bar height/y via `react-smooth`. In this
 * test environment (no `requestAnimationFrame` loop driving the tween) the
 * animation never advances past its initial "from" frame, so
 * `<g class="recharts-bar-rectangle">` stays completely empty — no <path>
 * child at all. The same class of failure (animation reset before it can
 * settle) is what produces persistently invisible bars in the real browser
 * when the page re-renders before the entrance animation completes, since
 * `perfData` is a fresh array on every render.
 *
 * The fix is `isAnimationActive={false}` on the Bar (matching the pattern
 * already used for the Scatter marks in app/optimization/page.tsx and
 * required anyway by wave rule #10: motion is opacity/transform only, never
 * a Recharts attribute tween).
 */

vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getSurrogateModels: vi.fn(),
    getSensitivityAnalysis: vi.fn(),
    trainSurrogateModel: vi.fn(),
  },
}));

import { apiClient } from "@/lib/api-client";

const MODELS: SurrogateModel[] = [
  {
    id: "sm-gp",
    name: "Gaussian Process",
    model_type: "gaussian_process",
    r2_score: 0.999989,
    mae: 102.05,
    rmse: 334.49,
    training_samples: 350,
    input_parameters: ["permeability", "young_modulus"],
    output_parameters: ["pressure", "displacement"],
    created_at: "2026-07-09T21:26:43.143775+00:00",
  },
  {
    id: "sm-mlp",
    name: "MLP",
    model_type: "mlp_neural_network",
    r2_score: 0.999617,
    mae: 1204.01,
    rmse: 2104.78,
    training_samples: 350,
    input_parameters: ["permeability", "young_modulus"],
    output_parameters: ["pressure", "displacement"],
    created_at: "2026-07-09T21:26:43.143775+00:00",
  },
  {
    id: "sm-rf",
    name: "Random Forest",
    model_type: "random_forest",
    r2_score: 0.989753,
    mae: 5774.05,
    rmse: 11390.99,
    training_samples: 350,
    input_parameters: ["permeability", "young_modulus"],
    output_parameters: ["pressure", "displacement"],
    created_at: "2026-07-09T21:26:43.143775+00:00",
  },
];

/** No-op ResizeObserver — Recharts' ResponsiveContainer just needs the
 * constructor to exist; the initial size comes from getBoundingClientRect. */
class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  );
}

describe("AnalyticsPage — Desempenho bar chart", () => {
  const originalRO = globalThis.ResizeObserver;
  const originalGBCR = Element.prototype.getBoundingClientRect;

  beforeEach(() => {
    vi.mocked(apiClient.getSurrogateModels).mockResolvedValue(MODELS);
    vi.mocked(apiClient.getSensitivityAnalysis).mockResolvedValue({
      model_id: "",
      method: "sobol",
      parameters: [],
      computed_at: "",
    });

    // @ts-expect-error test polyfill
    globalThis.ResizeObserver = MockResizeObserver;
    // Give ONLY Recharts' own `.recharts-responsive-container` div a
    // stable, non-zero box so ResponsiveContainer sizes its chart instead
    // of collapsing to 0x0 (the jsdom default). Everything else keeps
    // jsdom's native (all-zero) getBoundingClientRect — in particular the
    // axis <text> ticks, whose own zero-size boxes are what let Recharts'
    // label-overlap avoidance keep every tick instead of thinning them out.
    Element.prototype.getBoundingClientRect = function (
      this: Element
    ): DOMRect {
      if (this.classList?.contains("recharts-responsive-container")) {
        return {
          width: 600,
          height: 240,
          top: 0,
          left: 0,
          bottom: 240,
          right: 600,
          x: 0,
          y: 0,
          toJSON() {},
        } as DOMRect;
      }
      return originalGBCR.call(this);
    };
  });

  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = originalRO;
    Element.prototype.getBoundingClientRect = originalGBCR;
    vi.clearAllMocks();
  });

  it("renders one visible bar per model with a known R² (not zero bars)", async () => {
    const { container } = renderWithClient(<AnalyticsPage />);

    // Wait for the actual chart: an absent placeholder can also mean that the
    // initial request has not resolved, so it is not a readiness signal.
    await waitFor(() => {
      expect(container.querySelector("svg.recharts-surface")).toBeTruthy();
    });

    const chartSvg = container.querySelector("svg.recharts-surface");
    expect(chartSvg).toBeTruthy();
    // The guide must be able to attach to the rendered cards, not just JSX props.
    for (const target of ['analytics-models', 'analytics-performance', 'analytics-sensitivity']) {
      expect(container.querySelector(`[data-guide="${target}"]`)).toBeInTheDocument();
    }

    // The axes ARE expected to render regardless of the bug — assert them
    // as a control so a failure below can't be blamed on "nothing rendered".
    const xTicks = chartSvg!.querySelectorAll(
      ".recharts-xAxis .recharts-cartesian-axis-tick"
    );
    expect(xTicks.length).toBe(MODELS.length);

    // The actual bug: the bar shapes themselves.
    const barPaths = chartSvg!.querySelectorAll(
      ".recharts-bar-rectangle path"
    );
    expect(barPaths.length).toBe(MODELS.length);

    // Every rendered bar must have a real, positive height — not a
    // degenerate 0-height path left behind by a stuck entrance animation.
    barPaths.forEach((path) => {
      const height = Number(path.getAttribute("height"));
      expect(height).toBeGreaterThan(0);
    });
  });

  it("reports the backend training response to the person who starts training", async () => {
    vi.mocked(apiClient.trainSurrogateModel).mockResolvedValue({
      status: "completed",
      message: "Pre-trained surrogate models have measured results available. Training new models requires the Python backend.",
    } as never);
    renderWithClient(<AnalyticsPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Train New Model" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Training new models requires the Python backend."
    );
  });
});
