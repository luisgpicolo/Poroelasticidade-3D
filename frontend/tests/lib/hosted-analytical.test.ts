import { describe, expect, it } from 'vitest';
import { computeTerzaghiAnalytical } from '@/lib/terzaghi-solver';
import { sampleHostedSnapshots, transportHostedResult } from '@/lib/hosted-analytical-server';
import { hydrateAnalyticalFrames } from '@/lib/analytical-frames';

describe('hosted analytical result transport', () => {
  it('transports the lossless representation so every requested time is a 3D frame', async () => {
    const original = await computeTerzaghiAnalytical({ solver: { time_steps: 100, total_time: 100 } }, { simId: 'hosted-test' });
    const expectedMid = original.mesh.fields.pressure[37].slice();
    const expectedLast = original.mesh.fields.displacement[100].slice();
    const transported = JSON.parse(JSON.stringify(transportHostedResult(original)));

    // Nothing evaluated travels; the representation does.
    expect(transported.mesh.analytical_frames).toBeDefined();
    expect(transported.mesh.fields.pressure).toEqual([]);
    expect(transported.mesh.time_steps).toHaveLength(101);
    expect(transported.probes.probe_lines[0].timesteps).toHaveLength(101);

    hydrateAnalyticalFrames(transported.mesh);
    expect(transported.mesh.fields.pressure).toHaveLength(101);
    expect(transported.mesh.fields.pressure[37]).toEqual(expectedMid);
    expect(transported.mesh.fields.displacement[100]).toEqual(expectedLast);
  });

  it("distinct frames evolve over the whole run (no repeated snapshot)", async () => {
    // total_time 1 s keeps the default 1 m block consolidating over every step
    // (Tv_end ~ 1.3); at 100 s it is fully consolidated by step 2 and later frames
    // are legitimately identical.
    const original = await computeTerzaghiAnalytical({ solver: { time_steps: 20, total_time: 1 } });
    const transported = JSON.parse(JSON.stringify(transportHostedResult(original)));
    hydrateAnalyticalFrames(transported.mesh);
    const field = transported.mesh.fields.displacement as number[][];
    const signature = (frame: number[]) => frame.reduce((sum, v) => sum + Math.abs(v), 0);
    for (let step = 1; step < field.length; step++) {
      expect(signature(field[step])).not.toBe(signature(field[step - 1]));
    }
  });

  it('keeps bounded sampling, endpoints and the full probe history for results without the representation', async () => {
    const original = await computeTerzaghiAnalytical({ solver: { time_steps: 100, total_time: 100 } });
    const result = sampleHostedSnapshots(original, 1000);
    expect(result.mesh.analytical_frames).toBeUndefined();
    expect(result.mesh.time_steps[0]).toBe(0);
    expect(result.mesh.time_steps.at(-1)).toBe(100);
    expect(result.mesh.time_steps.length).toBeLessThan(101);
    expect(result.probes.probe_lines[0].timesteps).toHaveLength(101);
    expect(result.mesh.fields.pressure).toHaveLength(result.mesh.time_steps.length);
  });
});
