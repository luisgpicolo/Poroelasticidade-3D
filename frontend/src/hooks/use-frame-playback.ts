'use client';
import { useEffect } from 'react';
import { useStageStore } from '@/lib/stores/stage';

/** One scheduled transition per rendered frame. A slow render or background
 * tab can delay playback but can never build up catch-up ticks. */
export function useFramePlayback(playing: boolean, speed: number, lastStep: number,
  setPlaying: (playing: boolean) => void) {
  const rendered = useStageStore(s => s.renderedFrame);
  const step = useStageStore(s => s.timestep);
  useEffect(() => {
    if (!playing || !rendered || rendered.step !== step || lastStep < 1) return;
    if (step >= lastStep) { setPlaying(false); return; }
    const timer = setTimeout(() => {
      const state = useStageStore.getState();
      if (state.renderedFrame === rendered && state.timestep === step)
        state.setTimestep(step + 1);
    }, 500 / speed);
    return () => clearTimeout(timer);
  }, [playing, speed, lastStep, rendered, step, setPlaying]);
}
