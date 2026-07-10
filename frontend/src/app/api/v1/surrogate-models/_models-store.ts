import type { SurrogateModel } from "@/types/analytics";

/**
 * Surrogate-model catalogue served when the FEniCSx backend is offline (e.g.
 * the Vercel deployment). These are the REAL evaluation results of the Phase-2
 * surrogates trained on the 500-sample FEniCSx FEM dataset
 * (data/training/fem/training_data.h5, LHS seed 42, official 70/15/15 split),
 * measured on the 75-sample test split by backend/solver/evaluate_all_models.py
 * and baked from resultados/ml/comparacao/comparacao_modelos.json (copies in
 * frontend/src/lib/model-results/fem_*.json). No fabricated data.
 *
 * Metric conventions (field predictions, 50x33 grids):
 * - r2_score / mae / rmse: aggregate over the 3 field variables (pressure,
 *   displacement, von Mises); MAE/RMSE mix physical units (Pa, m, Pa).
 * - r2_per_target: per output field variable on the test split.
 * - speedup_vs_fem: measured against the FEM baseline of 11.98 s/sample
 *   (FEM [4,4,32], 50 steps, 1 process — dataset-generation progress.json).
 *
 * All 5 entries (GP, MLP, RF, PINN, FNO) come from the same unified
 * evaluation run — 5/5 pass the documented acceptance criteria
 * (R² >= 0.90 and global relative L2 <= 10% per output variable).
 */

const FEM_INPUTS = ["permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"];
const FEM_OUTPUTS = ["pressure", "displacement", "von_mises"];
// Timestamp of the unified evaluation run (comparacao_modelos.json gerado_em).
const FEM_EVAL_AT = "2026-07-09T21:26:43.143775+00:00";
const FEM_SOURCE = "fem_dataset_500";
// 350 training samples = 70% of the 500-sample FEM dataset (deterministic split).
const FEM_TRAIN_SAMPLES = 350;

const seed: SurrogateModel[] = [
  {
    id: "sm-gp",
    name: "Gaussian Process",
    model_type: "gaussian_process",
    r2_score: 0.999989,
    mae: 102.05,
    rmse: 334.49,
    training_samples: FEM_TRAIN_SAMPLES,
    inference_time_ms: 2.4688,
    speedup_vs_fem: 4852.6,
    r2_per_target: { pressure: 0.999973, displacement: 0.999997, von_mises: 0.999998 },
    input_parameters: FEM_INPUTS,
    output_parameters: FEM_OUTPUTS,
    source: FEM_SOURCE,
    created_at: FEM_EVAL_AT,
    updated_at: FEM_EVAL_AT,
  },
  {
    id: "sm-mlp",
    name: "MLP",
    model_type: "mlp_neural_network",
    r2_score: 0.999617,
    mae: 1204.01,
    rmse: 2104.78,
    training_samples: FEM_TRAIN_SAMPLES,
    inference_time_ms: 2.6404,
    speedup_vs_fem: 4537.3,
    r2_per_target: { pressure: 0.999654, displacement: 0.999678, von_mises: 0.999518 },
    input_parameters: FEM_INPUTS,
    output_parameters: FEM_OUTPUTS,
    source: FEM_SOURCE,
    created_at: FEM_EVAL_AT,
    updated_at: FEM_EVAL_AT,
  },
  {
    id: "sm-rf",
    name: "Random Forest",
    model_type: "random_forest",
    r2_score: 0.989753,
    mae: 5774.05,
    rmse: 11390.99,
    training_samples: FEM_TRAIN_SAMPLES,
    inference_time_ms: 742.61,
    speedup_vs_fem: 16.1,
    r2_per_target: { pressure: 0.989495, displacement: 0.993489, von_mises: 0.986275 },
    input_parameters: FEM_INPUTS,
    output_parameters: FEM_OUTPUTS,
    source: FEM_SOURCE,
    created_at: FEM_EVAL_AT,
    updated_at: FEM_EVAL_AT,
  },
  {
    id: "sm-pinn",
    name: "PINN",
    model_type: "physics_informed_nn",
    // Final PINN (15k iterations, cosine annealing): meets the acceptance
    // criteria (R² >= 0.90 and rel. L2 <= 10%) on all 3 output variables.
    r2_score: 0.999172,
    mae: 1679.79,
    rmse: 3507.48,
    training_samples: FEM_TRAIN_SAMPLES,
    trainable_parameters: 13187,
    inference_time_ms: 7.4609,
    speedup_vs_fem: 1605.7,
    r2_per_target: { pressure: 0.998567, displacement: 0.999857, von_mises: 0.999092 },
    input_parameters: FEM_INPUTS,
    output_parameters: FEM_OUTPUTS,
    source: FEM_SOURCE,
    created_at: FEM_EVAL_AT,
    updated_at: FEM_EVAL_AT,
  },
  {
    // FNO2d (t, z) trained on the FEM dataset — HPO Optuna best config
    // (modes=11, width=96, n_layers=5); metrics from the unified test-split
    // evaluation (resultados/ml/comparacao/comparacao_modelos.json).
    id: "sm-fno",
    name: "FNO",
    model_type: "fourier_neural_operator",
    r2_score: 0.990195,
    mae: 7214.56,
    rmse: 10530.2,
    training_samples: FEM_TRAIN_SAMPLES,
    trainable_parameters: 11212451,
    inference_time_ms: 220.83,
    speedup_vs_fem: 54.2,
    r2_per_target: { pressure: 0.994324, displacement: 0.992288, von_mises: 0.983974 },
    input_parameters: FEM_INPUTS,
    output_parameters: FEM_OUTPUTS,
    source: FEM_SOURCE,
    created_at: FEM_EVAL_AT,
    updated_at: FEM_EVAL_AT,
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
