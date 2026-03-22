/**
 * Analytics Dashboard Module — public API.
 *
 * Provides charts, sensitivity analysis, optimization visualization,
 * and time series components.
 */

// Components
export { SensitivityChart } from './components/SensitivityChart';
export { OptimizationChart } from './components/OptimizationChart';
export { TimeSeriesChart } from './components/TimeSeriesChart';

// Store
export { useAnalyticsStore } from './store';
export type { AnalyticsState } from './store';

// API
export { analyticsApi } from './api';

// Types
export type {
  SurrogateModel,
  SensitivityResult,
  TimeRange,
  ChartDataPoint,
  SensitivityChartData,
  OptimizationPoint,
} from './types';
