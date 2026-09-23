/**
 * Série temporal de uma execução FEM real.
 *
 * Selecionar a execução `fem-*` devolvia 422 "No verified analytical solution
 * is available. FEM results must come from its worker." — uma recusa correta
 * sobre o caminho errado: o resultado do worker ESTAVA disponível
 * (`GET /api/v1/solver/results/{id}` traz `probes.probe_lines`, a linha central
 * de 50 pontos com pressão, deslocamento e von Mises por passo) e ninguém o lia.
 *
 * Contrato: a história de sondas do worker é consumida como está; quando ela
 * realmente não existe, a mensagem diz isso em inglês e orienta — nada é
 * substituído por física analítica não verificada para aquele caso.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/app/api/v1/solver/_solver-store", () => ({
  solverStore: { getResults: vi.fn(() => undefined), setResults: vi.fn() },
}));

import { GET, POST } from "@/app/api/v1/timeseries/[id]/route";

const RUN_ID = "fem-1790124728312";

const LISTED_RUN = {
  id: RUN_ID,
  name: "FEniCSx TET10 — fenicsx_biot",
  status: "completed",
  geometry_type: "block",
  solver_settings: { solver_type: "fenicsx_biot", element_type: "tet10", time_steps: 3 },
};

/** Uma linha de sondas com a mesma forma que `build_fem_payload` exporta. */
function probePayload() {
  const positions = [0, 5, 10];
  const timesteps = [0, 1, 2, 3].map((step) => ({
    time: step * 2.5,
    step,
    displacement_z: positions.map((_, i) => -1e-4 * (step + 1) * (i + 1)),
    pressure: positions.map((_, i) => 1e6 * Math.exp(-0.4 * step) * (i + 1) / 3),
    von_mises: positions.map((_, i) => 1e5 * (step + 1) * (i + 1)),
  }));
  return {
    simulation_id: RUN_ID,
    solver_type: "fenicsx_biot",
    element_type: "tet10",
    status: "completed",
    parameters: { E: 14.4e9, H: 10, num_steps: 3 },
    probes: { probe_lines: [{ id: "center", label: "FEM centre line", x: 0.5, y: 0.5, positions, timesteps }] },
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function post(id: string, body: unknown) {
  return POST(
    new NextRequest(`http://localhost/api/v1/timeseries/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

const realFetch = globalThis.fetch;
const realBackend = process.env.BACKEND_URL;

beforeEach(() => {
  process.env.BACKEND_URL = "http://backend:8000";
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realBackend === undefined) delete process.env.BACKEND_URL;
  else process.env.BACKEND_URL = realBackend;
  vi.restoreAllMocks();
});

describe("time-series of a FEniCSx run", () => {
  it("reads the probe history the worker stored", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes(`/solver/results/${RUN_ID}`) ? json(probePayload()) : json({}, 404),
    ) as unknown as typeof fetch;

    const response = await post(RUN_ID, { simulation: LISTED_RUN });
    expect(response.status).toBe(200);
    const data = await response.json();

    expect(data.simulation_id).toBe(RUN_ID);
    expect(data.solver_type).toBe("fenicsx_biot");
    expect(data.time_series_data.times).toEqual([0, 2.5, 5, 7.5]);
    expect(data.time_series_data.pressure).toHaveLength(4);
    expect(data.monitoring_point.z).toBe(5);
    // O ajuste é calculado a partir da série real, não anunciado como ARIMA.
    expect(data.regression.slope).toBeLessThan(0);
    expect(data.arima.error).toMatch(/requires the Python backend/);
  });

  it("works without any local record, straight from a direct GET", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes(`/solver/results/${RUN_ID}`) ? json(probePayload()) : json({}, 404),
    ) as unknown as typeof fetch;

    const response = await GET(
      new NextRequest(`http://localhost/api/v1/timeseries/${RUN_ID}`),
      { params: Promise.resolve({ id: RUN_ID }) },
    );

    expect(response.status).toBe(200);
    expect((await response.json()).time_series_data.times).toHaveLength(4);
  });

  it("says honestly, in English, when the run stored no probe history", async () => {
    globalThis.fetch = vi.fn(async () => json({ detail: "unknown" }, 404)) as unknown as typeof fetch;

    const response = await post(RUN_ID, { simulation: LISTED_RUN });
    expect(response.status).toBe(422);
    const { detail } = await response.json();

    expect(detail).toMatch(/no probe history stored/);
    expect(detail).toMatch(/re-run it/i);
    expect(detail).not.toMatch(/No verified analytical solution/);
  });
});

describe("probe curves of a FEniCSx run", () => {
  it("serves the worker's stored centre line instead of refusing", async () => {
    const { GET: probes } = await import("@/app/api/v1/simulations/[id]/probes/route");
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes(`/solver/results/${RUN_ID}`) ? json(probePayload()) : json({}, 404),
    ) as unknown as typeof fetch;

    const response = await probes(
      new Request(`http://localhost/api/v1/simulations/${RUN_ID}/probes`),
      { params: Promise.resolve({ id: RUN_ID }) },
    );

    expect(response.status).toBe(200);
    expect((await response.json()).probe_lines).toHaveLength(1);
  });

  it("says why, in English, when the worker stored none", async () => {
    const { GET: probes } = await import("@/app/api/v1/simulations/[id]/probes/route");
    globalThis.fetch = vi.fn(async () => json({ detail: "unknown" }, 404)) as unknown as typeof fetch;

    const response = await probes(
      new Request(`http://localhost/api/v1/simulations/${RUN_ID}/probes`),
      { params: Promise.resolve({ id: RUN_ID }) },
    );

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body.reason).toBe("fem_probes_not_stored");
    expect(body.error).toMatch(/no probe history stored/);
  });
});
