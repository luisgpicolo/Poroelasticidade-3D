/**
 * Visualization 3D Zustand store.
 *
 * Manages visualization state: active field, timestep, camera, render mode.
 * Listens to simulation:selected events to load new meshes.
 */

import { create } from 'zustand';
import { eventBus, withEventBridge } from '@/modules/shared/event-bus';
import type { CameraState, RenderMode, ScalarField } from '../types';

export interface VisualizationState {
  /** Currently loaded simulation ID */
  simulationId: string | null;
  /** Active scalar field */
  activeField: ScalarField;
  /** Current timestep index */
  currentStepIndex: number;
  /** Available fields from mesh data */
  availableFields: string[];
  /** Total timestep count */
  totalSteps: number;
  /** Whether playback is active */
  isPlaying: boolean;
  /** Playback speed multiplier */
  playbackSpeed: number;
  /** Render mode */
  renderMode: RenderMode;
  /** Show bounding box */
  showBoundingBox: boolean;
  /** Is mesh loading */
  isLoading: boolean;
  /** Whether visualization is in streaming mode (live solver data) */
  isStreaming: boolean;

  // Actions
  setSimulationId: (id: string | null) => void;
  setActiveField: (field: ScalarField) => void;
  setCurrentStepIndex: (index: number) => void;
  setAvailableFields: (fields: string[]) => void;
  setTotalSteps: (count: number) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlayback: () => void;
  setPlaybackSpeed: (speed: number) => void;
  setRenderMode: (mode: RenderMode) => void;
  toggleBoundingBox: () => void;
  setIsLoading: (loading: boolean) => void;
  setIsStreaming: (streaming: boolean) => void;
  stepForward: () => void;
  stepBackward: () => void;
}

export const useVisualizationStore = create<VisualizationState>()(
  withEventBridge(
    (set, get) => ({
      simulationId: null,
      activeField: 'displacement',
      currentStepIndex: 0,
      availableFields: [],
      totalSteps: 0,
      isPlaying: false,
      playbackSpeed: 1,
      renderMode: 'solid',
      showBoundingBox: false,
      isLoading: false,
      isStreaming: false,

      setSimulationId: (id) =>
        set({ simulationId: id, currentStepIndex: 0, isPlaying: false }),
      setActiveField: (field) => set({ activeField: field }),
      setCurrentStepIndex: (index) => set({ currentStepIndex: index }),
      setAvailableFields: (fields) => set({ availableFields: fields }),
      setTotalSteps: (count) => set({ totalSteps: count }),
      setIsPlaying: (playing) => set({ isPlaying: playing }),
      togglePlayback: () => set((s) => ({ isPlaying: !s.isPlaying })),
      setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),
      setRenderMode: (mode) => set({ renderMode: mode }),
      toggleBoundingBox: () => set((s) => ({ showBoundingBox: !s.showBoundingBox })),
      setIsLoading: (loading) => set({ isLoading: loading }),
      setIsStreaming: (streaming) => set({ isStreaming: streaming }),
      stepForward: () =>
        set((s) => ({
          currentStepIndex: Math.min(s.currentStepIndex + 1, s.totalSteps - 1),
        })),
      stepBackward: () =>
        set((s) => ({
          currentStepIndex: Math.max(s.currentStepIndex - 1, 0),
        })),
    }),
    // Event bridge
    (state, prevState) => {
      if (state.activeField !== prevState.activeField) {
        eventBus.emit('visualization:field-changed', { field: state.activeField });
      }
      if (state.currentStepIndex !== prevState.currentStepIndex) {
        eventBus.emit('visualization:timestep-changed', {
          stepIndex: state.currentStepIndex,
          time: 0, // Will be populated by component
        });
      }
    },
  ),
);

// ---------------------------------------------------------------------------
// Cross-module event listeners
// ---------------------------------------------------------------------------

// When a simulation is selected, update the visualization store
eventBus.on('simulation:selected', ({ simulationId }) => {
  useVisualizationStore.getState().setSimulationId(simulationId);
});

// When solver starts, enter streaming mode
eventBus.on('solver:started', () => {
  useVisualizationStore.getState().setIsStreaming(true);
});

// When solver stops, exit streaming mode
eventBus.on('solver:stopped', () => {
  useVisualizationStore.getState().setIsStreaming(false);
});
