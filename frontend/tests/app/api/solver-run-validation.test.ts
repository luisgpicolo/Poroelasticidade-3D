import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { proxyToBackend } = vi.hoisted(() => ({ proxyToBackend: vi.fn() }));
vi.mock("@/app/api/v1/solver/_backend-proxy", () => ({ proxyToBackend }));

import { POST } from "@/app/api/v1/solver/run/route";

const validConfig = {
  geometry: { length: 1, width: 1, height: 10 },
  material: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 1e-13,
    biot_coefficient: 0.79,
    porosity: 0.2,
    fluid_viscosity: 1e-3,
    fluid_bulk_modulus: 2.2e9,
  },
  element_type: "tet10",
  solver: { time_steps: 12, total_time: 100, tolerance: 1e-8, element_size: 0.5 },
  load_magnitude: 1e6,
};

function request(body: unknown) {
  return new NextRequest("http://localhost/api/v1/solver/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("FEM run input contract", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects an over-budget mesh before it contacts the external FEM service", async () => {
    const response = await POST(request({
      ...validConfig,
      solver: { ...validConfig.solver, element_size: 0.01 },
    }));

    expect(response.status).toBe(422);
    expect((await response.json()).detail).toContain("5,000 structured cells");
    expect(proxyToBackend).not.toHaveBeenCalled();
  });

  it("proxies a valid bounded FEM input unchanged", async () => {
    proxyToBackend.mockResolvedValue(new Response(JSON.stringify({ simulation_id: "remote-1" }), { status: 202 }));

    const response = await POST(request(validConfig));

    expect(response.status).toBe(202);
    expect(proxyToBackend).toHaveBeenCalledWith(
      "/api/v1/solver/run",
      expect.objectContaining({ body: JSON.stringify(validConfig) }),
    );
  });
});
