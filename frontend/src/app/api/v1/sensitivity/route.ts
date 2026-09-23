import { NextRequest, NextResponse } from "next/server";
import { makeCaseParameterBounds, PARAM_NAMES, OUTPUT_NAMES, sobolTerzaghi, type AnalyticalContext, type ParamName } from "@/lib/analytical-metrics";
import { fetchFemRunParameters } from "@/app/api/v1/_fem-run";
import { geometryFromRunParameters, isFemRunId, materialFromRunParameters, missingInputsMessage, missingMaterialInputs } from "@/lib/backend-simulation";

const LABELS: Record<ParamName, string> = { permeability: "Permeability", young_modulus: "Young’s modulus", biot_coefficient: "Biot coefficient", porosity: "Porosity", poisson_ratio: "Poisson’s ratio" };
const REFERENCE: Record<ParamName, number> = { permeability: 1e-13, young_modulus: 10e9, biot_coefficient: .8, porosity: .2, poisson_ratio: .3 };
type CaseSimulation = { id?: unknown; name?: unknown; status?: unknown; geometry_parameters?: Record<string, unknown>; material_properties?: Record<string, unknown>; solver_settings?: { load_magnitude?: unknown }; boundary_conditions?: { displacement?: Array<{ type?: unknown; value?: unknown }>; traction?: Array<{ value?: unknown }> } };
type Scope = { id: string; label: string; model: "Terzaghi 1D scalar model"; source: "reference" | "completed_simulation"; parameter_bounds: Record<ParamName, { min: number; max: number; log?: boolean }>; constant_conditions: { drainage_height_m: number; applied_load_pa: number; fluid_viscosity_pa_s: number; fluid_bulk_modulus_pa?: number; grain_bulk_modulus_pa?: number }; assumption: string };

/** Quantas entradas materiais a análise precisa — contadas, nunca redigitadas. */
const REQUIRED_INPUT_COUNT = missingMaterialInputs(undefined).length;

function number(value: unknown): number | null { return typeof value === "number" && Number.isFinite(value) ? value : null; }
/** "não foi registrado" e "foi registrado fora do domínio" são recusas diferentes. */
function required(value: unknown, name: string): number { const n = number(value); if (n === null) throw new Error(`${name} is not recorded for the selected simulation.`); return n; }
function positive(value: unknown, max: number, name: string): number { const n = required(value, name); if (n <= 0 || n > max) throw new Error(`${name} must be between 0 and ${max}.`); return n; }
function nonNegative(value: unknown, max: number, name: string): number { const n = required(value, name); if (n < 0 || n > max) throw new Error(`${name} must be between 0 and ${max}.`); return n; }
function baseline(material?: Record<string, unknown>): Record<ParamName, number> {
  // O que falta é DITO pelo nome. "The selected simulation has no material
  // properties." não dizia nem qual entrada falta nem o que fazer — e era o que
  // aparecia para toda execução FEM vinda do backend, que chega sem material.
  const missing = missingMaterialInputs(material as never);
  if (!material || missing.length === REQUIRED_INPUT_COUNT)
    throw new Error("The selected simulation records no material properties, so a case-specific sensitivity cannot be computed. Run it from the solver page, or pick the reference Terzaghi case.");
  if (missing.length)
    throw new Error(`${missingInputsMessage("The selected simulation", missing)} Run it again from the solver page so these inputs are stored with the result, or pick the reference Terzaghi case.`);
  const values = {} as Record<ParamName, number>;
  values.permeability = positive(material.permeability, 1, LABELS.permeability);
  values.young_modulus = positive(material.young_modulus, 1e12, LABELS.young_modulus);
  values.biot_coefficient = nonNegative(material.biot_coefficient, 1, LABELS.biot_coefficient);
  values.porosity = nonNegative(material.porosity, .999999, LABELS.porosity);
  const nu = number(material.poisson_ratio);
  if (nu === null || nu <= -.999999 || nu >= .499) throw new Error("Poisson’s ratio must be between -0.999999 and 0.499.");
  values.poisson_ratio = nu;
  if (values.biot_coefficient > 1 || values.porosity >= 1 || values.poisson_ratio >= .499) throw new Error("The selected simulation has material values outside the analytical model domain.");
  return values;
}
function result(context: AnalyticalContext, analysis_scope: Scope) {
  if (context.load === 0) throw new Error("Sensitivity cannot be calculated for zero applied load because pressure and displacement variance are zero.");
  const sob = sobolTerzaghi(256, 0x9e3779b9, context);
  const parameters = PARAM_NAMES.map((name) => ({ name, label: LABELS[name], S1: Number(sob.avg[name].S1.toFixed(4)), S1_conf: Number(sob.avg[name].conf.toFixed(4)), ST: Number(sob.avg[name].ST.toFixed(4)), ST_conf: Number(sob.avg[name].ST_conf.toFixed(4)) }));
  const output_influence = OUTPUT_NAMES.map((output) => ({ output, parameters: Object.fromEntries(PARAM_NAMES.map((name) => [name, Number(sob.perOutput[output].S1[name].toFixed(4))])) }));
  const sorted = [...parameters].sort((a, b) => b.S1 - a.S1);
  return { status: "completed", analysis_type: "sobol_terzaghi_1d", analysis_scope, parameters, output_influence, num_simulations: sob.nEvals, sampling_method: "Saltelli/Jansen estimators · seeded independent uniform sampling · 128 paired bootstrap replicates (95% normal intervals)", most_influential: sorted[0] ? { name: sorted[0].name, S1: sorted[0].S1 } : null, scatter_data: sob.scatter };
}
function reference() {
  const parameter_bounds = makeCaseParameterBounds(REFERENCE);
  const context: AnalyticalContext = { height: 1, load: 1e6, parameterBounds: parameter_bounds };
  const scope: Scope = { id: "terzaghi-reference", label: "Reference Terzaghi case", model: "Terzaghi 1D scalar model", source: "reference", parameter_bounds, constant_conditions: { drainage_height_m: 1, applied_load_pa: 1e6, fluid_viscosity_pa_s: 1e-3 }, assumption: "Each material input varies independently by ±20% around the reference baseline." };
  return { context, scope };
}
function simulationCase(simulation: CaseSimulation) {
  if (simulation.status !== "completed") throw new Error("Select a completed simulation for case-specific sensitivity.");
  if (typeof simulation.id !== "string" || !simulation.id) throw new Error("The selected simulation has no stable identifier.");
  const material = baseline(simulation.material_properties);
  const parameter_bounds = makeCaseParameterBounds(material);
  const geometry = simulation.geometry_parameters;
  const height = positive(geometry?.height ?? geometry?.depth ?? geometry?.z, 1e4, "Drainage height");
  const savedLoad = number(simulation.solver_settings?.load_magnitude);
  const tractionEntries = [
    ...(simulation.boundary_conditions?.traction ?? []),
    ...(simulation.boundary_conditions?.displacement ?? []).filter((entry) => entry.type === "traction"),
  ];
  const fallbackLoad = tractionEntries
    .map((entry) => number(entry.value))
    .find((entry): entry is number => entry !== null);
  const load = nonNegative(savedLoad ?? (fallbackLoad === undefined ? undefined : Math.abs(fallbackLoad)), 1e10, "Applied load");
  const fluidViscosity = positive(simulation.material_properties?.fluid_viscosity, 1e6, "Fluid viscosity");
  const fluidBulkModulus = number(simulation.material_properties?.fluid_bulk_modulus) ?? undefined;
  const grainBulkModulus = number(simulation.material_properties?.grain_bulk_modulus) ?? undefined;
  const label = typeof simulation.name === "string" && simulation.name.trim() ? simulation.name : simulation.id;
  const context: AnalyticalContext = { height, load, fluidViscosity, fluidBulkModulus, grainBulkModulus, parameterBounds: parameter_bounds };
  const scope: Scope = { id: simulation.id, label, model: "Terzaghi 1D scalar model", source: "completed_simulation", parameter_bounds, constant_conditions: { drainage_height_m: height, applied_load_pa: load, fluid_viscosity_pa_s: fluidViscosity, fluid_bulk_modulus_pa: fluidBulkModulus, grain_bulk_modulus_pa: grainBulkModulus }, assumption: "Each material input varies independently by ±20% around this simulation’s material baseline; the response is the 1-D Terzaghi scalar approximation, not a FEM field sensitivity." };
  return { context, scope };
}

/**
 * Uma execução FEM do backend chega sem material, sem dimensões e sem carga —
 * `GET /api/v1/solver/list` publica seis escalares e nada físico. Os valores com
 * que o worker REALMENTE resolveu ficam no bloco `parameters` guardado junto do
 * resultado, e é dele que a análise passa a ler. Nada é inventado: quando o
 * backend não conhece a execução, o registro submetido segue como está e a
 * recusa diz qual entrada falta.
 */
async function withRunParameters(simulation: CaseSimulation, authorization: string | null): Promise<CaseSimulation> {
  const id = typeof simulation.id === "string" ? simulation.id : "";
  if (!isFemRunId(id)) return simulation;
  const complete = missingMaterialInputs(simulation.material_properties as never).length === 0
    && number(simulation.geometry_parameters?.height) !== null
    && number(simulation.solver_settings?.load_magnitude) !== null;
  if (complete) return simulation;
  const parameters = await fetchFemRunParameters(id, authorization);
  if (!parameters) return simulation;
  const material = materialFromRunParameters(parameters);
  const geometry = geometryFromRunParameters(parameters);
  const load = number(parameters.P0);
  return {
    ...simulation,
    // O que o solver usou tem precedência sobre a cópia do navegador: é o único
    // registro do que de fato foi resolvido.
    material_properties: { ...simulation.material_properties, ...material },
    geometry_parameters: { ...simulation.geometry_parameters, ...geometry },
    solver_settings: { ...simulation.solver_settings, ...(load !== null ? { load_magnitude: load } : {}) },
  };
}

export async function GET() { const selected = reference(); return NextResponse.json(result(selected.context, selected.scope)); }
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({})) as { case_id?: unknown; simulation?: CaseSimulation };
    if (body.case_id !== undefined && body.case_id !== "terzaghi-reference" && body.case_id !== body.simulation?.id) throw new Error("The case identifier does not match the submitted simulation.");
    if (body.case_id === undefined || body.case_id === "terzaghi-reference") {
      const selected = reference();
      return NextResponse.json(result(selected.context, selected.scope));
    }
    const submitted = await withRunParameters(body.simulation ?? {}, request.headers.get("authorization"));
    const selected = simulationCase(submitted);
    return NextResponse.json(result(selected.context, selected.scope));
  } catch (error) { return NextResponse.json({ detail: error instanceof Error ? error.message : "Could not validate the selected sensitivity case." }, { status: 422 }); }
}
