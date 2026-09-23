/**
 * NEW-2 — o contrato de criação mudou: `POST /api/v1/simulations/` do FastAPI
 * passou a listar `boundary_conditions` como campo obrigatório (BE-R-02), e um
 * corpo sem essa chave — que antes criava a simulação — volta 422. O acordo é
 * que o backend volte a aceitar a omissão com padrões, mas o frontend não pode
 * DEPENDER disso: quem cria uma simulação daqui manda as condições sempre.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { postMock } = vi.hoisted(() => ({ postMock: vi.fn() }));

vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  const instance = {
    get: vi.fn(),
    post: postMock,
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  };
  const stub = { create: () => instance, isAxiosError: actual.default.isAxiosError };
  return { default: stub, ...stub };
});

import { apiClient } from "@/lib/api-client";
import { hasValidBoundaryConditions } from "@/lib/boundary-conditions";
import { isColumnGeometry } from "@/lib/geometry-type";
import type { SimulationCreate } from "@/types/simulation";

const PAYLOAD = {
  name: "Custom block",
  geometry_type: "block",
  geometry_parameters: { length: 1, width: 1, height: 10 },
  material_properties: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 1.9e-13,
    biot_coefficient: 0.79,
    porosity: 0.19,
    fluid_viscosity: 1e-3,
  },
  solver_settings: { time_steps: 5, total_time: 10, convergence_tolerance: 1e-8 },
} as unknown as SimulationCreate;

function sentBody() {
  return postMock.mock.calls.at(-1)![1] as SimulationCreate;
}

describe("createSimulation — boundary conditions are never omitted", () => {
  beforeEach(() => {
    postMock.mockReset();
    postMock.mockResolvedValue({ data: { id: "sim-1" } });
  });

  it("fills valid boundary conditions when the caller sends none", async () => {
    await apiClient.createSimulation(PAYLOAD);

    const body = sentBody();
    expect(hasValidBoundaryConditions(body.boundary_conditions)).toBe(true);
    // O conjunto é o da consolidação confinada: topo engastado, base drenada.
    const bc = body.boundary_conditions!;
    expect(bc.displacement.find((b) => b.type === "displacement")).toMatchObject({
      face: "top",
      value: [0, 0, 0],
    });
    expect(bc.pressure.find((b) => b.type === "pressure")).toMatchObject({ face: "bottom", value: 0 });
    expect(isColumnGeometry(body.geometry_type)).toBe(true);
  });

  it("uses the run's own load magnitude for the base traction", async () => {
    await apiClient.createSimulation({
      ...PAYLOAD,
      solver_settings: { ...PAYLOAD.solver_settings, load_magnitude: 4e6 } as never,
    });

    const traction = sentBody().boundary_conditions!.displacement.find((b) => b.type === "traction");
    expect(traction).toMatchObject({ face: "bottom", value: -4e6 });
  });

  it("keeps the caller's boundary conditions when they are usable", async () => {
    const mine = {
      displacement: [{ type: "displacement" as const, face: "top", value: [0, 0, 0] }],
      pressure: [{ type: "pressure" as const, face: "bottom", value: 0 }],
    };
    await apiClient.createSimulation({ ...PAYLOAD, boundary_conditions: mine });

    expect(sentBody().boundary_conditions).toEqual(mine);
  });

  it("replaces an unusable value rather than forwarding it", async () => {
    await apiClient.createSimulation({
      ...PAYLOAD,
      boundary_conditions: { displacement: [], pressure: [] },
    });

    expect(hasValidBoundaryConditions(sentBody().boundary_conditions)).toBe(true);
    expect(sentBody().boundary_conditions!.pressure.length).toBeGreaterThan(0);
  });
});
