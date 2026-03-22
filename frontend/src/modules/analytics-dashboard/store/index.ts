/**
 * Analytics dashboard Zustand store.
 *
 * Manages analytics state: selected model, chart settings, time range.
 * Listens to simulation events for auto-refresh.
 */

import { create } from 'zustand';
import { eventBus } from '@/modules/shared/event-bus';
import type { TimeRange } from '../types';

export interface AnalyticsState {
  /** Currently selected surrogate model ID */
  selectedModelId: string | null;
  /** Time range for time series charts */
  timeRange: TimeRange;
  /** Whether analytics data needs refresh */
  needsRefresh: boolean;
  /** Active simulation for analytics */
  activeSimulationId: string | null;
  /** Active analytics tab */
  activeTab: 'sensitivity' | 'optimization' | 'timeseries' | 'surrogate';

  // Actions
  selectModel: (modelId: string | null) => void;
  setTimeRange: (range: TimeRange) => void;
  setNeedsRefresh: (needs: boolean) => void;
  setActiveSimulationId: (id: string | null) => void;
  setActiveTab: (tab: AnalyticsState['activeTab']) => void;
  refresh: () => void;
}

export const useAnalyticsStore = create<AnalyticsState>((set) => ({
  selectedModelId: null,
  timeRange: 'all',
  needsRefresh: false,
  activeSimulationId: null,
  activeTab: 'sensitivity',

  selectModel: (modelId) => set({ selectedModelId: modelId }),
  setTimeRange: (range) => set({ timeRange: range }),
  setNeedsRefresh: (needs) => set({ needsRefresh: needs }),
  setActiveSimulationId: (id) => set({ activeSimulationId: id }),
  setActiveTab: (tab) => set({ activeTab: tab }),
  refresh: () => set({ needsRefresh: true }),
}));

// ---------------------------------------------------------------------------
// Cross-module event listeners
// ---------------------------------------------------------------------------

// When a simulation completes, flag analytics for refresh
eventBus.on('simulation:completed', ({ simulationId }) => {
  const state = useAnalyticsStore.getState();
  if (state.activeSimulationId === simulationId || !state.activeSimulationId) {
    state.setNeedsRefresh(true);
  }
});

// When a probe is placed in visualization, switch to timeseries
eventBus.on('visualization:probe-placed', ({ simulationId }) => {
  useAnalyticsStore.getState().setActiveTab('timeseries');
  useAnalyticsStore.getState().setActiveSimulationId(simulationId);
});

// Respond to explicit refresh requests
eventBus.on('analytics:refresh', ({ simulationId }) => {
  if (simulationId) {
    useAnalyticsStore.getState().setActiveSimulationId(simulationId);
  }
  useAnalyticsStore.getState().setNeedsRefresh(true);
});
