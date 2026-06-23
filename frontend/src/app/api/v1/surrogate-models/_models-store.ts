import type { SurrogateModel } from "@/types/analytics";

/**
 * Surrogate-model catalogue served when the FEniCSx backend is offline (e.g. the
 * Vercel deployment). These are the REAL training results of the project, read
 * from data/models/{fno_training_summary,pinn_training_summary,surrogate_results}.json,
 * not placeholder demo data — so the Analytics tab reflects the actual research:
 * the neural operators (FNO/PINN) reproduce the 3-D fields with high accuracy,
 * while the classical scalar surrogates (GP/MLP/RF) perform poorly (R² ≤ ~0,12,
 * several negative) on the 160/40 split. Reported honestly.
 */

// FEM cost per sample assumed by the project's benchmarks (params.yaml
// speedup_baseline_ms); speedup = baseline / inference time.
const FEM_BASELINE_MS = 10_000;
const speedup = (ms: number) => Math.round(FEM_BASELINE_MS / ms);
const NEURAL_INPUTS = ["young_modulus", "poisson_ratio", "permeability", "biot_coefficient", "porosity"];
const NEURAL_OUTPUTS = ["displacement", "pressure", "von_mises"];
const SCALAR_INPUTS = ["permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"];
const SCALAR_OUTPUTS = ["max_displacement", "max_pressure", "consolidation_time"];
const ago = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();

const seed: SurrogateModel[] = [
  {
    id: "sm-pinn",
    name: "PINN",
    model_type: "physics_informed_nn",
    r2_score: 0.983,
    mae: 0.0487,
    training_samples: 500,
    trainable_parameters: 8963,
    inference_time_ms: 0.026,
    speedup_vs_fem: speedup(0.026),
    r2_per_target: { displacement: 0.9992, pressure: 0.9693, stress: 0.9796 },
    input_parameters: NEURAL_INPUTS,
    output_parameters: NEURAL_OUTPUTS,
    created_at: ago(1),
    updated_at: ago(1),
  },
  {
    id: "sm-fno",
    name: "FNO",
    model_type: "fourier_neural_operator",
    r2_score: 0.923,
    mae: 0.049,
    training_samples: 500,
    trainable_parameters: 190147,
    inference_time_ms: 0.426,
    speedup_vs_fem: speedup(0.426),
    r2_per_target: { displacement: 0.986, pressure: 0.895, stress: 0.894 },
    input_parameters: NEURAL_INPUTS,
    output_parameters: NEURAL_OUTPUTS,
    created_at: ago(2),
    updated_at: ago(2),
  },
  {
    id: "sm-rf",
    name: "Random Forest",
    model_type: "random_forest",
    r2_score: 0.0433,
    mae: 0.000397,
    rmse: 0.000693,
    training_samples: 160,
    inference_time_ms: 0.1127,
    speedup_vs_fem: 88736,
    r2_per_target: { max_displacement: 0.1227, max_pressure: -0.0587, consolidation_time: 0.0659 },
    input_parameters: SCALAR_INPUTS,
    output_parameters: SCALAR_OUTPUTS,
    created_at: ago(3),
    updated_at: ago(3),
  },
  {
    id: "sm-gp",
    name: "Gaussian Process",
    model_type: "gaussian_process",
    r2_score: -0.0897,
    mae: 0.000551,
    rmse: 0.000781,
    training_samples: 160,
    inference_time_ms: 0.02,
    speedup_vs_fem: 501087,
    r2_per_target: { max_displacement: -0.1148, max_pressure: -0.1557, consolidation_time: 0.0013 },
    input_parameters: SCALAR_INPUTS,
    output_parameters: SCALAR_OUTPUTS,
    created_at: ago(3),
    updated_at: ago(3),
  },
  {
    id: "sm-mlp",
    name: "MLP",
    model_type: "mlp_neural_network",
    r2_score: -0.1043,
    mae: 0.000568,
    rmse: 0.000761,
    training_samples: 160,
    inference_time_ms: 0.0013,
    speedup_vs_fem: 7488491,
    r2_per_target: { max_displacement: -0.0588, max_pressure: -0.228, consolidation_time: -0.0262 },
    input_parameters: SCALAR_INPUTS,
    output_parameters: SCALAR_OUTPUTS,
    created_at: ago(3),
    updated_at: ago(3),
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
