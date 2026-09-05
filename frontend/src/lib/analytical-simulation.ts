import type { Simulation } from "@/types/simulation";
import { resolveElementType } from "./element-topology";
import {
  computeTerzaghiAnalytical,
  type ReservoirStructure,
} from "./terzaghi-solver";

/** One source for geometry and probe physics in the frontend API. */
export function analyticalSimulation(simulation: Simulation) {
  const kind = simulation.solver_settings.solver_type;
  const reference = /^demo-(terzaghi|consolidation)-/.test(simulation.id);
  if (kind !== "analytical_terzaghi" && !reference)
    throw new Error("No verified analytical solution is available. FEM results must come from its worker.");
  if (simulation.geometry_type !== "cube")
    throw new Error("Confined consolidation supports a block or heightmap columns only.");
  const bc = simulation.boundary_conditions;
  if (bc) {
    const drained = bc.pressure.filter(b => b.type === "pressure");
    const fixed = bc.displacement.filter(b => b.type === "displacement");
    if (drained.length !== 1 || drained[0].face !== "bottom" || drained[0].value !== 0 ||
        fixed.length !== 1 || fixed[0].face !== "top" ||
        !Array.isArray(fixed[0].value) || fixed[0].value.some(v => v !== 0))
      throw new Error("This analytical model requires a fixed top and a drained base.");
    if (bc.pressure.some(b => b.type === "flux" && b.value !== 0))
      throw new Error("Nonzero boundary flux is unsupported by confined consolidation.");
  }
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
        (solver as { load_magnitude?: number }).load_magnitude ??
        Math.abs(Number(simulation.boundary_conditions?.displacement.find(b => b.type === "traction")?.value ?? 1e6)),
      element_type: resolveElementType(solver.element_type, simulation.id),
    },
    { simId: simulation.id },
  );
}
