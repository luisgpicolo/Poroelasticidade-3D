"use client";

import {
  useQuery,
  useMutation,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiClient, lsSaveSimulations } from "@/lib/api-client";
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
    // Keep cached data fresh for 30s — avoids unnecessary refetch right
    // after creation (which can fail on Vercel cold starts).
    staleTime: 30_000,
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
    onSuccess: (data) => {
      // Pre-populate the individual simulation cache so the detail page
      // doesn't need to re-fetch from the API (avoids Vercel cold-start
      // issues where the in-memory store may be empty on a new instance).
      queryClient.setQueryData([...SIMULATIONS_KEY, data.id], data);

      // Also cache all element variants if the response includes them,
      // so switching between Tet4/Tet10/Hex8/Hex27 works immediately.
      const resp = data as Simulation & {
        variants?: { id: string; element_type?: string; [k: string]: unknown }[];
        _all_variants?: Simulation[];
      };
      if (resp._all_variants) {
        // Persist ALL variants to localStorage so they survive page
        // refreshes / Vercel cold starts (different serverless instance).
        lsSaveSimulations(resp._all_variants);
        for (const variant of resp._all_variants) {
          queryClient.setQueryData([...SIMULATIONS_KEY, variant.id], variant);
        }
      } else {
        // At minimum persist the primary simulation
        lsSaveSimulations([data]);
      }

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

/**
 * Delete a simulation.
 *
 * A falha é reportada (`onError`) e a lista é reconciliada nos DOIS casos: o
 * sucesso remove a linha, e o erro força um refetch para que a lista mostre o
 * que realmente existe, em vez de deixar uma linha fantasma sem explicação.
 */
export function useDeleteSimulation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) => apiClient.deleteSimulation(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: SIMULATIONS_KEY });
    },
    onError: (error, id) => {
      console.error(`[useDeleteSimulation] ${id} was not deleted:`, error);
      queryClient.invalidateQueries({ queryKey: SIMULATIONS_KEY });
    },
  });
}
