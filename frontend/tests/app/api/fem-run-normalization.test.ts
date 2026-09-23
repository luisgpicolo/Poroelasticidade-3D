/**
 * Modo External FEM: o que o backend lista tem de chegar pronto para a interface.
 *
 * `GET /api/v1/simulations` junta `/api/v1/simulations/` (bloco `config`) e
 * `/api/v1/solver/list` (seis escalares). Esses itens iam para a lista e para o
 * `localStorage` sem `geometry_type` nem `solver_settings` — o /dashboard
 * crashava em `capitalize(sim.geometry_type)` e a página de resultado crashava
 * em `cached.solver_settings.solver_type`.
 *
 * `GET /api/v1/simulations/<fem-id>` respondia 404 (com o erro de rede no
 * console) para uma execução que a própria listagem mostrava: quem abria o
 * resultado por URL direta, recarga ou nova aba dependia do que o navegador
 * tivesse guardado.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/solver/_solver-store", () => ({
  solverStore: { getResults: vi.fn(() => undefined), setResults: vi.fn() },
}));

import { GET as listSimulations } from "@/app/api/v1/simulations/route";
import { GET as getSimulation } from "@/app/api/v1/simulations/[id]/route";

const SOLVER_LIST_ITEM = {
  id: "fem-1790124728312",
  name: "FEniCSx TET10 — fenicsx_biot",
  status: "completed",
  solver_type: "fenicsx_biot",
  element_type: "tet10",
  total_steps: 20,
  elapsed_seconds: 29.79,
  created_at: "2026-09-23T00:52:08Z",
};

const CRUD_ITEM = {
  id: "964f9262-9d0f-4f0c-90af-c8331e7e8801",
  name: "fase4-run",
  status: "COMPLETED",
  created_at: "2026-09-23T01:03:09.772618+00:00",
  config: {
    geometry: { length: 1, width: 1, height: 10 },
    material: { name: "custom", E: 1e7, nu: 0.3, k_perm: 1e-12, porosity: 0.3, biot_coefficient: 1, biot_modulus: 1.2e10 },
    boundary_conditions: [{ bc_type: "NEUMANN", field: "DISPLACEMENT", region: "bottom", value: -1e6 }],
    dt: 1,
    t_end: 5,
  },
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

describe("GET /api/v1/simulations in External FEM mode", () => {
  it("normalizes every backend item before it reaches the interface", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/simulations/")) return json({ items: [CRUD_ITEM] });
      if (url.endsWith("/api/v1/solver/list")) return json([SOLVER_LIST_ITEM]);
      return json({}, 404);
    }) as unknown as typeof fetch;

    const response = await listSimulations();
    const items = (await response.json()) as Array<Record<string, unknown>>;

    const fromBackend = items.filter((item) =>
      [CRUD_ITEM.id, SOLVER_LIST_ITEM.id].includes(item.id as string),
    );
    expect(fromBackend).toHaveLength(2);
    for (const item of fromBackend) {
      // Exatamente os campos cuja ausência derrubava /dashboard e /simulations/<id>.
      expect(typeof item.geometry_type).toBe("string");
      expect(item.solver_settings).toBeTruthy();
      expect(item.config).toBeUndefined();
      expect(["completed", "running", "pending", "failed", "cancelled"]).toContain(item.status);
    }
  });

  it("keeps serving the seeded catalogue when the backend is unreachable", async () => {
    globalThis.fetch = vi.fn(async () => json({}, 503)) as unknown as typeof fetch;

    const items = (await (await listSimulations()).json()) as Array<Record<string, unknown>>;

    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(typeof item.geometry_type).toBe("string");
  });
});

describe("GET /api/v1/simulations/<fem-id>", () => {
  const request = (id: string) =>
    getSimulation(new Request(`http://localhost/api/v1/simulations/${id}`) as never, {
      params: Promise.resolve({ id }),
    });

  it("answers from the FEniCSx backend, enriched with the run parameters", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/solver/status/")) {
        return json({
          simulation_id: SOLVER_LIST_ITEM.id,
          status: "completed",
          step: 20,
          total_steps: 20,
          progress: 100,
          solver_type: "fenicsx_biot",
          element_type: "tet10",
          created_at: SOLVER_LIST_ITEM.created_at,
        });
      }
      if (url.includes("/solver/results/") && url.endsWith("/parameters")) {
        return json({ simulation_id: SOLVER_LIST_ITEM.id, parameters: RUN_PARAMETERS });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;

    const response = await request(SOLVER_LIST_ITEM.id);
    expect(response.status).toBe(200);
    const simulation = await response.json();

    expect(simulation.id).toBe(SOLVER_LIST_ITEM.id);
    expect(simulation.geometry_type).toBe("block");
    expect(simulation.solver_settings.solver_type).toBe("fenicsx_biot");
    expect(simulation.solver_settings.element_type).toBe("tet10");
    expect(simulation.material_properties.young_modulus).toBe(14.4e9);
    expect(simulation.geometry_parameters).toEqual({ length: 1, width: 1, height: 10 });
  });

  it("still describes the run when the backend kept no parameters", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/solver/status/")) {
        return json({ status: "completed", total_steps: 20, solver_type: "fenicsx_biot", element_type: "tet10" });
      }
      return json({ detail: "kept no solver parameters" }, 404);
    }) as unknown as typeof fetch;

    const simulation = await (await request(SOLVER_LIST_ITEM.id)).json();

    expect(simulation.geometry_type).toBe("block");
    expect(simulation.material_properties).toBeUndefined();
  });

  it("does not ask the CRUD endpoint about an id it cannot answer for", async () => {
    const fetched: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      fetched.push(String(input));
      return json({ detail: "unknown" }, 404);
    }) as unknown as typeof fetch;

    // Um id de execução do navegador não é UUID: a rota CRUD do FastAPI só
    // responderia 422, uma vez por carregamento de página.
    const response = await request("fem-1790092914665-tet10");

    expect(response.status).toBe(404);
    expect(fetched).toEqual([]);
  });

  it("says plainly that nobody has the run, instead of a bare 404", async () => {
    globalThis.fetch = vi.fn(async () => json({ detail: "unknown" }, 404)) as unknown as typeof fetch;

    const response = await request("fem-1");
    expect(response.status).toBe(404);
    expect((await response.json()).detail).toMatch(/Neither this server nor the FEniCSx backend/);
  });
});
