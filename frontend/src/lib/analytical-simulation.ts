import type { Simulation } from "@/types/simulation";
import { resolveElementType } from "./element-topology";
import {
  computeTerzaghiAnalytical,
  type ReservoirStructure,
} from "./terzaghi-solver";

/** One source for geometry and probe physics in the frontend API. */
export function analyticalSimulation(simulation: Simulation) {
  const geo = simulation.geometry_parameters;
  if (!geo || !(geo.length > 0 && geo.width > 0 && geo.height > 0))
    throw new Error("Simulation has no supported reservoir dimensions");
  const solver = simulation.solver_settings;
  const structure = (geo as unknown as { structure?: ReservoirStructure })
    .structure;
  return computeTerzaghiAnalytical(
    {
      geometry: { length: geo.length, width: geo.width, height: geo.height },
      structure,
      material: simulation.material_properties,
      solver: { total_time: solver.total_time, time_steps: solver.time_steps },
      load_magnitude:
        (solver as { load_magnitude?: number }).load_magnitude ?? 1e6,
      element_type: resolveElementType(solver.element_type, simulation.id),
    },
    { simId: simulation.id },
  );
}
