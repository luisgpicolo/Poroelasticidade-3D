/**
 * Simulation Management Module — public API.
 *
 * Provides simulation CRUD, list, and detail components,
 * along with the simulation management Zustand store.
 */

// Components
export { SimulationCard } from './components/SimulationCard';
export { SimulationList } from './components/SimulationList';
export { SimulationCreator } from './components/SimulationCreator';

// Store
export { useSimulationManagementStore } from './store';
export type { SimulationManagementState } from './store';

// API hooks
export {
  useSimulations,
  useSimulation,
  useCreateSimulation,
  useRunSimulation,
  useDeleteSimulation,
} from './api';

// Types
export type {
  Simulation,
  SimulationCreate,
  SimulationUpdate,
  SimulationStatus,
  SimulationFilter,
  SimulationSortField,
  SortDirection,
} from './types';
