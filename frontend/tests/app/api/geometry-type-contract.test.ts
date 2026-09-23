import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST as timeseriesPost } from "@/app/api/v1/timeseries/[id]/route";
import { GET as getMesh } from "@/app/api/v1/simulations/[id]/mesh/route";
import { GET as getProbes } from "@/app/api/v1/simulations/[id]/probes/route";
import { store } from "@/app/api/_store";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { COLUMN_GEOMETRY_TYPES, isColumnGeometry } from "@/lib/geometry-type";
import type { Simulation } from "@/types/simulation";

/**
 * FE-A-02 — a palavra que descreve o domínio não pode mudar o que a física
 * aceita. A página do solver grava `geometry_type: "block"`, os exemplos
 * semeados nascem com `"cube"`, e `analytical-simulation.ts` só aceitava
 * `"cube"`: a execução recém-rodada levava 422 em `POST /timeseries/<id>`
 * ("Confined consolidation supports a block or heightmap columns only") e
 * `GET /simulations/<id>/mesh` respondia 422 para execuções de preset abertas
 * num navegador novo. Aqui rodam as DUAS execuções que a auditoria testou: uma
 * custom e uma de preset real (Volve).
 */

const MATERIAL = {
  young_modulus: 14.4e9,
  poisson_ratio: 0.2,
  permeability: 190e-15,
  biot_coefficient: 0.79,
  porosity: 0.21,
  fluid_viscosity: 1e-3,
};

const BCS = {
  displacement: [{ type: "displacement" as const, face: "top", value: [0, 0, 0] }],
  pressure: [{ type: "pressure" as const, face: "bottom", value: 0 }],
};

const volve = RESERVOIR_EXAMPLES.find((r) => r.id === "volve")!;

/** O mesmo formato que `persistResultsToLocalStorage` grava (run-controls.tsx). */
function browserRun(id: string, geometry: Record<string, unknown>): Simulation {
  return {
    id,
    name: `Analytical Terzaghi — ${id}`,
    status: "completed",
    progress: 100,
    geometry_type: "block",
    geometry_parameters: geometry as never,
    material_properties: MATERIAL,
    boundary_conditions: BCS,
    solver_settings: {
      time_steps: 3,
      total_time: 60,
      convergence_tolerance: 1e-8,
      solver_type: "analytical_terzaghi",
      element_type: "tet10",
      load_magnitude: 1e6,
    } as never,
    created_at: new Date().toISOString(),
  };
}

const CUSTOM_RUN = browserRun("fem-geometry-custom-tet10", { length: 1, width: 1, height: 10 });
const PRESET_RUN = browserRun("fem-geometry-volve-tet10", {
  ...volve.geometry,
  reservoir_id: volve.id,
  structure: volve.structure,
});

function timeseries(simulation: Simulation) {
  return timeseriesPost(
    new NextRequest(`http://localhost/api/v1/timeseries/${simulation.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ simulation }),
    }),
    { params: Promise.resolve({ id: simulation.id }) },
  );
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = new Request("http://localhost/x");

async function withStored<T>(simulation: Simulation, run: () => Promise<T>): Promise<T> {
  store.set(simulation.id, simulation);
  try {
    return await run();
  } finally {
    store.delete(simulation.id);
  }
}

describe("geometry_type vocabulary (FE-A-02)", () => {
  it("accepts every spelling the product writes, from one list", () => {
    expect(COLUMN_GEOMETRY_TYPES).toContain("block");
    expect(COLUMN_GEOMETRY_TYPES).toContain("cube");
    expect(COLUMN_GEOMETRY_TYPES).toContain("heightmap");
    expect(isColumnGeometry("Block ")).toBe(true);
    expect(isColumnGeometry("sphere")).toBe(false);
    expect(isColumnGeometry(undefined)).toBe(false);
  });

  it.each([
    ["custom run", CUSTOM_RUN],
    ["real preset run (Volve)", PRESET_RUN],
  ])("computes the time series of a %s persisted as \"block\"", async (_label, simulation) => {
    const response = await timeseries(simulation);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.simulation_id).toBe(simulation.id);
    expect(data.time_series_data.times.length).toBeGreaterThan(2);
    expect(data.time_series_data.pressure.every(Number.isFinite)).toBe(true);
  });

  it.each([
    ["custom run", CUSTOM_RUN],
    ["real preset run (Volve)", PRESET_RUN],
  ])("serves mesh and probes for a %s opened in a fresh browser", async (_label, simulation) =>
    withStored(simulation, async () => {
      const mesh = await getMesh(req, ctx(simulation.id));
      expect(mesh.status).toBe(200);
      expect((await mesh.json()).vertices.length).toBeGreaterThan(0);

      const probes = await getProbes(req, ctx(simulation.id));
      expect(probes.status).toBe(200);
      expect((await probes.json()).probe_lines.length).toBeGreaterThan(0);
    }));

  it("still refuses an unsupported domain, and says which one it got", async () => {
    const alien = { ...CUSTOM_RUN, id: "fem-geometry-alien", geometry_type: "sphere" };
    const response = await timeseries(alien);
    expect(response.status).toBe(422);
    const detail = (await response.json()).detail as string;
    expect(detail).toMatch(/"sphere"/);
    expect(detail).toMatch(/block, cube, box, heightmap/);

    await withStored(alien, async () => {
      const mesh = await getMesh(req, ctx(alien.id));
      expect(mesh.status).toBe(422);
      // A mensagem real da recusa, não "no supported reservoir dimensions" —
      // que falava de dimensões quando o problema era o tipo do domínio.
      expect((await mesh.json()).error).toMatch(/"sphere"/);
    });
  });
});
