import type { Simulation } from "@/types/simulation";
import { resolveElementType } from "./element-topology";
import { isColumnGeometry, unsupportedGeometryMessage } from "./geometry-type";
import {
  computeTerzaghiAnalytical,
  type ReservoirStructure,
} from "./terzaghi-solver";

/** One source for geometry and probe physics in the frontend API. */
export function analyticalSimulation(simulation: Simulation) {
  const kind = simulation.solver_settings?.solver_type;
  const reference = /^demo-(terzaghi|consolidation)-/.test(simulation.id);
  if (kind !== "analytical_terzaghi" && !reference)
    throw new Error("No verified analytical solution is available. FEM results must come from its worker.");
  // FE-A-02: um bloco é um bloco, escreva-se ele "block" (página do solver),
  // "cube" (exemplos semeados) ou "heightmap" (preset de geometria real). A
  // lista vive em `geometry-type.ts` para que malha, sondas, série temporal e
  // execução recusem e aceitem exatamente as mesmas palavras.
  if (!isColumnGeometry(simulation.geometry_type))
    throw new Error(unsupportedGeometryMessage(simulation.geometry_type));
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
  // Opcional no registro: um item listado pelo backend não o traz. O solver
  // analítico já tem padrões documentados para cada campo ausente.
  const solver = simulation.solver_settings ?? {};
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
