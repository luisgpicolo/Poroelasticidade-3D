/**
 * Shared library utilities — re-exported from original paths.
 */

export { apiClient } from '@/lib/api-client';
export { cn } from '@/lib/utils';
export { ROCK_TYPES, getRockById, permeabilityToMillidarcy } from '@/lib/rocks-database';
export type { RockType, PropertyRange } from '@/lib/rocks-database';
export { FLUID_TYPES, getFluidById, viscosityToCentipoise } from '@/lib/fluids-database';
export type { FluidType, FluidPropertyRange } from '@/lib/fluids-database';
export { SCENARIO_PRESETS } from '@/lib/scenario-presets';
export type { ScenarioPreset } from '@/lib/scenario-presets';
