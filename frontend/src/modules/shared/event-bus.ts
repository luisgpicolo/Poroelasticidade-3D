/**
 * Typed Event Bus for cross-module communication in micro-frontend architecture.
 *
 * Events:
 *   simulation:selected   -> Visualization loads mesh
 *   simulation:completed  -> Analytics refreshes data
 *   visualization:probe-placed -> Analytics shows time history
 *   solver:started        -> Visualization enters streaming mode
 *   solver:stopped        -> Visualization exits streaming mode
 *   solver:progress       -> Progress updates
 */

// ---------------------------------------------------------------------------
// Event type definitions
// ---------------------------------------------------------------------------

export interface EventMap {
  'simulation:selected': { simulationId: string };
  'simulation:completed': { simulationId: string };
  'simulation:created': { simulationId: string };
  'simulation:deleted': { simulationId: string };
  'simulation:status-changed': { simulationId: string; status: string };
  'visualization:probe-placed': { simulationId: string; position: [number, number, number] };
  'visualization:field-changed': { field: string };
  'visualization:timestep-changed': { stepIndex: number; time: number };
  'solver:started': { simulationId: string };
  'solver:stopped': { simulationId: string };
  'solver:progress': { simulationId: string; progress: number; step: number; totalSteps: number };
  'analytics:refresh': { simulationId?: string };
}

export type EventName = keyof EventMap;
export type EventPayload<T extends EventName> = EventMap[T];
export type EventHandler<T extends EventName> = (payload: EventPayload<T>) => void;

// ---------------------------------------------------------------------------
// EventBus singleton
// ---------------------------------------------------------------------------

class EventBus {
  private listeners = new Map<string, Set<EventHandler<any>>>();

  /**
   * Subscribe to an event. Returns an unsubscribe function.
   */
  on<T extends EventName>(event: T, handler: EventHandler<T>): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(handler);

    return () => {
      this.listeners.get(event)?.delete(handler);
    };
  }

  /**
   * Subscribe to an event, auto-unsubscribes after first invocation.
   */
  once<T extends EventName>(event: T, handler: EventHandler<T>): () => void {
    const wrapper: EventHandler<T> = (payload) => {
      handler(payload);
      this.listeners.get(event)?.delete(wrapper);
    };
    return this.on(event, wrapper);
  }

  /**
   * Emit an event to all subscribers.
   */
  emit<T extends EventName>(event: T, payload: EventPayload<T>): void {
    const handlers = this.listeners.get(event);
    if (handlers) {
      handlers.forEach((handler) => {
        try {
          handler(payload);
        } catch (err) {
          console.error(`[EventBus] Error in handler for "${event}":`, err);
        }
      });
    }
  }

  /**
   * Remove all listeners for a specific event, or all events.
   */
  off<T extends EventName>(event?: T): void {
    if (event) {
      this.listeners.delete(event);
    } else {
      this.listeners.clear();
    }
  }

  /**
   * Get the count of listeners for a given event.
   */
  listenerCount(event: EventName): number {
    return this.listeners.get(event)?.size ?? 0;
  }
}

/** Singleton event bus instance shared across all modules */
export const eventBus = new EventBus();

// ---------------------------------------------------------------------------
// React hook for event bus
// ---------------------------------------------------------------------------

import { useEffect } from 'react';

/**
 * React hook that subscribes to an event bus event and auto-unsubscribes on unmount.
 *
 * @example
 * useEventBus('simulation:selected', ({ simulationId }) => {
 *   loadMesh(simulationId);
 * });
 */
export function useEventBus<T extends EventName>(
  event: T,
  handler: EventHandler<T>,
): void {
  useEffect(() => {
    const unsub = eventBus.on(event, handler);
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event]);
}

// ---------------------------------------------------------------------------
// Zustand middleware for cross-store synchronization
// ---------------------------------------------------------------------------

import type { StateCreator, StoreMutatorIdentifier } from 'zustand';

/**
 * Zustand middleware that emits events when store state changes.
 * Enables cross-module synchronization without direct store imports.
 *
 * @example
 * const useStore = create(
 *   withEventBridge<MyState>(
 *     (set) => ({ ... }),
 *     (state, prevState) => {
 *       if (state.selectedId !== prevState.selectedId && state.selectedId) {
 *         eventBus.emit('simulation:selected', { simulationId: state.selectedId });
 *       }
 *     }
 *   )
 * );
 */
export function withEventBridge<
  T extends object,
  Mps extends [StoreMutatorIdentifier, unknown][] = [],
  Mcs extends [StoreMutatorIdentifier, unknown][] = [],
>(
  config: StateCreator<T, Mps, Mcs>,
  bridge: (state: T, prevState: T) => void,
): StateCreator<T, Mps, Mcs> {
  return (set, get, api) => {
    const bridgedSet = ((...args: any[]) => {
      const prevState = get();
      (set as Function)(...args);
      const nextState = get();
      bridge(nextState, prevState);
    }) as typeof set;
    return config(bridgedSet, get, api);
  };
}
