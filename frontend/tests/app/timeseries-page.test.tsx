import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FE-A-02 — a página não conseguia analisar a simulação que o usuário acabou de
 * rodar: o seletor vinha de um `fetch` cru em /api/v1/simulations (que na Vercel
 * não conhece o run local) e o GET por id devolvia 404.
 * FE-A-06 — rótulos "cv ajustado"/"Intercepto" e erro da API em português.
 * FE-A-13 — voltar para "-- Select a simulation --" mantinha os gráficos antigos.
 * FE-A-14 — cards afirmavam ARIMA/PELT/95% CI que nunca rodaram.
 */

vi.mock("@/lib/api-client", () => ({
  apiClient: { getSimulations: vi.fn() },
}));

vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));

import { apiClient } from "@/lib/api-client";
import TimeSeriesPage from "@/app/timeseries/page";
import type { Simulation } from "@/types/simulation";

const LOCAL_RUN = {
  id: "fem-1790092914665-tet10",
  name: "FEM Solver — TET10",
  status: "completed",
  geometry_type: "cube",
  geometry_parameters: { length: 1, width: 1, height: 1 },
  material_properties: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 190e-15,
    biot_coefficient: 0.79,
    porosity: 0.21,
    fluid_viscosity: 1e-3,
  },
  solver_settings: {
    time_steps: 20,
    total_time: 10,
    convergence_tolerance: 1e-8,
    solver_type: "analytical_terzaghi",
    element_type: "tet10",
  },
  created_at: "2026-09-22T15:33:00.000Z",
} as unknown as Simulation;

/** Resposta real da rota sem backend Python: ajustes determinísticos, ARIMA e
 *  change-points explicitamente não executados. */
const RESULT = {
  simulation_id: LOCAL_RUN.id,
  monitoring_point: { x: 0.5, y: 0.5, z: 0.5 },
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
  exponential_fit: { p0: 3.4e5, tau: 1.2, r_squared: 0.999, cv_analytical: 1.7, cv_fitted: 1.71 },
  regression: { slope: -0.83, intercept: 12.746, r_squared: 0.999 },
  time_series_data: {
    times: [0, 1, 2],
    pressure: [3.4e5, 1.5e5, 6e4],
    displacement: [0, -1e-5, -2e-5],
    von_mises: [1, 2, 3],
  },
};

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const originalRO = globalThis.ResizeObserver;

beforeEach(() => {
  vi.mocked(apiClient.getSimulations).mockResolvedValue([LOCAL_RUN]);
  // @ts-expect-error test polyfill
  globalThis.ResizeObserver = MockResizeObserver;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(RESULT), { status: 200 })),
  );
});

afterEach(() => {
  globalThis.ResizeObserver = originalRO;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function selectTheLocalRun() {
  render(<TimeSeriesPage />);
  const select = await screen.findByLabelText("Select simulation");
  await waitFor(() => expect(select).toHaveTextContent("FEM Solver — TET10"));
  fireEvent.change(select, { target: { value: LOCAL_RUN.id } });
  return select as HTMLSelectElement;
}

describe("TimeSeriesPage", () => {
  it("lists the browser-side run and analyses it by posting the simulation record", async () => {
    await selectTheLocalRun();

    await waitFor(() => {
      expect(vi.mocked(fetch)).toHaveBeenCalled();
    });
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/api/v1/timeseries/${encodeURIComponent(LOCAL_RUN.id)}`);
    expect(init.method).toBe("POST");
    // Sem o corpo a rota não tem os parâmetros físicos do run local: 404.
    expect(JSON.parse(String(init.body))).toEqual({ simulation: LOCAL_RUN });
  });

  it("labels the fitted parameters in English", async () => {
    await selectTheLocalRun();

    expect(await screen.findByText("Fitted cv")).toBeInTheDocument();
    expect(screen.queryByText("cv ajustado")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Log-Linear Regression — ln(p) vs t"));
    expect(await screen.findByText("Intercept:")).toBeInTheDocument();
    expect(screen.queryByText("Intercepto:")).not.toBeInTheDocument();
  });

  it("never presents ARIMA, a 95% CI or a change-point count that did not run", async () => {
    await selectTheLocalRun();

    expect(await screen.findByText("Pressure at Midpoint — measured p(t)")).toBeInTheDocument();
    expect(screen.queryByText(/ARIMA Forecast/)).not.toBeInTheDocument();
    expect(screen.queryByText("95% CI (standard)")).not.toBeInTheDocument();
    expect(screen.queryByText("PELT / Ruptures")).not.toBeInTheDocument();
    expect(screen.queryByText("Pressure CPs:")).not.toBeInTheDocument();
    // A alternativa oferecida pelos canais offline não pode ser o ARIMA, que
    // também não roda aqui.
    expect(screen.queryByText(/available: ARIMA forecasting/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Pressure at Midpoint — measured p(t)"));
    expect(
      await screen.findByText(/ARIMA\/SARIMAX requires the Python backend/),
    ).toBeInTheDocument();
  });

  /**
   * FE-A-02 — o 422 da rota chegava ao `catch` e parava ali: a tela ficava sem
   * gráfico e sem explicação, com apenas os painéis de LSTM/SARIMAX (que falam
   * de outra coisa) visíveis. Uma recusa da API tem de ser LIDA, em inglês, e
   * anunciada como alerta.
   */
  it("shows the API refusal in English when the analysis fails", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({ detail: 'Confined consolidation supports block, cube, box, heightmap domains only; this simulation declares "sphere".' }),
        { status: 422 },
      ),
    );

    await selectTheLocalRun();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Time-series analysis failed");
    expect(alert).toHaveTextContent(/Confined consolidation supports/);
    expect(alert).toHaveTextContent("HTTP 422");
    // Ausência de resultado não pode aparecer como "ainda não escolheu nada".
    expect(
      screen.queryByText("Select a completed simulation to run the analysis."),
    ).not.toBeInTheDocument();
  });

  it("explains a refusal that carries no detail, instead of staying silent", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("<html>gateway</html>", { status: 502 }));

    await selectTheLocalRun();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Time-series analysis failed");
    expect(alert).toHaveTextContent("HTTP 502");
  });

  it("clears the previous result when the selection goes back to empty", async () => {
    const select = await selectTheLocalRun();
    await screen.findByText("Fitted cv");

    fireEvent.change(select, { target: { value: "" } });

    await waitFor(() => {
      expect(screen.queryByText("Fitted cv")).not.toBeInTheDocument();
    });
    expect(
      screen.getByText("Select a completed simulation to run the analysis."),
    ).toBeInTheDocument();
  });
});
