import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/v1/sensitivity/route";

const simulation = {
  id: "fem-case-1",
  name: "Persisted case",
  status: "completed",
  geometry_parameters: { height: 10 },
  material_properties: {
    permeability: 1e-13, young_modulus: 12e9, biot_coefficient: .8,
    porosity: .2, poisson_ratio: .3, fluid_viscosity: 1e-3,
    fluid_bulk_modulus: 2.2e9, grain_bulk_modulus: 36e9,
  },
  solver_settings: { load_magnitude: 1e6 },
  boundary_conditions: { pressure: [{ value: 0 }], displacement: [{ type: "traction", value: -2e6 }] },
};

function request(body: unknown) {
  return new NextRequest("http://localhost/api/v1/sensitivity", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

describe("case sensitivity route", () => {
  it("uses persisted solver load instead of drained pore pressure", async () => {
    const response = await POST(request({ case_id: simulation.id, simulation }));
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.analysis_scope.id).toBe(simulation.id);
    expect(data.analysis_scope.constant_conditions.applied_load_pa).toBe(1e6);
  });

  it("rejects a mismatched case id and reports zero mechanical load clearly", async () => {
    const mismatch = await POST(request({ case_id: "another-case", simulation }));
    expect(mismatch.status).toBe(422);
    expect((await mismatch.json()).detail).toMatch(/identifier/i);
    const zero = await POST(request({ case_id: simulation.id, simulation: { ...simulation, solver_settings: { load_magnitude: 0 } } }));
    expect(zero.status).toBe(422);
    expect((await zero.json()).detail).toMatch(/zero applied load/i);
  });
});
