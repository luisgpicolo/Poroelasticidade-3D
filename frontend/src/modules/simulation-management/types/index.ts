/**
 * Simulation management types — re-exports shared types
 * plus module-specific types.
 */

export type {
  Simulation,
  SimulationCreate,
  SimulationUpdate,
  SimulationStatus,
  MaterialProperties,
  BoundaryCondition,
  BoundaryConditions,
  SolverSettings,
  GeometryParameters,
} from '@/types/simulation';

/** Filter state for the simulation list */
export type SimulationFilter = SimulationStatus | 'all';

/** Sort options for simulation list */
export type SimulationSortField = 'name' | 'status' | 'created_at' | 'updated_at';
export type SortDirection = 'asc' | 'desc';

import type { SimulationStatus } from '@/types/simulation';
