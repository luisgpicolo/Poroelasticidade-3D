import { describe, expect, it } from 'vitest';
import { computeTerzaghiAnalytical } from '@/lib/terzaghi-solver';
import { materializeHostedResult } from '@/lib/hosted-analytical-server';

describe('hosted analytical result transport', () => {
  it('sends evaluated fields rather than equations for the browser to solve', async () => {
    const original = await computeTerzaghiAnalytical({ solver: { time_steps: 12, total_time: 100 } }, { simId: 'hosted-test' });
    const expected = original.mesh.fields.pressure[12].slice();
    const result = materializeHostedResult(original);
    const transported = JSON.parse(JSON.stringify(result));
    expect(transported.mesh.analytical_frames).toBeUndefined();
    expect(transported.mesh.fields.pressure).toHaveLength(13);
    expect(transported.mesh.fields.pressure[12]).toEqual(expected);
  });
  it('bounds 3D snapshot memory while retaining endpoints and the full probe history', async () => {
    const original = await computeTerzaghiAnalytical({ solver: { time_steps: 100, total_time: 100 } });
    const result = materializeHostedResult(original, 1000);
    expect(result.mesh.time_steps[0]).toBe(0);
    expect(result.mesh.time_steps.at(-1)).toBe(100);
    expect(result.mesh.time_steps.length).toBeLessThan(101);
    expect(result.probes.probe_lines[0].timesteps).toHaveLength(101);
    expect(result.mesh.fields.pressure).toHaveLength(result.mesh.time_steps.length);
  });
});
