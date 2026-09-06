import { act, renderHook, cleanup } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useFramePlayback } from '@/hooks/use-frame-playback';
import { useStageStore } from '@/lib/stores/stage';

beforeEach(() => {
  vi.useFakeTimers();
  const store = useStageStore.getState();
  store.setSimulation('frames-test'); store.setField('pressure'); store.setTotalSteps(50);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const draw = () => act(() => {
  const s = useStageStore.getState();
  s.markFrameRendered('frames-test', s.timestep, s.field);
});

describe('playback waits for the actual 3D draw', () => {
  it.each([1, 2, 5, 10])('renders every step at %sx, even after long stalls', speed => {
    const stop = vi.fn();
    renderHook(() => useFramePlayback(true, speed, 50, stop));
    tick(10000);
    expect(useStageStore.getState().timestep).toBe(0);
    for (let step = 0; step < 50; step++) {
      draw();
      tick(500 / speed - 1);
      expect(useStageStore.getState().timestep).toBe(step);
      tick(1);
      expect(useStageStore.getState().timestep).toBe(step + 1);
      tick(10000); // no render yet: no skipped frames or queued transitions
      expect(useStageStore.getState().timestep).toBe(step + 1);
    }
    draw();
    expect(stop).toHaveBeenCalledWith(false);
  });

  it('cancels on pause and ignores acknowledgements from an old simulation or field', () => {
    const stop = vi.fn();
    const view = renderHook(({ playing }) => useFramePlayback(playing, 1, 50, stop),
      { initialProps: { playing: true } });
    act(() => useStageStore.getState().markFrameRendered('old-id', 0, 'pressure'));
    tick(1000); expect(useStageStore.getState().timestep).toBe(0);
    draw(); tick(250); view.rerender({ playing: false }); tick(1000);
    expect(useStageStore.getState().timestep).toBe(0);
    act(() => useStageStore.getState().setField('vonMises'));
    act(() => useStageStore.getState().markFrameRendered('frames-test', 0, 'pressure'));
    view.rerender({ playing: true }); tick(1000);
    expect(useStageStore.getState().timestep).toBe(0);
    draw(); tick(500); expect(useStageStore.getState().timestep).toBe(1);
  });
});
