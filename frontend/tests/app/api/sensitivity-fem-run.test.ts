/**
 * Sensibilidade de uma execução FEM real.
 *
 * Selecionar "FEniCSx TET10 — fenicsx_biot" e clicar em Run analysis devolvia
 * 422 `{"detail":"The selected simulation has no material properties."}`: o
 * item que vem de `GET /api/v1/solver/list` não carrega material nenhum, e a
 * rota não tinha onde procurá-lo.
 *
 * Os valores com que o worker REALMENTE resolveu estão no bloco `parameters`
 * guardado junto do resultado (`GET /api/v1/solver/results/{id}/parameters`).
 * A análise passa a lê-los. Quando o backend não os tem, a recusa diz qual
 * entrada falta e o que fazer — nunca um padrão silencioso.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/v1/sensitivity/route";

const RUN_ID = "fem-1790124728312";

/** O que a listagem normalizada entrega quando o backend não expõe parâmetros. */
const LISTED_RUN = {
  id: RUN_ID,
  name: "FEniCSx TET10 — fenicsx_biot",
  status: "completed",
  geometry_type: "block",
  solver_settings: { solver_type: "fenicsx_biot", element_type: "tet10", time_steps: 20 },
};

const RUN_PARAMETERS = {
  E: 14.4e9, nu: 0.2, k: 1.9e-13, alpha: 0.79, phi: 0.21, mu_f: 1e-3,
  K_f: 2.2e9, K_s: 36e9, P0: 1e6, H: 10, Lx: 1, Ly: 1,
  total_time: 10, num_steps: 20,
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function request(body: unknown) {
  return new NextRequest("http://localhost/api/v1/sensitivity", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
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

describe("case sensitivity for a FEniCSx run", () => {
  it("runs on the material, height and load the worker actually solved with", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/solver/results/") && url.endsWith("/parameters")) {
        return json({ simulation_id: RUN_ID, parameters: RUN_PARAMETERS });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const response = await POST(request({ case_id: RUN_ID, simulation: LISTED_RUN }));
    expect(response.status).toBe(200);
    const data = await response.json();

    expect(data.analysis_scope.id).toBe(RUN_ID);
    expect(data.analysis_scope.source).toBe("completed_simulation");
    expect(data.analysis_scope.constant_conditions.drainage_height_m).toBe(10);
    expect(data.analysis_scope.constant_conditions.applied_load_pa).toBe(1e6);
    expect(data.analysis_scope.constant_conditions.fluid_viscosity_pa_s).toBe(1e-3);
    expect(data.parameters).toHaveLength(5);
    expect(data.most_influential).toBeTruthy();
  });

  it("refuses with the missing inputs named when the backend has no parameters", async () => {
    globalThis.fetch = vi.fn(async () =>
      json({ detail: "Run kept no solver parameters" }, 404),
    ) as unknown as typeof fetch;

    const response = await POST(request({ case_id: RUN_ID, simulation: LISTED_RUN }));
    expect(response.status).toBe(422);
    const { detail } = await response.json();

    expect(detail).toMatch(/records no material properties/);
    expect(detail).toMatch(/reference Terzaghi case/);
  });

  it("names the one input a partial record is missing", async () => {
    globalThis.fetch = vi.fn(async () => json({}, 404)) as unknown as typeof fetch;

    const response = await POST(
      request({
        case_id: "964f9262-9d0f-4f0c-90af-c8331e7e8801",
        simulation: {
          id: "964f9262-9d0f-4f0c-90af-c8331e7e8801",
          status: "completed",
          geometry_parameters: { height: 10 },
          // Exatamente o que a rota CRUD do FastAPI expõe: sem viscosidade.
          material_properties: {
            young_modulus: 1e7, poisson_ratio: 0.3, permeability: 1e-12,
            biot_coefficient: 1, porosity: 0.3,
          },
          solver_settings: { load_magnitude: 1e6 },
        },
      }),
    );

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toMatch(/does not record fluid viscosity/);
  });
});
