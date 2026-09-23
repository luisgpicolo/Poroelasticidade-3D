/**
 * What the FEniCSx backend knows about one `fem-<epoch-ms>` run.
 *
 * `GET /api/v1/solver/list` describes a finished run with six scalars and
 * nothing physical: no material, no dimensions, no load. The values the worker
 * actually solved with live in the `parameters` block it stores next to the
 * results, and the probe histories live in the same payload. These two helpers
 * are the only place that reads them, so a route never has to know whether the
 * answer came from Redis or from object storage.
 *
 * `fetchFemRunParameters` asks the cheap endpoint the solver router publishes
 * for exactly this (`/solver/results/{id}/parameters`); it never downloads the
 * multi-megabyte mesh. `fetchFemRunResults` does download the full payload, so
 * it is only called when the probe histories themselves are the answer.
 */

import { proxyRunJson } from "./_api-helpers";

/** Probe history exported by `solver/fem_payload.build_fem_payload`. */
export interface FemProbeLine {
  id?: string;
  label?: string;
  x?: number;
  y?: number;
  positions?: number[];
  timesteps?: Array<{
    time: number;
    step: number;
    displacement_z: number[];
    pressure: number[];
    von_mises: number[];
  }>;
}

export interface FemRunResults {
  simulation_id?: string;
  solver_type?: string;
  element_type?: string;
  status?: string;
  parameters?: Record<string, unknown>;
  probes?: { probe_lines?: FemProbeLine[] };
}

/**
 * The `parameters` block of a solver run, or `null` when the backend has none.
 *
 * Returns `null` — not an empty object — when there is no backend, the run is
 * unknown, or the stored record predates the parameters being kept in the run
 * summary: the caller must be able to tell "no data" from "data with holes".
 */
export async function fetchFemRunParameters(
  id: string,
  authorization?: string | null,
): Promise<Record<string, unknown> | null> {
  const record = await proxyRunJson(
    `/api/v1/solver/results/${encodeURIComponent(id)}/parameters`,
    authorization ? { headers: { Authorization: authorization } } : {},
  );
  const parameters = record?.parameters;
  return parameters && typeof parameters === "object" && !Array.isArray(parameters)
    ? (parameters as Record<string, unknown>)
    : null;
}

/** The full stored payload of a solver run (mesh + probes), or `null`. */
export async function fetchFemRunResults(
  id: string,
  authorization?: string | null,
): Promise<FemRunResults | null> {
  const record = await proxyRunJson(
    `/api/v1/solver/results/${encodeURIComponent(id)}`,
    authorization ? { headers: { Authorization: authorization } } : {},
  );
  return (record as FemRunResults | null) ?? null;
}
