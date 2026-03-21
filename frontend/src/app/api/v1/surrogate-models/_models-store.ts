import type { SurrogateModel } from "@/types/analytics";

/**
 * In-memory store for demo surrogate models.
 * Resets on cold starts -- fine for demo/preview purposes.
 */

const now = new Date().toISOString();

const seed: SurrogateModel[] = [
  {
    id: "sm-gp-001",
    name: "GP Pressure Predictor",
    model_type: "gaussian_process",
    r2_score: 0.9742,
    mae: 0.0031,
    rmse: 0.0048,
    training_samples: 45,
    input_parameters: [
      "young_modulus",
      "poisson_ratio",
      "permeability",
      "biot_coefficient",
    ],
    output_parameters: ["max_displacement", "max_pressure"],
    created_at: new Date(Date.now() - 7 * 86400_000).toISOString(),
    updated_at: now,
  },
  {
    id: "sm-nn-002",
    name: "NN Displacement Model",
    model_type: "neural_network",
    r2_score: 0.9581,
    mae: 0.0052,
    rmse: 0.0073,
    training_samples: 120,
    input_parameters: [
      "young_modulus",
      "poisson_ratio",
      "permeability",
      "porosity",
    ],
    output_parameters: ["displacement_field"],
    created_at: new Date(Date.now() - 3 * 86400_000).toISOString(),
    updated_at: now,
  },
  {
    id: "sm-rbf-003",
    name: "RBF Consolidation Estimator",
    model_type: "radial_basis_function",
    r2_score: 0.9385,
    mae: 0.0068,
    rmse: 0.0091,
    training_samples: 80,
    input_parameters: [
      "young_modulus",
      "permeability",
      "biot_coefficient",
      "fluid_viscosity",
    ],
    output_parameters: ["consolidation_time", "settlement"],
    created_at: new Date(Date.now() - 1 * 86400_000).toISOString(),
  },
];

const MODELS_STORE_KEY = "__poroelastic_models_store__" as const;

function getOrCreateModelsStore(): Map<string, SurrogateModel> {
  const g = globalThis as unknown as Record<string, Map<string, SurrogateModel>>;
  if (!g[MODELS_STORE_KEY]) {
    g[MODELS_STORE_KEY] = new Map(seed.map((m) => [m.id, m]));
  }
  return g[MODELS_STORE_KEY];
}

export const modelsStore = getOrCreateModelsStore();
