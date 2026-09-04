export interface ScenarioPreset {
  id: string;
  name: string;
  description: string;
  rock_id: string;
  fluid_id: string;
  geometry: { type: string; dims: [number, number, number] };
  solver: { time_steps: number; total_time: number; tolerance: number };
  difficulty: 'beginner' | 'intermediate' | 'advanced';
}

export const SCENARIO_PRESETS: ScenarioPreset[] = [
  { id: "terzaghi_validation", name: "Terzaghi Consolidation (Benchmark)", description: "Classic 1D validation against the analytical solution", rock_id: "berea_sandstone", fluid_id: "pure_water", geometry: { type: "cube", dims: [1, 1, 10] }, solver: { time_steps: 100, total_time: 10, tolerance: 1e-8 }, difficulty: "beginner" },
  { id: "mandel_validation", name: "Mandel Problem (Benchmark)", description: "2D validation with the Mandel-Cryer effect", rock_id: "indiana_limestone", fluid_id: "pure_water", geometry: { type: "cube", dims: [10, 2, 1] }, solver: { time_steps: 200, total_time: 50, tolerance: 1e-7 }, difficulty: "intermediate" },
  { id: "presalt_production", name: "Pre-Salt Production Scenario", description: "Carbonate reservoir depletion in Brazil's pre-salt with light oil", rock_id: "pre_salt_carbonate", fluid_id: "light_crude_oil", geometry: { type: "cube", dims: [500, 50, 200] }, solver: { time_steps: 500, total_time: 365*24*3600, tolerance: 1e-6 }, difficulty: "advanced" },
  { id: "north_sea_compaction", name: "North Sea Chalk Compaction", description: "Compaction-driven subsidence in a chalk reservoir (Ekofisk)", rock_id: "north_sea_chalk", fluid_id: "formation_brine", geometry: { type: "cube", dims: [1000, 100, 300] }, solver: { time_steps: 300, total_time: 10*365*24*3600, tolerance: 1e-6 }, difficulty: "advanced" },
  { id: "co2_injection", name: "CO₂ Geological Storage", description: "Supercritical CO₂ injection simulation in a saline aquifer", rock_id: "castlegate_sandstone", fluid_id: "supercritical_co2", geometry: { type: "cube", dims: [200, 30, 50] }, solver: { time_steps: 200, total_time: 365*24*3600, tolerance: 1e-7 }, difficulty: "advanced" },
  { id: "tight_gas_reservoir", name: "Tight Gas Extraction", description: "Unconventional gas reservoir in tight sandstone", rock_id: "tight_sandstone", fluid_id: "gas_condensate", geometry: { type: "cube", dims: [100, 20, 20] }, solver: { time_steps: 150, total_time: 30*24*3600, tolerance: 1e-7 }, difficulty: "intermediate" },
  { id: "heavy_oil_thermal", name: "Heavy Oil Thermal Recovery", description: "Heavy oil production with geomechanical effects", rock_id: "boise_sandstone", fluid_id: "heavy_crude_oil", geometry: { type: "cube", dims: [200, 30, 30] }, solver: { time_steps: 200, total_time: 180*24*3600, tolerance: 1e-6 }, difficulty: "advanced" }
];

export function getPresetById(id: string): ScenarioPreset | undefined {
  return SCENARIO_PRESETS.find(p => p.id === id);
}
