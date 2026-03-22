import { create } from "zustand";
import type { ProgressPayload, ConnectionState } from "@/types/websocket";

export interface SimulationProgressState {
  /** Per-simulation progress data keyed by simulation ID */
  progress: Record<string, ProgressPayload>;
  /** Per-simulation connection state */
  connectionStates: Record<string, ConnectionState>;
  /** Update progress for a simulation */
  updateProgress: (id: string, data: ProgressPayload) => void;
  /** Set connection state for a simulation */
  setConnectionState: (id: string, state: ConnectionState) => void;
  /** Clear progress data for a simulation */
  clearProgress: (id: string) => void;
}

export const useSimulationProgressStore = create<SimulationProgressState>(
  (set) => ({
    progress: {},
    connectionStates: {},

    updateProgress: (id, data) =>
      set((state) => ({
        progress: { ...state.progress, [id]: data },
      })),

    setConnectionState: (id, connState) =>
      set((state) => ({
        connectionStates: { ...state.connectionStates, [id]: connState },
      })),

    clearProgress: (id) =>
      set((state) => {
        const { [id]: _removed, ...rest } = state.progress;
        const { [id]: _removedConn, ...restConn } = state.connectionStates;
        return { progress: rest, connectionStates: restConn };
      }),
  })
);
