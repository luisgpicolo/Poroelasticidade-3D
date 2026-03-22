/**
 * Shared module — public API.
 *
 * This module provides utilities, components, hooks, and types
 * shared across all micro-frontend modules.
 */

export * from './components';
export * from './hooks';
export * from './lib';
export * from './types';
export { eventBus, withEventBridge } from './event-bus';
export type { EventMap, EventName, EventPayload, EventHandler } from './event-bus';
