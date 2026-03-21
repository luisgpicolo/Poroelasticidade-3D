import { NextResponse } from "next/server";
import { modelsStore } from "../../_models-store";
import type { SensitivityResult } from "@/types/analytics";

interface RouteContext {
  params: Promise<{ modelId: string }>;
}

/** GET /api/surrogate-models/[modelId]/sensitivity */
export async function GET(_request: Request, context: RouteContext) {
  const { modelId } = await context.params;
  const model = modelsStore.get(modelId);

  if (!model) {
    return NextResponse.json(
      { detail: "Surrogate model not found" },
      { status: 404 },
    );
  }

  // Generate realistic sensitivity indices for the model's input parameters
  const rawIndices = model.input_parameters.map(() => Math.random());
  const total = rawIndices.reduce((s, v) => s + v, 0);
  // Normalize so indices roughly sum to ~1
  const normalized = rawIndices.map((v) => v / total);

  const result: SensitivityResult = {
    model_id: modelId,
    method: "sobol",
    parameters: model.input_parameters.map((name, i) => ({
      name: formatParameterName(name),
      sensitivity_index: Number(normalized[i].toFixed(4)),
      total_effect_index: Number(
        Math.min(1, normalized[i] * (1 + Math.random() * 0.3)).toFixed(4),
      ),
      confidence_interval: [
        Number(Math.max(0, normalized[i] - 0.02).toFixed(4)),
        Number(Math.min(1, normalized[i] + 0.02).toFixed(4)),
      ] as [number, number],
    })),
    computed_at: new Date().toISOString(),
  };

  return NextResponse.json(result);
}

function formatParameterName(param: string): string {
  return param
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
