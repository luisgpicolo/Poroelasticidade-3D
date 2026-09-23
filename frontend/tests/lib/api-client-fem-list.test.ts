/**
 * O cliente não pode confiar em campos que o servidor não promete.
 *
 * `getSimulation` fazia `cached.solver_settings.solver_type` sem guarda. Uma
 * execução do backend FEniCSx guardada no `localStorage` não tem
 * `solver_settings`, então abrir `/simulations/<fem-id>` por URL direta,
 * recarga ou nova aba morria em "Cannot read properties of undefined (reading
 * 'solver_type')" antes de qualquer requisição.
 *
 * Contrato: registros já guardados por builds anteriores são normalizados ao
 * serem lidos, e nenhum caminho lê um campo opcional sem guarda.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
}));
vi.mock("axios", () => ({ default: { create: () => http, isAxiosError: () => false } }));

import { apiClient, lsSaveSimulations } from "@/lib/api-client";
import type { Simulation } from "@/types/simulation";

/** O item que `/api/v1/solver/list` produz, tal como builds antigas o salvavam. */
const BACKEND_RUN = {
  id: "fem-1790124728312",
  name: "FEniCSx TET10 — fenicsx_biot",
  status: "completed",
  total_steps: 20,
  created_at: "2026-09-23T00:52:08Z",
} as unknown as Simulation;

beforeEach(() => {
  localStorage.clear();
  http.get.mockReset();
});

describe("opening a backend-owned FEM run", () => {
  it("does not crash on the missing solver settings, and falls back to the cache", async () => {
    lsSaveSimulations([BACKEND_RUN]);
    http.get.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));

    const simulation = await apiClient.getSimulation(BACKEND_RUN.id);

    expect(simulation.id).toBe(BACKEND_RUN.id);
    expect(simulation.name).toBe(BACKEND_RUN.name);
  });

  it("heals a record saved without geometry type or solver settings", async () => {
    lsSaveSimulations([{ ...BACKEND_RUN, solver_type: "fenicsx_biot", element_type: "tet10" } as unknown as Simulation]);
    http.get.mockRejectedValue(new Error("offline"));

    const [simulation] = await apiClient.getSimulations();

    expect(simulation.geometry_type).toBe("block");
    expect(simulation.solver_settings?.solver_type).toBe("fenicsx_biot");
    expect(simulation.solver_settings?.element_type).toBe("tet10");
  });

  it("keeps what only the browser recorded when the server answers too", async () => {
    lsSaveSimulations([
      {
        ...BACKEND_RUN,
        status: "running",
        geometry_type: "heightmap",
        geometry_parameters: { length: 1, width: 1, height: 10, structure: { relief_m: 40 } },
        boundary_conditions: { displacement: [], pressure: [] },
      } as unknown as Simulation,
    ]);
    http.get.mockResolvedValue({
      data: {
        id: BACKEND_RUN.id,
        name: BACKEND_RUN.name,
        status: "completed",
        solver_type: "fenicsx_biot",
        element_type: "tet10",
        parameters: { E: 14.4e9, nu: 0.2, H: 10, Lx: 1, Ly: 1, P0: 1e6 },
      },
    });

    const simulation = await apiClient.getSimulation(BACKEND_RUN.id);

    // O servidor decide o estado e o material com que o worker resolveu...
    expect(simulation.status).toBe("completed");
    expect(simulation.material_properties?.young_modulus).toBe(14.4e9);
    // ...e a forma estrutural que só o navegador tinha continua ali.
    expect(simulation.geometry_parameters).toMatchObject({ structure: { relief_m: 40 } });
    expect(simulation.boundary_conditions).toBeTruthy();
  });

  it("normalizes what the list route serves before anything consumes it", async () => {
    http.get.mockResolvedValue({
      data: [{ id: "fem-1", name: "run", status: "completed", solver_type: "fenicsx_biot" }],
    });

    const [simulation] = await apiClient.getSimulations();

    expect(simulation.geometry_type).toBe("block");
    expect(simulation.solver_settings?.solver_type).toBe("fenicsx_biot");
  });
});
