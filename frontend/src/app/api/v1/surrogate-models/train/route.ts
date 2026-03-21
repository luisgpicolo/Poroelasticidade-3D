import { NextResponse } from "next/server";
import { modelsStore } from "../_models-store";
import type { SurrogateModel } from "@/types/analytics";

/** POST /api/surrogate-models/train -- train a new surrogate model */
export async function POST(request: Request) {
  const body = await request.json();
  const { model_type, training_data_source } = body as {
    model_type?: string;
    training_data_source?: string;
  };

  if (!model_type) {
    return NextResponse.json(
      { detail: "model_type is required" },
      { status: 400 },
    );
  }

  const id = `sm-${model_type.slice(0, 2)}-${Date.now()}`;
  const now = new Date().toISOString();

  const newModel: SurrogateModel = {
    id,
    name: `${formatModelType(model_type)} (${training_data_source ?? "custom"})`,
    model_type,
    r2_score: 0.92 + Math.random() * 0.07, // random realistic R2 between 0.92 and 0.99
    mae: 0.002 + Math.random() * 0.008,
    rmse: 0.004 + Math.random() * 0.01,
    training_samples: 30 + Math.floor(Math.random() * 100),
    input_parameters: [
      "young_modulus",
      "poisson_ratio",
      "permeability",
      "biot_coefficient",
    ],
    output_parameters: ["max_displacement", "max_pressure"],
    created_at: now,
    updated_at: now,
  };

  modelsStore.set(id, newModel);
  return NextResponse.json(newModel, { status: 201 });
}

function formatModelType(type: string): string {
  const map: Record<string, string> = {
    gaussian_process: "GP Model",
    neural_network: "NN Model",
    radial_basis_function: "RBF Model",
    polynomial_chaos: "PCE Model",
  };
  return map[type] ?? type;
}
