/**
 * Solver panel types.
 */

export type {
  SolverSettings,
  MaterialProperties,
  BoundaryCondition,
  BoundaryConditions,
} from '@/types/simulation';

/** Solver execution status */
export type SolverStatus = 'idle' | 'configuring' | 'running' | 'paused' | 'completed' | 'failed';

/** Solver run configuration */
export interface SolverRunConfig {
  simulationId: string;
  solverType: string;
  meshElements: number;
  timeSteps: number;
  totalTime: number;
  convergenceTolerance: number;
}

/** Solver log entry */
export interface SolverLogEntry {
  timestamp: string;
  level: 'info' | 'warning' | 'error' | 'converged';
  message: string;
  step?: number;
}
