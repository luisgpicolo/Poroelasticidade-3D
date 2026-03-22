/**
 * Simulation management API layer.
 * Re-exports hooks from the original location for backward compatibility.
 */

export {
  useSimulations,
  useSimulation,
  useCreateSimulation,
  useRunSimulation,
  useDeleteSimulation,
} from '@/hooks/use-simulation';
