/** A trained surrogate model */
export interface SurrogateModel {
  id: string;
  name: string;
  model_type: string;
  r2_score?: number;
  mae?: number;
  rmse?: number;
  training_samples: number;
  input_parameters: string[];
  output_parameters: string[];
  created_at: string;
  updated_at?: string;
}

/** A single parameter's sensitivity index */
export interface SensitivityParameter {
  name: string;
  sensitivity_index: number;
  total_effect_index?: number;
  confidence_interval?: [number, number];
}

/** Result of a sensitivity analysis */
export interface SensitivityResult {
  model_id: string;
  method: string;
  parameters: SensitivityParameter[];
  computed_at: string;
}

/** Prediction request for a surrogate model */
export interface PredictionRequest {
  model_id: string;
  input_values: Record<string, number>;
}

/** Prediction response from a surrogate model */
export interface PredictionResponse {
  model_id: string;
  predictions: Record<string, number>;
  uncertainty?: Record<string, number>;
}
