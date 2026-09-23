/**
 * One shape for a simulation record, whatever server described it.
 *
 * ── The defect this module closes ───────────────────────────────────────────
 * In External FEM mode `GET /api/v1/simulations` merges three sources that do
 * NOT agree on how a run is described:
 *
 *   1. this app's own store and the seeded catalogue — the full `Simulation`;
 *   2. `GET /api/v1/simulations/` of FastAPI — `{ id, name, status, config: {
 *      geometry, material, boundary_conditions, dt, t_end, mesh_divisions } }`,
 *      with no `geometry_type`, no `material_properties`, no `solver_settings`;
 *   3. `GET /api/v1/solver/list` — `{ id, name, status, solver_type,
 *      element_type, total_steps, elapsed_seconds, created_at }`, and nothing
 *      else at all.
 *
 * Items 2 and 3 went into the list verbatim, into `localStorage`, and from
 * there into every consumer. The FEM review caught the two crashes that
 * followed: `capitalize(sim.geometry_type)` on `/dashboard` ("Cannot read
 * properties of undefined (reading 'charAt')") and
 * `cached.solver_settings.solver_type` in `api-client.getSimulation`, which
 * broke `/simulations/<fem-id>` on a direct URL, a reload or a new tab.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 * Everything the backend hands over passes through `normalizeBackendSimulation`
 * ONCE, at the edge. What can be derived is derived and explained here; what
 * cannot be derived stays ABSENT — never a default that looks like measured
 * data. The material properties of a FEniCSx run, for instance, come from the
 * `parameters` block the worker stores with the results
 * (`backend/src/simulation/adapters/celery_solver_task.py`: `E`, `nu`, `k`,
 * `alpha`, `phi`, `mu_f`, `K_f`, `K_s`, `P0`, `H`, `Lx`, `Ly`, `total_time`,
 * `num_steps`) — real values, not guesses. The FastAPI `config.material` block
 * has no fluid viscosity at all, so the normalized record has none either, and
 * the analyses say which value is missing instead of substituting one.
 */

import { DEFAULT_GEOMETRY_TYPE } from "./geometry-type";
import {
  normalizeSimulationStatus,
  type GeometryParameters,
  type MaterialProperties,
  type Simulation,
  type SolverSettings,
} from "@/types/simulation";

/** Identifiers minted by `POST /api/v1/solver/run`: `fem-<epoch-ms>`. */
const FEM_RUN_ID = /^fem-\d+$/;

/** `true` for the `fem-<epoch-ms>` ids the FEniCSx solver router issues. */
export function isFemRunId(value: unknown): value is string {
  return typeof value === "string" && FEM_RUN_ID.test(value);
}

/** `true` when the solver is one of the FEniCSx worker's (never analytical). */
export function isFemSolverType(value: unknown): boolean {
  return typeof value === "string" && value.toLowerCase().startsWith("fenicsx");
}

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Drop the keys whose value could not be resolved — absent says "unknown". */
function compact<T extends object>(value: T): T | undefined {
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

/**
 * The worker's `parameters` block, exactly as
 * `celery_solver_task.run_fenicsx_task` writes it next to the results.
 */
export interface FemRunParameters {
  E?: number;
  nu?: number;
  k?: number;
  alpha?: number;
  phi?: number;
  mu_f?: number;
  K_f?: number;
  K_s?: number;
  P0?: number;
  H?: number;
  Lx?: number;
  Ly?: number;
  total_time?: number;
  num_steps?: number;
}

/** FEniCSx symbol → the frontend's material vocabulary. */
const FEM_MATERIAL_KEYS: ReadonlyArray<[keyof MaterialProperties, keyof FemRunParameters]> = [
  ["young_modulus", "E"],
  ["poisson_ratio", "nu"],
  ["permeability", "k"],
  ["biot_coefficient", "alpha"],
  ["porosity", "phi"],
  ["fluid_viscosity", "mu_f"],
  ["fluid_bulk_modulus", "K_f"],
  ["grain_bulk_modulus", "K_s"],
];

/** Material properties a FEniCSx run actually solved with, or `undefined`. */
export function materialFromRunParameters(
  parameters: unknown,
): Partial<MaterialProperties> | undefined {
  const source = asRecord(parameters);
  if (!source) return undefined;
  const material: Partial<MaterialProperties> = {};
  for (const [target, key] of FEM_MATERIAL_KEYS) {
    const value = num(source[key]);
    if (value !== undefined) material[target] = value;
  }
  return compact(material);
}

/** Box dimensions a FEniCSx run actually meshed, or `undefined`. */
export function geometryFromRunParameters(
  parameters: unknown,
): GeometryParameters | undefined {
  const source = asRecord(parameters);
  if (!source) return undefined;
  return compact({
    length: num(source.Lx),
    width: num(source.Ly),
    height: num(source.H),
  }) as GeometryParameters | undefined;
}

/**
 * FastAPI `config.material` → the frontend's material vocabulary.
 *
 * `Material` in `backend/src/simulation/domain/entities.py` carries no fluid
 * viscosity, so the normalized record carries none: an invented 1e-3 would read
 * exactly like a value the user chose.
 */
function materialFromConfig(config: Record<string, unknown> | undefined) {
  const source = asRecord(config?.material);
  if (!source) return undefined;
  return compact<Partial<MaterialProperties>>({
    young_modulus: num(source.E),
    poisson_ratio: num(source.nu),
    permeability: num(source.k_perm),
    biot_coefficient: num(source.biot_coefficient),
    porosity: num(source.porosity),
  });
}

function geometryFromConfig(config: Record<string, unknown> | undefined) {
  const source = asRecord(config?.geometry);
  if (!source) return undefined;
  return compact({
    length: num(source.length),
    width: num(source.width),
    height: num(source.height),
  }) as GeometryParameters | undefined;
}

/**
 * Applied load of a FastAPI configuration, in Pa.
 *
 * The compressive traction is stored as a Neumann displacement boundary
 * condition with a negative value; the analyses want its magnitude.
 */
function loadFromConfig(config: Record<string, unknown> | undefined): number | undefined {
  const entries = config?.boundary_conditions;
  if (!Array.isArray(entries)) return undefined;
  for (const entry of entries) {
    const bc = asRecord(entry);
    if (!bc) continue;
    const kind = str(bc.bc_type)?.toUpperCase();
    const field = str(bc.field)?.toUpperCase();
    const value = num(bc.value);
    if (kind === "NEUMANN" && field === "DISPLACEMENT" && value !== undefined) {
      return Math.abs(value);
    }
  }
  return undefined;
}

/** Steps a FastAPI configuration asked for: `t_end / dt`, when both are sane. */
function stepsFromConfig(config: Record<string, unknown> | undefined): number | undefined {
  const tEnd = num(config?.t_end);
  const dt = num(config?.dt);
  if (tEnd === undefined || dt === undefined || dt <= 0 || tEnd <= 0) return undefined;
  const steps = Math.round(tEnd / dt);
  return Number.isFinite(steps) && steps > 0 ? steps : undefined;
}

/**
 * Normalize ONE record from any of the three sources into the interface's
 * `Simulation` shape. Returns `null` for anything without a usable identifier.
 *
 * Nothing already declared by the record is overwritten: a full `Simulation`
 * passes through with only its status normalized.
 */
export function normalizeBackendSimulation(raw: unknown): Simulation | null {
  const item = asRecord(raw);
  const id = str(item?.id);
  if (!item || !id) return null;

  const config = asRecord(item.config);
  const parameters = asRecord(item.parameters);
  const declaredSolver = asRecord(item.solver_settings);
  const declaredMaterial = asRecord(item.material_properties) as
    | Partial<MaterialProperties>
    | undefined;
  const declaredGeometry = asRecord(item.geometry_parameters) as
    | GeometryParameters
    | undefined;

  const material =
    declaredMaterial ??
    materialFromRunParameters(parameters) ??
    materialFromConfig(config);

  const geometry_parameters =
    declaredGeometry ??
    geometryFromRunParameters(parameters) ??
    geometryFromConfig(config);

  const solver_type =
    str(item.solver_type) ??
    str(declaredSolver?.solver_type) ??
    // A record shaped by the FastAPI CRUD pipeline is run by the FEniCSx
    // worker: that is the only solver `simulation.run` dispatches to.
    (config ? "fenicsx_biot" : undefined);

  const element_type = str(item.element_type) ?? str(declaredSolver?.element_type);

  const time_steps =
    num(declaredSolver?.time_steps) ??
    num(parameters?.num_steps) ??
    num(item.total_steps) ??
    stepsFromConfig(config);

  const total_time =
    num(declaredSolver?.total_time) ??
    num(parameters?.total_time) ??
    num(config?.t_end);

  const load_magnitude =
    num(declaredSolver?.load_magnitude) ?? num(parameters?.P0) ?? loadFromConfig(config);

  const solver_settings = compact<Partial<SolverSettings>>({
    solver_type,
    element_type,
    time_steps,
    total_time,
    convergence_tolerance: num(declaredSolver?.convergence_tolerance),
    mesh_elements: num(declaredSolver?.mesh_elements),
    load_magnitude,
  });

  // Every domain the FEniCSx worker meshes is a box (`BiotSolver.create_mesh`
  // builds one from `lx`/`ly`/`lz`), and so is every FastAPI `config.geometry`.
  // Saying "block" there is reading the payload, not guessing; a record that
  // declares neither dimensions nor a FEniCSx solver keeps no geometry type.
  const geometry_type =
    str(item.geometry_type) ??
    (geometry_parameters || isFemSolverType(solver_type)
      ? DEFAULT_GEOMETRY_TYPE
      : undefined);

  const normalized = {
    ...(item as Partial<Simulation>),
    id,
    name: str(item.name) ?? id,
    status: normalizeSimulationStatus(item.status),
    progress: num(item.progress),
    current_step: num(item.current_step),
    total_steps: num(item.total_steps) ?? time_steps,
  } as Simulation;

  // A date is never invented. `GET /api/v1/solver/list` answers `null` for a
  // run whose start instant the backend could not resolve, and a record with no
  // date must read as "unknown" — not as the epoch, and not as today.
  const created_at = str(item.created_at);
  if (created_at) normalized.created_at = created_at;
  else delete (normalized as { created_at?: string }).created_at;

  if (geometry_type) normalized.geometry_type = geometry_type;
  if (geometry_parameters) normalized.geometry_parameters = geometry_parameters;
  if (material) normalized.material_properties = material;
  if (solver_settings) normalized.solver_settings = solver_settings;

  // `parameters` and `config` are the servers' own vocabulary; the record the
  // interface consumes keeps only the normalized one.
  const extra = normalized as unknown as Record<string, unknown>;
  delete extra.config;
  delete extra.parameters;

  return normalized;
}

/** Normalize a whole listing, dropping entries without an identifier. */
export function normalizeBackendSimulations(items: unknown): Simulation[] {
  if (!Array.isArray(items)) return [];
  const normalized: Simulation[] = [];
  for (const item of items) {
    const simulation = normalizeBackendSimulation(item);
    if (simulation) normalized.push(simulation);
  }
  return normalized;
}

/** Material inputs the analyses need, in the order a message should list them. */
const REQUIRED_MATERIAL_KEYS: ReadonlyArray<[keyof MaterialProperties, string]> = [
  ["young_modulus", "Young’s modulus"],
  ["poisson_ratio", "Poisson’s ratio"],
  ["permeability", "permeability"],
  ["biot_coefficient", "Biot coefficient"],
  ["porosity", "porosity"],
  ["fluid_viscosity", "fluid viscosity"],
];

/** Names of the material inputs this record does not carry (English, for the UI). */
export function missingMaterialInputs(
  material: Partial<MaterialProperties> | undefined,
): string[] {
  return REQUIRED_MATERIAL_KEYS.filter(
    ([key]) => typeof material?.[key] !== "number" || !Number.isFinite(material[key] as number),
  ).map(([, label]) => label);
}

/** One English sentence naming what a record is missing — never a silent default. */
export function missingInputsMessage(subject: string, missing: string[]): string {
  const list =
    missing.length === 1
      ? missing[0]
      : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `${subject} does not record ${list}.`;
}
