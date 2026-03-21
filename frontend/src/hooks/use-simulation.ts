"use client";

import {
  useQuery,
  useMutation,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import type { Simulation, SimulationCreate } from "@/types/simulation";

const SIMULATIONS_KEY = ["simulations"] as const;

/** Fetch all simulations */
export function useSimulations(): UseQueryResult<Simulation[]> {
  return useQuery({
    queryKey: SIMULATIONS_KEY,
    queryFn: () => apiClient.getSimulations(),
  });
}

/** Fetch a single simulation by ID */
export function useSimulation(id: string | undefined): UseQueryResult<Simulation> {
  return useQuery({
    queryKey: [...SIMULATIONS_KEY, id],
    queryFn: () => apiClient.getSimulation(id!),
    enabled: !!id,
    // Poll for updates while the simulation is running
    refetchInterval: (query) => {
      const sim = query.state.data;
      return sim?.status === "running" ? 3_000 : false;
    },
  });
}

/** Create a new simulation */
export function useCreateSimulation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: SimulationCreate) =>
      apiClient.createSimulation(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: SIMULATIONS_KEY });
    },
  });
}

/** Trigger a simulation run */
export function useRunSimulation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => apiClient.runSimulation(id),
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: [...SIMULATIONS_KEY, id] });
      queryClient.invalidateQueries({ queryKey: SIMULATIONS_KEY });
    },
  });
}

/** Delete a simulation */
export function useDeleteSimulation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => apiClient.deleteSimulation(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: SIMULATIONS_KEY });
    },
  });
}
