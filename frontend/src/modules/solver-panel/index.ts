/**
 * Solver Panel Module — public API.
 *
 * Provides solver configuration, parameter editing,
 * and boundary condition components.
 */

// Components
export { SolverConfig } from './components/SolverConfig';
export { ParameterEditor } from './components/ParameterEditor';
export { BoundaryConditionEditor } from './components/BoundaryConditionEditor';

// Store
export { useSolverStore } from './store';
export type { SolverState } from './store';

// API
export { solverApi } from './api';

// Types
export type {
  SolverStatus,
  SolverRunConfig,
  SolverLogEntry,
} from './types';
