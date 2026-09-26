import type { TerzaghiConfig, TerzaghiProgress } from './terzaghi-solver';
import type { SolverResults } from '@/types/solver';
import { hydrateAnalyticalFrames } from './analytical-frames';

/** Same-origin API calculation. No browser fallback or fabricated progress. */
export async function runHostedAnalytical(config: TerzaghiConfig, options: {
  simId: string; signal?: AbortSignal; onProgress?: (progress: TerzaghiProgress) => void;
}): Promise<SolverResults> {
  const response = await fetch('/api/v1/solver/analytical', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config, simulation_id: options.simId }), signal: options.signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail :
    `The hosted solver returned HTTP ${response.status}. Please retry or review the highlighted inputs.`);
  if (data?.simulation_id !== options.simId || data?.solver_type !== 'analytical_terzaghi' ||
      data?.status !== 'completed' || !data?.mesh?.time_steps?.length) {
    throw new Error('The server did not return a complete result for this run. Please retry.');
  }
  // The server sends the lossless analytical representation instead of evaluated
  // snapshots; restore per-frame access (each frame from the closed-form solution).
  if (data.mesh.analytical_frames) {
    try { hydrateAnalyticalFrames(data.mesh); } catch {
      throw new Error('The server returned an invalid analytical field representation. Please retry.');
    }
  }
  options.onProgress?.({ status: 'running', step: config.solver?.time_steps ?? 100,
    total_steps: config.solver?.time_steps ?? 100, time: config.solver?.total_time ?? 10,
    progress: 100, elapsed: data.elapsed_seconds, solver_type: data.solver_type, element_type: data.element_type });
  return data as SolverResults;
}
