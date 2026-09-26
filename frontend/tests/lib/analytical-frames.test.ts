import { describe, expect, it, vi } from 'vitest';
import { computeTerzaghiAnalytical } from '@/lib/terzaghi-solver';
import { confinedPoint } from '@/lib/confined-consolidation';
import { clearAnalyticalFrameCache, hydrateAnalyticalFrames, isFrameReady, meshFieldRange, prefetchAnalyticalFrames, setFrameCacheBudget } from '@/lib/analytical-frames';
import { RESERVOIR_EXAMPLES } from '@/lib/reservoirs-database';

describe('all analytical frames without a dense time-by-node allocation', () => {
  it.each(['tet4', 'tet10', 'hex8', 'hex27'])('retains all 51 Gassum times for %s', async element_type => {
    const reservoir = RESERVOIR_EXAMPLES.find(r => r.id === 'gassum-atlas')!;
    const { mesh } = await computeTerzaghiAnalytical({ geometry: reservoir.geometry,
      structure: reservoir.structure, element_type, solver: { time_steps: 50, total_time: 100 } });
    expect(mesh.time_steps).toEqual(Array.from({ length: 51 }, (_, i) => i * 2));
    const restored = hydrateAnalyticalFrames(JSON.parse(JSON.stringify(mesh)));
    for (const step of [0, 1, 2, 17, 49, 50]) {
      for (const field of ['displacement', 'pressure', 'von_mises']) {
        expect(restored.fields[field]).toHaveLength(51);
        expect(restored.fields[field][step]).toEqual(mesh.fields[field as keyof typeof mesh.fields][step]);
      }
    }
  }, 120000);

  it('computes omitted intermediate instants from the equation and evicts only cached arrays', async () => {
    const { mesh } = await computeTerzaghiAnalytical({ solver: { time_steps: 119, total_time: 10 } });
    const source = mesh.analytical_frames!;
    // Smallest budget: the cache keeps only its two-frame floor, so eviction is observable.
    clearAnalyticalFrameCache();
    const previous = setFrameCacheBudget(0);
    const initial = mesh.fields.pressure[0];
    const next = mesh.fields.pressure[1];
    expect(mesh.fields.pressure[0]).toBe(initial);
    expect(mesh.fields.pressure[1]).toBe(next);
    void mesh.fields.pressure[2];
    expect(mesh.fields.pressure[0]).not.toBe(initial);
    expect(mesh.fields.pressure[0]).toEqual(initial);
    setFrameCacheBudget(previous);
    for (let step = 0; step <= 119; step++) {
      const node = Math.floor(source.heights.length / 2);
      const exact = confinedPoint(source.constants, source.load, source.heights[node],
        source.normalizedZ[node], mesh.time_steps[step]);
      expect(mesh.fields.pressure[step][node]).toBe(exact.p);
      expect(mesh.fields.displacement[step][node]).toBe(exact.uz);
      expect(mesh.fields.von_mises[step][node]).toBe(exact.vm);
    }
    // Fixed color range agrees with an exhaustive evaluation of all times.
    for (const field of ['pressure', 'displacement', 'von_mises']) {
      const values = Array.from(mesh.fields[field as keyof typeof mesh.fields]).flat();
      expect(meshFieldRange(mesh, field)).toEqual({ min: Math.min(...values), max: Math.max(...values) });
    }
  });

  it('has compact serialization even at 10000 steps, and keeps a cancelled run truncated', async () => {
    const { mesh } = await computeTerzaghiAnalytical({ solver: { time_steps: 10000, total_time: 100 } }, { yieldEvery: 1000 });
    expect(mesh.time_steps).toHaveLength(10001);
    const json = JSON.stringify(mesh);
    expect(json.length).toBeLessThan(400000);
    const restored = hydrateAnalyticalFrames(JSON.parse(json));
    expect(restored.fields.pressure[9999]).toEqual(mesh.fields.pressure[9999]);
    let stop = false;
    const cancelled = await computeTerzaghiAnalytical({ solver: { time_steps: 50, total_time: 100 } }, {
      shouldStop: () => stop, onProgress: p => { if (p.step === 7) stop = true; },
    });
    expect(cancelled.status).toBe('stopped');
    expect(cancelled.mesh.time_steps).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(cancelled.mesh.fields.pressure).toHaveLength(8);
  }, 120000);

  it('keeps many frames within a value budget and shares them between meshes of the same run', async () => {
    clearAnalyticalFrameCache();
    const { mesh } = await computeTerzaghiAnalytical({ solver: { time_steps: 40, total_time: 100 } });
    const json = JSON.stringify(mesh);
    const page = hydrateAnalyticalFrames(JSON.parse(json));
    const stage = hydrateAnalyticalFrames(JSON.parse(json));
    const frames = Array.from({ length: 41 }, (_, step) => page.fields.pressure[step]);
    // The whole small run fits the budget: revisiting a frame is a cache hit...
    for (let step = 0; step <= 40; step++) expect(page.fields.pressure[step]).toBe(frames[step]);
    // ...and the stage's independent copy of the same run reuses the page's work.
    expect(stage.fields.pressure[17]).toBe(frames[17]);
    // A different run never shares frames with this one.
    const other = await computeTerzaghiAnalytical({ solver: { time_steps: 40, total_time: 100 }, load_magnitude: 2e6 });
    expect(other.mesh.fields.pressure[17]).not.toEqual(frames[17]);
  });

  it('pre-evaluates upcoming frames in idle slices, bit-identical to direct evaluation', async () => {
    clearAnalyticalFrameCache();
    const { mesh } = await computeTerzaghiAnalytical({ solver: { time_steps: 30, total_time: 100 } });
    const restored = hydrateAnalyticalFrames(JSON.parse(JSON.stringify(mesh)));
    expect(isFrameReady(restored, 5)).toBe(false);
    prefetchAnalyticalFrames(restored, [5, 6]);
    await vi.waitFor(() => expect(isFrameReady(restored, 6)).toBe(true));
    expect(isFrameReady(restored, 5)).toBe(true);
    const source = restored.analytical_frames!;
    for (const node of [0, Math.floor(source.heights.length / 2), source.heights.length - 1]) {
      const exact = confinedPoint(source.constants, source.load, source.heights[node], source.normalizedZ[node], restored.time_steps[6]);
      expect(restored.fields.pressure[6][node]).toBe(exact.p);
      expect(restored.fields.displacement[6][node]).toBe(exact.uz);
    }
    // Cancelling before the first slice leaves the frame to on-demand evaluation.
    const cancel = prefetchAnalyticalFrames(restored, [9]);
    cancel();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(isFrameReady(restored, 9)).toBe(false);
    expect(restored.fields.pressure[9]).toHaveLength(source.heights.length);
    // Meshes that carry every frame need no prefetch.
    expect(isFrameReady({ time_steps: [0], fields: { pressure: [[1]] } }, 0)).toBe(true);
  });
});
