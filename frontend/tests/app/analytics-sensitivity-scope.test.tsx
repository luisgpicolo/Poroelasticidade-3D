import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FE-A-04 — o seletor "Select a model for sensitivity analysis" prometia índices
 * por modelo, mas a rota devolvia exatamente os mesmos números para GP, MLP, RF,
 * PINN e FNO: eles são do conjunto de treino, não de um surrogate.
 * FE-A-18 — índices negativos (ruído do estimador) desenhados empurravam o eixo
 * para -0.0041 e faziam a barra sumir.
 */

vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getSurrogateModels: vi.fn(),
    getSensitivityAnalysis: vi.fn(),
    trainSurrogateModel: vi.fn(),
  },
}));

vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));

import { apiClient } from "@/lib/api-client";
import AnalyticsPage from "@/app/analytics/page";

const MODELS = [
  {
    id: "sm-gp",
    name: "Gaussian Process",
    model_type: "gaussian_process",
    r2_score: 0.9999,
    mae: 102.05,
    rmse: 334.49,
    training_samples: 350,
    input_parameters: ["permeability"],
    output_parameters: ["pressure"],
    created_at: "2026-07-09T21:26:43.143775+00:00",
  },
];

const SENSITIVITY = {
  model_id: "fem-training-dataset",
  method: "sobol",
  computed_at: "2026-09-22T00:00:00.000Z",
  parameters: [
    { name: "Young Modulus", sensitivity_index: 0.6698, total_effect_index: 0.6566, confidence_interval: [0.62, 0.72] },
    { name: "Biot Coefficient", sensitivity_index: -0.0041, total_effect_index: 0.0102, confidence_interval: [-0.05, 0.05] },
  ],
};

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const originalRO = globalThis.ResizeObserver;

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AnalyticsPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(apiClient.getSurrogateModels).mockResolvedValue(MODELS as never);
  vi.mocked(apiClient.getSensitivityAnalysis).mockResolvedValue(SENSITIVITY as never);
  // @ts-expect-error test polyfill
  globalThis.ResizeObserver = MockResizeObserver;
});

afterEach(() => {
  globalThis.ResizeObserver = originalRO;
  vi.clearAllMocks();
});

describe("AnalyticsPage — sensitivity scope", () => {
  it("loads dataset-level indices without offering a per-model choice", async () => {
    renderPage();

    await waitFor(() => {
      expect(apiClient.getSensitivityAnalysis).toHaveBeenCalledWith("fem-training-dataset");
    });
    expect(
      screen.queryByLabelText("Select a model for sensitivity analysis"),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("Sensitivity of the training dataset")).toBeInTheDocument();
    expect(
      screen.getByText(/Sobol indices over 2 input parameters, shared by every surrogate/),
    ).toBeInTheDocument();
  });

  it("clips the negative estimator noise out of the bars and says so", async () => {
    renderPage();

    const heading = await screen.findByText("Sensitivity of the training dataset");
    fireEvent.click(heading);

    expect(
      await screen.findByText(/These Sobol indices describe the FEM\/Terzaghi training dataset/),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Bars are clipped at 0/)).toBeInTheDocument();
    // O valor assinado continua visível por parâmetro — o truncamento é só do desenho.
    expect(screen.getByText("S=-0.0041")).toBeInTheDocument();
  });
});
