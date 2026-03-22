/**
 * Solver panel API layer.
 * Wraps the apiClient methods related to solver execution.
 */

import { apiClient } from '@/lib/api-client';

export const solverApi = {
  runSimulation: apiClient.runSimulation,
  getSimulationMesh: apiClient.getSimulationMesh,
  getSimulationResults: apiClient.getSimulationResults,
  getSimulationProbes: apiClient.getSimulationProbes,
};
