import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/v1/timeseries/[id]/route";

/**
 * FE-A-02 — um run que existe só no navegador (`fem-*` em localStorage) não
 * podia ser analisado: o GET por id procurava um registro que a instância
 * serverless nunca teve e devolvia 404. O POST aceita o registro no corpo,
 * mesmo contrato de /api/v1/sensitivity.
 * FE-A-06/FE-A-14 — as mensagens dos canais que não rodaram estão em inglês e
 * dizem explicitamente que não rodaram.
 */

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
    time_steps: 10,
    total_time: 5,
    convergence_tolerance: 1e-8,
    solver_type: "analytical_terzaghi",
    element_type: "tet10",
  },
  boundary_conditions: {
    displacement: [
      { type: "displacement", face: "top", value: [0, 0, 0] },
      { type: "traction", face: "bottom", value: -1e6 },
    ],
    pressure: [{ type: "pressure", face: "bottom", value: 0 }],
  },
  created_at: "2026-09-22T15:33:00.000Z",
};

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

describe("time-series route for a browser-side simulation", () => {
  it("computes the real history from the simulation sent in the body", async () => {
    const response = await post(LOCAL_RUN.id, { simulation: LOCAL_RUN });
    expect(response.status).toBe(200);
    const data = await response.json();

    expect(data.simulation_id).toBe(LOCAL_RUN.id);
    expect(data.time_series_data.times.length).toBeGreaterThan(2);
    expect(data.time_series_data.pressure.every(Number.isFinite)).toBe(true);
    // Ajustes determinísticos que de fato rodam nesta implantação.
    expect(typeof data.regression.slope).toBe("number");
    expect(typeof data.exponential_fit.tau).toBe("number");
  });

  it("states in English that ARIMA and change-point detection did not run", async () => {
    const data = await (await post(LOCAL_RUN.id, { simulation: LOCAL_RUN })).json();
    expect(data.arima.order).toBeNull();
    expect(data.arima.error).toMatch(/requires the Python backend \(statsmodels\)/);
    expect(data.arima.error).not.toMatch(/requer/);
    expect(data.change_points.error).toMatch(/Change-point detection .* requires the Python backend/);
  });

  it("ignores a mesh-only record in the solver store and computes the history", async () => {
    // A página do solver envia a MALHA sozinha para `POST /simulations/{id}/mesh`;
    // o registro que fica no store não tem sondas. Aceitá-lo aqui respondia 422
    // "No computed probe history available" para a execução recém-rodada.
    const { solverStore } = await import("@/app/api/v1/solver/_solver-store");
    solverStore.setResults(LOCAL_RUN.id, { mesh: { vertices: [0, 0, 0], cells: [] } } as never);
    try {
      const response = await post(LOCAL_RUN.id, { simulation: LOCAL_RUN });
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.time_series_data.times.length).toBeGreaterThan(2);
    } finally {
      solverStore.setResults(LOCAL_RUN.id, null as never);
    }
  });

  it("refuses a body whose simulation is not the requested one", async () => {
    const response = await post("fem-other", { simulation: LOCAL_RUN });
    expect(response.status).toBe(422);
    expect((await response.json()).detail).toMatch(/does not match the requested id/i);
  });

  it("explains how to recover when no record reaches the server", async () => {
    const posted = await post("fem-unknown-run", {});
    expect(posted.status).toBe(404);
    expect((await posted.json()).detail).toMatch(/Send the simulation record in the request body/);

    const got = await GET(
      new NextRequest("http://localhost/api/v1/timeseries/fem-unknown-run"),
      { params: Promise.resolve({ id: "fem-unknown-run" }) },
    );
    expect(got.status).toBe(404);
    expect((await got.json()).detail).toMatch(/exists only in your browser/);
  });
});
