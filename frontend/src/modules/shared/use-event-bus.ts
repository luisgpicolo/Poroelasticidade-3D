'use client';

import { useEffect } from 'react';
import { eventBus } from './event-bus';
import type { EventName, EventHandler } from './event-bus';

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
