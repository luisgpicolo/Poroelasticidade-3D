/**
 * Simulation management Zustand store.
 *
 * Manages simulation selection, filtering, and CRUD state.
 * Emits events via the event bus for cross-module communication.
 */

import { create } from 'zustand';
import { eventBus, withEventBridge } from '@/modules/shared/event-bus';
import type { SimulationFilter, SimulationSortField, SortDirection } from '../types';

export interface SimulationManagementState {
  /** Currently selected simulation ID */
  selectedSimulationId: string | null;
  /** Active status filter */
  filter: SimulationFilter;
  /** Sort field */
  sortField: SimulationSortField;
  /** Sort direction */
  sortDirection: SortDirection;

  /** Select a simulation */
  selectSimulation: (id: string | null) => void;
  /** Set filter */
  setFilter: (filter: SimulationFilter) => void;
  /** Set sort */
  setSort: (field: SimulationSortField, direction?: SortDirection) => void;
  /** Toggle sort direction */
  toggleSortDirection: () => void;
}

export const useSimulationManagementStore = create<SimulationManagementState>()(
  withEventBridge(
    (set) => ({
      selectedSimulationId: null,
      filter: 'all',
      sortField: 'created_at',
      sortDirection: 'desc',

      selectSimulation: (id) => set({ selectedSimulationId: id }),
      setFilter: (filter) => set({ filter }),
      setSort: (field, direction) =>
        set((state) => ({
          sortField: field,
          sortDirection: direction ?? state.sortDirection,
        })),
      toggleSortDirection: () =>
        set((state) => ({
          sortDirection: state.sortDirection === 'asc' ? 'desc' : 'asc',
        })),
    }),
    // Event bridge: emit events on state transitions
    (state, prevState) => {
      if (
        state.selectedSimulationId !== prevState.selectedSimulationId &&
        state.selectedSimulationId
      ) {
        eventBus.emit('simulation:selected', {
          simulationId: state.selectedSimulationId,
        });
      }
    },
  ),
);
