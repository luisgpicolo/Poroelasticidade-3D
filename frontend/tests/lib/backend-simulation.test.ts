/**
 * Normalização na borda — a raiz dos dois crashes do modo External FEM.
 *
 * `GET /api/v1/simulations` mistura três descrições diferentes da mesma coisa:
 * o registro completo deste app, o item da rota CRUD do FastAPI (bloco `config`)
 * e o item de `GET /api/v1/solver/list` (seis escalares). Os dois últimos iam
 * para a lista, para o `localStorage` e para todos os consumidores sem
 * `geometry_type`, `material_properties` nem `solver_settings` — daí
 * "Cannot read properties of undefined (reading 'charAt')" no /dashboard e
 * "(reading 'solver_type')" ao abrir /simulations/<fem-id> por URL direta.
 *
 * Contrato desta função: derivar o que os dados permitem derivar, e deixar
 * AUSENTE o que não permitem — nunca um padrão com cara de valor medido.
 */
import { describe, expect, it } from "vitest";
import {
  isFemRunId,
  isFemSolverType,
  materialFromRunParameters,
  geometryFromRunParameters,
  missingInputsMessage,
  missingMaterialInputs,
  normalizeBackendSimulation,
  normalizeBackendSimulations,
} from "@/lib/backend-simulation";

/** Item real de `GET /api/v1/solver/list` (D:\Temp\fase4\fem\solver_list_raw.json). */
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

/** Item real de `GET /api/v1/simulations/` do FastAPI (bloco `config`). */
const CRUD_ITEM = {
  id: "964f9262-9d0f-4f0c-90af-c8331e7e8801",
  name: "fase4-run",
  status: "COMPLETED",
  progress: 100,
  current_step: 5,
  total_steps: 5,
  created_at: "2026-09-23T01:03:09.772618+00:00",
  updated_at: "2026-09-23T01:03:13.589993+00:00",
  config: {
    geometry: { length: 1, width: 1, height: 10, wells: [] },
    material: {
      name: "custom",
      E: 10_000_000,
      nu: 0.3,
      k_perm: 1e-12,
      porosity: 0.3,
      biot_coefficient: 1,
      biot_modulus: 12_000_000_000,
    },
    boundary_conditions: [
      { bc_type: "NEUMANN", field: "DISPLACEMENT", region: "bottom", value: -1_000_000 },
      { bc_type: "DIRICHLET", field: "PRESSURE", region: "bottom", value: 0 },
    ],
    dt: 1,
    t_end: 5,
    mesh_refinement: 1,
    mesh_divisions: [3, 3, 3],
  },
};

/** Bloco `parameters` que o worker guarda junto do resultado. */
const RUN_PARAMETERS = {
  E: 14.4e9,
  nu: 0.2,
  k: 1.9e-13,
  alpha: 0.79,
  phi: 0.21,
  mu_f: 1e-3,
  K_f: 2.2e9,
  K_s: 36e9,
  P0: 1e6,
  H: 10,
  Lx: 1,
  Ly: 1,
  total_time: 10,
  num_steps: 20,
};

describe("normalizing a solver-listing entry", () => {
  it("gives it the geometry type, solver settings and status the interface reads", () => {
    const simulation = normalizeBackendSimulation(SOLVER_LIST_ITEM);

    expect(simulation).not.toBeNull();
    expect(simulation!.geometry_type).toBe("block");
    expect(simulation!.status).toBe("completed");
    expect(simulation!.solver_settings?.solver_type).toBe("fenicsx_biot");
    expect(simulation!.solver_settings?.element_type).toBe("tet10");
    expect(simulation!.solver_settings?.time_steps).toBe(20);
  });

  it("does not invent material properties the listing never carried", () => {
    const simulation = normalizeBackendSimulation(SOLVER_LIST_ITEM);

    expect(simulation!.material_properties).toBeUndefined();
    expect(simulation!.geometry_parameters).toBeUndefined();
  });

  it("uses the run parameters when the backend supplies them", () => {
    const simulation = normalizeBackendSimulation({
      ...SOLVER_LIST_ITEM,
      parameters: RUN_PARAMETERS,
    });

    expect(simulation!.material_properties).toEqual({
      young_modulus: 14.4e9,
      poisson_ratio: 0.2,
      permeability: 1.9e-13,
      biot_coefficient: 0.79,
      porosity: 0.21,
      fluid_viscosity: 1e-3,
      fluid_bulk_modulus: 2.2e9,
      grain_bulk_modulus: 36e9,
    });
    expect(simulation!.geometry_parameters).toEqual({ length: 1, width: 1, height: 10 });
    expect(simulation!.solver_settings?.load_magnitude).toBe(1e6);
    expect(simulation!.solver_settings?.total_time).toBe(10);
    // O vocabulário do servidor não sobra no registro que a interface consome.
    expect((simulation as unknown as Record<string, unknown>).parameters).toBeUndefined();
  });

  it("keeps no date when the backend could not resolve one", () => {
    const simulation = normalizeBackendSimulation({ ...SOLVER_LIST_ITEM, created_at: null });

    expect(simulation!.created_at).toBeUndefined();
  });
});

describe("normalizing a FastAPI CRUD entry", () => {
  it("maps the config block onto the frontend vocabulary", () => {
    const simulation = normalizeBackendSimulation(CRUD_ITEM);

    expect(simulation!.status).toBe("completed");
    expect(simulation!.geometry_type).toBe("block");
    expect(simulation!.geometry_parameters).toEqual({ length: 1, width: 1, height: 10 });
    expect(simulation!.material_properties).toEqual({
      young_modulus: 10_000_000,
      poisson_ratio: 0.3,
      permeability: 1e-12,
      biot_coefficient: 1,
      porosity: 0.3,
    });
    expect(simulation!.solver_settings).toMatchObject({
      solver_type: "fenicsx_biot",
      time_steps: 5,
      total_time: 5,
      load_magnitude: 1_000_000,
    });
    expect((simulation as unknown as Record<string, unknown>).config).toBeUndefined();
  });

  it("leaves out the fluid viscosity the backend never stores", () => {
    const simulation = normalizeBackendSimulation(CRUD_ITEM);

    expect(simulation!.material_properties?.fluid_viscosity).toBeUndefined();
    expect(missingMaterialInputs(simulation!.material_properties)).toEqual(["fluid viscosity"]);
  });
});

describe("normalizing a record this app already owns", () => {
  it("passes it through and only normalizes the status spelling", () => {
    const own = {
      id: "demo-terzaghi-tet4",
      name: "Terzaghi 1-D Consolidation (Benchmark)",
      status: "MESHING",
      geometry_type: "cube",
      geometry_parameters: { length: 1, width: 1, height: 10 },
      material_properties: { young_modulus: 1, poisson_ratio: 0.2 },
      solver_settings: { time_steps: 100, total_time: 10, convergence_tolerance: 1e-8 },
      created_at: "2026-09-01T00:00:00Z",
    };

    const simulation = normalizeBackendSimulation(own);

    expect(simulation!.status).toBe("running");
    expect(simulation!.geometry_type).toBe("cube");
    expect(simulation!.material_properties).toEqual(own.material_properties);
    expect(simulation!.solver_settings).toEqual(own.solver_settings);
  });
});

describe("guards", () => {
  it("drops entries without a usable identifier", () => {
    expect(normalizeBackendSimulation(null)).toBeNull();
    expect(normalizeBackendSimulation({ name: "no id" })).toBeNull();
    expect(normalizeBackendSimulations([{ name: "no id" }, SOLVER_LIST_ITEM])).toHaveLength(1);
    expect(normalizeBackendSimulations("not a list")).toEqual([]);
  });

  it("recognises the two identifier families and the FEM solver", () => {
    expect(isFemRunId("fem-1790124728312")).toBe(true);
    expect(isFemRunId("fem-1790092914665-tet10")).toBe(false);
    expect(isFemRunId("964f9262-9d0f-4f0c-90af-c8331e7e8801")).toBe(false);
    expect(isFemSolverType("fenicsx_biot")).toBe(true);
    expect(isFemSolverType("analytical_terzaghi")).toBe(false);
  });

  it("reads nothing out of an empty or non-numeric parameters block", () => {
    expect(materialFromRunParameters(undefined)).toBeUndefined();
    expect(materialFromRunParameters({ E: "14.4e9" })).toBeUndefined();
    expect(geometryFromRunParameters({ Lx: 1 })).toEqual({ length: 1 });
  });

  it("names every missing input in one English sentence", () => {
    expect(missingMaterialInputs(undefined)).toHaveLength(6);
    expect(
      missingInputsMessage("The selected simulation", ["porosity", "fluid viscosity"]),
    ).toBe("The selected simulation does not record porosity and fluid viscosity.");
  });
});
