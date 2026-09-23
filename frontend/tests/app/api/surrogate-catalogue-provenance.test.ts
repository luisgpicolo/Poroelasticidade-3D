/**
 * TCC-DS-06 — o catálogo publicado servia tempos e acelerações de OUTRA
 * medição: o GP aparecia com 2,4688 ms e 4852,6×, enquanto a avaliação de
 * referência (`resultados/ml/comparacao/comparacao_modelos.json`, citada pela
 * Tabela 7 da monografia) mede 2,6277 ms e 4 559×. Random Forest e PINN
 * divergiam do mesmo jeito. Site e monografia têm de citar a MESMA medição.
 *
 * Este teste não confere números escritos à mão: confere que cada valor
 * publicado vem do JSON avaliado.
 */
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/v1/surrogate-models/route";
import comparison from "@/lib/model-results/fem_comparacao_modelos.json";
import type { SurrogateModel } from "@/types/analytics";

interface Evaluated {
  fields_test: {
    per_variable: Record<string, { r2: number }>;
    aggregate: { r2: number; mae: number; rmse: number };
  };
  timing: { t_per_sample_ms_mean: number; speedup_vs_fem: number };
}

const evaluated = comparison.modelos as unknown as Record<string, Evaluated>;

const BY_ID: Record<string, string> = {
  "sm-gp": "gp",
  "sm-mlp": "mlp",
  "sm-rf": "rf",
  "sm-pinn": "pinn",
  "sm-fno": "fno",
};

async function catalogue(): Promise<SurrogateModel[]> {
  return (await (await GET()).json()) as SurrogateModel[];
}

describe("published surrogate catalogue", () => {
  it("publishes the five evaluated models", async () => {
    const ids = (await catalogue()).map((m) => m.id).sort();
    expect(ids).toEqual(Object.keys(BY_ID).sort());
  });

  it("matches the evaluated JSON for every model, within display rounding", async () => {
    for (const model of await catalogue()) {
      const source = evaluated[BY_ID[model.id]];
      const { aggregate, per_variable: perVariable } = source.fields_test;

      expect(model.r2_score).toBeCloseTo(aggregate.r2, 6);
      expect(model.mae).toBeCloseTo(aggregate.mae, 2);
      expect(model.rmse).toBeCloseTo(aggregate.rmse, 2);
      expect(model.inference_time_ms).toBeCloseTo(source.timing.t_per_sample_ms_mean, 4);
      // Aceleração publicada na precisão da monografia: inteiro a partir de 100×.
      const speedup = source.timing.speedup_vs_fem;
      expect(model.speedup_vs_fem).toBe(speedup >= 100 ? Math.round(speedup) : Number(speedup.toFixed(1)));
      for (const target of ["pressure", "displacement", "von_mises"]) {
        expect(model.r2_per_target![target]).toBeCloseTo(perVariable[target].r2, 6);
      }
      expect(model.created_at).toBe(comparison.gerado_em);
    }
  });

  it("serves the Gaussian Process figures the monograph's Table 7 cites", async () => {
    const gp = (await catalogue()).find((m) => m.id === "sm-gp")!;
    expect(gp.inference_time_ms).toBe(2.6277);
    expect(gp.speedup_vs_fem).toBe(4559);
    // Os valores da outra medição não podem voltar.
    expect(gp.inference_time_ms).not.toBe(2.4688);
    expect(gp.speedup_vs_fem).not.toBe(4852.6);
  });

  it("no longer carries the figures of the superseded measurement", async () => {
    const models = await catalogue();
    const rf = models.find((m) => m.id === "sm-rf")!;
    const pinn = models.find((m) => m.id === "sm-pinn")!;
    expect(rf.inference_time_ms).toBeCloseTo(567.3456, 3);
    expect(rf.speedup_vs_fem).toBe(21.1);
    expect(pinn.inference_time_ms).toBeCloseTo(9.5115, 3);
    expect(pinn.speedup_vs_fem).toBe(1260);
  });

  it("states the FEM baseline the speedups are measured against", () => {
    expect(comparison.baseline_fem.s_por_amostra).toBe(11.98);
    for (const key of Object.keys(BY_ID).map((id) => BY_ID[id])) {
      const timing = evaluated[key].timing;
      expect(timing.speedup_vs_fem).toBeCloseTo(11.98 / (timing.t_per_sample_ms_mean / 1000), 3);
    }
  });
});
