import type { SolverResults } from '@/types/solver';

const FIELD_NAMES = ['displacement', 'pressure', 'von_mises'] as const;

/**
 * Prepare a hosted analytical result for transport.
 *
 * The confined-consolidation solution is closed-form per column, so its lossless
 * representation is small: the solution constants, the load, and each node's
 * column height and normalized depth. Sending that representation keeps EVERY
 * requested time step displayable in 3D (a 100-step run shows 101 frames).
 * Each frame is evaluated from the same equation the server used — never by
 * temporal interpolation — so no frame is invented.
 *
 * Until 2026-09-26 this function evaluated a 150,000 node-frame budget on the
 * server and dropped the representation. On a real reservoir mesh (Volve, Tet10)
 * that kept 6 of 101 frames, and the viewer showed "6/101 frames". The node
 * arrays of the representation are far smaller than even a handful of evaluated
 * frames, so the budget was the wrong trade-off.
 *
 * A result without the representation (not produced by the current solver)
 * keeps the bounded snapshot sampling below.
 */
export function transportHostedResult(result: SolverResults, nodeFrameBudget = 150_000): SolverResults {
  const mesh = result.mesh;
  if (mesh.analytical_frames) {
    return { ...result, mesh: { ...mesh, fields: { displacement: [], pressure: [], von_mises: [] } } };
  }
  return sampleHostedSnapshots(result, nodeFrameBudget);
}

/** Evaluate a bounded set of snapshots, retaining the first and last instants and the full probe history. */
export function sampleHostedSnapshots(result: SolverResults, nodeFrameBudget = 150_000): SolverResults {
  const mesh = result.mesh;
  const count = mesh.time_steps.length;
  const nodes = mesh.vertices.length / 3;
  const keep = Math.min(count, Math.max(2, Math.floor(nodeFrameBudget / Math.max(1, nodes))));
  const indices = [...new Set(Array.from({ length: keep }, (_, index) =>
    keep === 1 ? 0 : Math.round(index * (count - 1) / (keep - 1))))];
  const fields: SolverResults['mesh']['fields'] = { displacement: [], pressure: [], von_mises: [] };
  for (const index of indices) for (const name of FIELD_NAMES) fields[name].push(mesh.fields[name][index].slice());
  const geometry = { ...mesh };
  delete geometry.analytical_frames;
  return { ...result, mesh: { ...geometry, time_steps: indices.map(index => mesh.time_steps[index]), fields } };
}
