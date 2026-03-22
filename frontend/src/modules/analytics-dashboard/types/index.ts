/**
 * Analytics dashboard types.
 */

export type {
  SurrogateModel,
  SensitivityParameter,
  SensitivityResult,
  PredictionRequest,
  PredictionResponse,
} from '@/types/analytics';

/** Chart time range */
export type TimeRange = '1h' | '6h' | '24h' | '7d' | '30d' | 'all';

/** Chart data point */
export interface ChartDataPoint {
  time: number;
  value: number;
  label?: string;
}

/** Sensitivity chart data */
export interface SensitivityChartData {
  parameterName: string;
  sensitivityIndex: number;
  totalEffectIndex?: number;
  confidenceLow?: number;
  confidenceHigh?: number;
}

/** Optimization iteration data */
export interface OptimizationPoint {
  iteration: number;
  objectiveValue: number;
  parameters: Record<string, number>;
  feasible: boolean;
}
