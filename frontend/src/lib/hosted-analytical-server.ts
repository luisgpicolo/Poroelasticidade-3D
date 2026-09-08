import type { SolverResults } from '@/types/solver';

/** Evaluate snapshots on the server, bounding memory without discarding probe times. */
export function materializeHostedResult(result: SolverResults, nodeFrameBudget = 150_000): SolverResults {
  const mesh = result.mesh;
  const count = mesh.time_steps.length;
  const nodes = mesh.vertices.length / 3;
  const keep = Math.min(count, Math.max(2, Math.floor(nodeFrameBudget / Math.max(1, nodes))));
  const indices = [...new Set(Array.from({ length: keep }, (_, index) =>
    keep === 1 ? 0 : Math.round(index * (count - 1) / (keep - 1))))];
  const fields: SolverResults['mesh']['fields'] = { displacement: [], pressure: [], von_mises: [] };
  for (const index of indices) for (const name of ['displacement', 'pressure', 'von_mises'] as const) fields[name].push(mesh.fields[name][index].slice());
  const geometry = { ...mesh };
  delete geometry.analytical_frames;
  return { ...result, mesh: { ...geometry, time_steps: indices.map(index => mesh.time_steps[index]), fields } };
}
