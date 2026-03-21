import type { Simulation } from "@/types/simulation";

/**
 * In-memory store using globalThis to persist across warm serverless invocations.
 * On Vercel, serverless functions may share the same Node.js process across requests
 * (warm starts). Using globalThis ensures the store survives between API calls.
 *
 * All demo simulations are pre-seeded as "completed" so they always have viewable results.
 */

const STORE_KEY = "__poroelastic_sim_store__" as const;

const now = new Date().toISOString();

const seed: Simulation[] = [
  {
    id: "demo-terzaghi-001",
    name: "Terzaghi Consolidation Test",
    description:
      "Classic 1-D consolidation problem used to validate the poroelastic solver against the analytical Terzaghi solution.",
    status: "completed",
    progress: 100,
    current_step: 100,
    total_steps: 100,
    geometry_type: "cube",
    geometry_parameters: { length: 1.0, width: 1.0, height: 10.0 },
    material_properties: {
      young_modulus: 1e8,
      poisson_ratio: 0.25,
      permeability: 1e-12,
      biot_coefficient: 1.0,
      porosity: 0.4,
      fluid_viscosity: 1e-3,
    },
    boundary_conditions: {
      displacement: [
        { type: "displacement", face: "bottom", value: [0, 0, 0] },
      ],
      pressure: [{ type: "pressure", face: "top", value: 0 }],
    },
    solver_settings: {
      time_steps: 100,
      total_time: 10.0,
      convergence_tolerance: 1e-6,
      solver_type: "direct",
    },
    created_at: now,
    updated_at: now,
    started_at: now,
    completed_at: now,
  },
  {
    id: "demo-mandel-002",
    name: "Mandel Problem 2D",
    description:
      "2-D Mandel problem — a benchmark that exhibits the non-monotonic pore-pressure response (Mandel–Cryer effect).",
    status: "completed",
    progress: 100,
    current_step: 200,
    total_steps: 200,
    geometry_type: "cube",
    geometry_parameters: { length: 10.0, width: 1.0, height: 5.0 },
    material_properties: {
      young_modulus: 5.94e9,
      poisson_ratio: 0.2,
      permeability: 1e-10,
      biot_coefficient: 1.0,
      porosity: 0.3,
      fluid_viscosity: 1e-3,
    },
    boundary_conditions: {
      displacement: [
        { type: "displacement", face: "bottom", value: [0, 0, 0] },
      ],
      pressure: [{ type: "pressure", face: "left", value: 0 }],
    },
    solver_settings: {
      time_steps: 200,
      total_time: 50.0,
      convergence_tolerance: 1e-7,
      solver_type: "iterative",
    },
    created_at: now,
    updated_at: now,
    started_at: now,
    completed_at: now,
  },
  {
    id: "demo-cylinder-003",
    name: "Hollow Cylinder Under Pressure",
    description:
      "Radial consolidation of a hollow cylinder subjected to internal fluid pressure — tests axisymmetric solver path.",
    status: "completed",
    progress: 100,
    current_step: 150,
    total_steps: 150,
    geometry_type: "cylinder",
    geometry_parameters: { inner_radius: 0.5, outer_radius: 2.0, height: 5.0 },
    material_properties: {
      young_modulus: 2e9,
      poisson_ratio: 0.3,
      permeability: 5e-13,
      biot_coefficient: 0.9,
      porosity: 0.25,
      fluid_viscosity: 1e-3,
    },
    boundary_conditions: {
      displacement: [
        { type: "displacement", face: "bottom", value: [0, 0, 0] },
      ],
      pressure: [
        { type: "pressure", face: "inner", value: 1e6 },
        { type: "pressure", face: "outer", value: 0 },
      ],
    },
    solver_settings: {
      time_steps: 150,
      total_time: 20.0,
      convergence_tolerance: 1e-6,
      solver_type: "direct",
    },
    created_at: now,
    updated_at: now,
    started_at: now,
    completed_at: now,
  },
];

function getOrCreateStore(): Map<string, Simulation> {
  const g = globalThis as unknown as Record<string, Map<string, Simulation>>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = new Map(seed.map((s) => [s.id, s]));
  }
  return g[STORE_KEY];
}

export const store = getOrCreateStore();
