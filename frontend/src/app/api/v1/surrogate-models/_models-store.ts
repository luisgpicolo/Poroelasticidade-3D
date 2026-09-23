import type { SurrogateModel } from "@/types/analytics";
import comparison from "@/lib/model-results/fem_comparacao_modelos.json";

/**
 * Surrogate-model catalogue served when the FEniCSx backend is offline (e.g.
 * the Vercel deployment). These are the REAL evaluation results of the Phase-2
 * surrogates trained on the 500-sample FEniCSx FEM dataset
 * (data/training/fem/training_data.h5, LHS seed 42, official 70/15/15 split),
 * measured on the 75-sample test split by backend/solver/evaluate_all_models.py.
 *
 * ── TCC-DS-06: por que este arquivo deixou de ter números escritos à mão ────
 * O catálogo publicava tempos e acelerações de OUTRA medição: o GP aparecia
 * com 2,4688 ms e 4852,6× enquanto a fonte de verdade
 * (`resultados/ml/comparacao/comparacao_modelos.json`, cópia byte a byte em
 * `lib/model-results/fem_comparacao_modelos.json`) registra 2,6277 ms e
 * 4 559× — que é o que a Tabela 7 da monografia cita. Random Forest e PINN
 * divergiam do mesmo jeito (742,61 ms/16,1× contra 567,35 ms/21,1×;
 * 7,4609 ms/1605,7× contra 9,5115 ms/1259,5×). Dois números para a mesma
 * medição é um a mais.
 *
 * Agora o catálogo é DERIVADO do JSON avaliado: nada aqui pode divergir do que
 * o script de avaliação mediu, e uma reavaliação futura atualiza o site ao
 * trocar um arquivo. Só permanecem literais os dados que o JSON de comparação
 * não carrega (nome de exibição, contagem de parâmetros treináveis), e esses
 * vêm citados.
 *
 * Metric conventions (field predictions, 50x33 grids):
 * - r2_score / mae / rmse: aggregate over the 3 field variables (pressure,
 *   displacement, von Mises); MAE/RMSE mix physical units (Pa, m, Pa).
 * - r2_per_target: per output field variable on the test split.
 * - inference_time_ms: `timing.t_per_sample_ms_mean` — batch 1, full pipeline
 *   (raw parameters -> physical fields), 10 warm-up + 50 measured runs.
 * - speedup_vs_fem: `timing.speedup_vs_fem`, measured against the FEM baseline
 *   of 11.98 s/sample (FEM [4,4,32], 50 steps, 1 process — dataset-generation
 *   progress.json). The same file also records the H5 wall-time mean of
 *   11.345 s/sample; the published figure uses 11.98 s, which is the baseline
 *   the monograph reports.
 *
 * All 5 entries (GP, MLP, RF, PINN, FNO) come from the same unified
 * evaluation run — 5/5 pass the documented acceptance criteria
 * (R² >= 0.90 and global relative L2 <= 10% per output variable).
 */

const FEM_INPUTS = ["permeability", "young_modulus", "biot_coefficient", "porosity", "poisson_ratio"];
const FEM_OUTPUTS = ["pressure", "displacement", "von_mises"];
// Timestamp of the unified evaluation run (comparacao_modelos.json gerado_em).
const FEM_EVAL_AT = comparison.gerado_em;
const FEM_SOURCE = "fem_dataset_500";
// 350 training samples = 70% of the 500-sample FEM dataset (deterministic split).
const FEM_TRAIN_SAMPLES = 350;

/** A forma que este catálogo lê do JSON de comparação. */
interface EvaluatedModel {
  fields_test: {
    per_variable: Record<string, { r2: number }>;
    aggregate: { r2: number; mae: number; rmse: number };
  };
  timing: { t_per_sample_ms_mean: number; speedup_vs_fem: number };
}

const evaluated = comparison.modelos as unknown as Record<string, EvaluatedModel>;

/** Arredondamento de APRESENTAÇÃO — nunca altera a ordem de grandeza medida. */
function round(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}

/**
 * Aceleração publicada na mesma precisão da monografia: inteiro a partir de
 * 100× (4 559×, 1 260×), uma casa abaixo disso (21,1×, 54,2×).
 */
function publishedSpeedup(value: number): number {
  return value >= 100 ? Math.round(value) : round(value, 1);
}

/** Identidade de exibição — o único dado que o JSON de comparação não carrega. */
const CATALOGUE: {
  key: string;
  id: string;
  name: string;
  model_type: string;
  /** From lib/model-results/fem_{pinn,fno}_summary.json. */
  trainable_parameters?: number;
}[] = [
  { key: "gp", id: "sm-gp", name: "Gaussian Process", model_type: "gaussian_process" },
  { key: "mlp", id: "sm-mlp", name: "MLP", model_type: "mlp_neural_network" },
  { key: "rf", id: "sm-rf", name: "Random Forest", model_type: "random_forest" },
  // Final PINN (15k iterations, cosine annealing): meets the acceptance
  // criteria (R² >= 0.90 and rel. L2 <= 10%) on all 3 output variables.
  { key: "pinn", id: "sm-pinn", name: "PINN", model_type: "physics_informed_nn", trainable_parameters: 13187 },
  // FNO2d (t, z) trained on the FEM dataset — HPO Optuna best config
  // (modes=11, width=96, n_layers=5).
  { key: "fno", id: "sm-fno", name: "FNO", model_type: "fourier_neural_operator", trainable_parameters: 11212451 },
];

const seed: SurrogateModel[] = CATALOGUE.map((entry) => {
  const measured = evaluated[entry.key];
  if (!measured) {
    throw new Error(
      `Surrogate catalogue: no evaluation for "${entry.key}" in fem_comparacao_modelos.json`,
    );
  }
  const { aggregate, per_variable: perVariable } = measured.fields_test;
  return {
    id: entry.id,
    name: entry.name,
    model_type: entry.model_type,
    r2_score: round(aggregate.r2, 6),
    mae: round(aggregate.mae, 2),
    rmse: round(aggregate.rmse, 2),
    training_samples: FEM_TRAIN_SAMPLES,
    ...(entry.trainable_parameters ? { trainable_parameters: entry.trainable_parameters } : {}),
    inference_time_ms: round(measured.timing.t_per_sample_ms_mean, 4),
    speedup_vs_fem: publishedSpeedup(measured.timing.speedup_vs_fem),
    r2_per_target: Object.fromEntries(
      FEM_OUTPUTS.map((target) => [target, round(perVariable[target].r2, 6)]),
    ),
    input_parameters: FEM_INPUTS,
    output_parameters: FEM_OUTPUTS,
    source: FEM_SOURCE,
    created_at: FEM_EVAL_AT,
    updated_at: FEM_EVAL_AT,
  } satisfies SurrogateModel;
});

const MODELS_STORE_KEY = "__poroelastic_models_store__" as const;

function getOrCreateModelsStore(): Map<string, SurrogateModel> {
  const g = globalThis as unknown as Record<string, Map<string, SurrogateModel>>;
  if (!g[MODELS_STORE_KEY]) {
    g[MODELS_STORE_KEY] = new Map(seed.map((m) => [m.id, m]));
  }
  return g[MODELS_STORE_KEY];
}

export const modelsStore = getOrCreateModelsStore();
