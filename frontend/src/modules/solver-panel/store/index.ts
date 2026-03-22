/**
 * Solver panel Zustand store.
 *
 * Manages solver configuration and execution state.
 * Emits events when solver starts/stops for visualization integration.
 */

import { create } from 'zustand';
import { eventBus, withEventBridge } from '@/modules/shared/event-bus';
import type { SolverStatus, SolverLogEntry } from '../types';

export interface SolverState {
  /** Current solver status */
  status: SolverStatus;
  /** Active simulation being solved */
  activeSimulationId: string | null;
  /** Current solver step */
  currentStep: number;
  /** Total solver steps */
  totalSteps: number;
  /** Progress percentage (0-100) */
  progress: number;
  /** Solver log entries */
  logEntries: SolverLogEntry[];
  /** Convergence residual */
  residual: number | null;
  /** Elapsed time in seconds */
  elapsedTime: number;

  // Actions
  setStatus: (status: SolverStatus) => void;
  startSolver: (simulationId: string, totalSteps: number) => void;
  stopSolver: () => void;
  updateProgress: (step: number, residual?: number) => void;
  addLogEntry: (entry: SolverLogEntry) => void;
  clearLog: () => void;
  setElapsedTime: (time: number) => void;
  reset: () => void;
}

export const useSolverStore = create<SolverState>()(
  withEventBridge(
    (set) => ({
      status: 'idle',
      activeSimulationId: null,
      currentStep: 0,
      totalSteps: 0,
      progress: 0,
      logEntries: [],
      residual: null,
      elapsedTime: 0,

      setStatus: (status) => set({ status }),
      startSolver: (simulationId, totalSteps) =>
        set({
          status: 'running',
          activeSimulationId: simulationId,
          totalSteps,
          currentStep: 0,
          progress: 0,
          residual: null,
          elapsedTime: 0,
        }),
      stopSolver: () =>
        set({ status: 'idle' }),
      updateProgress: (step, residual) =>
        set((state) => ({
          currentStep: step,
          progress: state.totalSteps > 0 ? (step / state.totalSteps) * 100 : 0,
          residual: residual ?? state.residual,
        })),
      addLogEntry: (entry) =>
        set((state) => ({
          logEntries: [...state.logEntries, entry].slice(-500),
        })),
      clearLog: () => set({ logEntries: [] }),
      setElapsedTime: (time) => set({ elapsedTime: time }),
      reset: () =>
        set({
          status: 'idle',
          activeSimulationId: null,
          currentStep: 0,
          totalSteps: 0,
          progress: 0,
          logEntries: [],
          residual: null,
          elapsedTime: 0,
        }),
    }),
    // Event bridge
    (state, prevState) => {
      // Emit solver:started when transitioning to running
      if (state.status === 'running' && prevState.status !== 'running' && state.activeSimulationId) {
        eventBus.emit('solver:started', { simulationId: state.activeSimulationId });
      }
      // Emit solver:stopped when transitioning away from running
      if (state.status !== 'running' && prevState.status === 'running' && prevState.activeSimulationId) {
        eventBus.emit('solver:stopped', { simulationId: prevState.activeSimulationId });
      }
      // Emit progress updates
      if (
        state.status === 'running' &&
        state.currentStep !== prevState.currentStep &&
        state.activeSimulationId
      ) {
        eventBus.emit('solver:progress', {
          simulationId: state.activeSimulationId,
          progress: state.progress,
          step: state.currentStep,
          totalSteps: state.totalSteps,
        });
      }
      // Emit simulation:completed when solver completes
      if (state.status === 'completed' && prevState.status === 'running' && state.activeSimulationId) {
        eventBus.emit('simulation:completed', { simulationId: state.activeSimulationId });
      }
    },
  ),
);
