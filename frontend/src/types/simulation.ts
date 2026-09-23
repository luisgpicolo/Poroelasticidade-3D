/**
 * Status of a simulation run — the single vocabulary the UI renders.
 *
 * Three different spellings reach the frontend and all of them must land here:
 *   - the Next.js routes and the browser runs, which already write these words;
 *   - the FastAPI response schema (`SimulationStatus` in
 *     `backend/src/api/schemas/simulation.py`): draft | queued | running |
 *     completed | failed | cancelled;
 *   - the uppercase domain entity spelling
 *     (`backend/src/simulation/domain/entities.py`): PENDING | MESHING |
 *     RUNNING | COMPLETED | FAILED | CANCELLED, which the CRUD routes used to
 *     serialise verbatim and that persisted runs may still carry.
 * `normalizeSimulationStatus` below is the one place that maps them; nothing
 * else should lowercase a status by hand.
 */
export type SimulationStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

/**
 * Map any status a server may report onto {@link SimulationStatus}.
 *
 * `draft` and `queued` (API) and `PENDING` (domain) are all "waiting to start"
 * — the UI calls that *pending*. `MESHING` is work already under way, so it is
 * *running*. A cancelled run keeps its own word: showing it as failed would
 * claim an error that never happened. Anything unrecognised stays *pending*
 * rather than being invented into a terminal state.
 */
export function normalizeSimulationStatus(raw: unknown): SimulationStatus {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  switch (value) {
    case "running":
    case "meshing":
      return "running";
    case "completed":
      return "completed";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "canceled":
    case "stopped":
      return "cancelled";
    default:
      // draft | queued | pending | anything unknown
      return "pending";
  }
}

/** Material properties for the poroelastic model */
export interface MaterialProperties {
  young_modulus: number;
  poisson_ratio: number;
  permeability: number;
  biot_coefficient: number;
  porosity: number;
  fluid_viscosity: number;
  fluid_bulk_modulus?: number;
  grain_bulk_modulus?: number;
}

/** Boundary condition entry */
export interface BoundaryCondition {
  type: "displacement" | "pressure" | "traction" | "flux" | "roller";
  face: string;
  value: number | number[];
}

/** Boundary conditions grouped by type */
export interface BoundaryConditions {
  displacement: BoundaryCondition[];
  pressure: BoundaryCondition[];
}

/** Solver configuration */
export interface SolverSettings {
  time_steps: number;
  total_time: number;
  convergence_tolerance: number;
  solver_type?: string;
  element_type?: string;
  mesh_elements?: number; // number of FEM mesh elements (default: 1000)
  /**
   * Applied load in Pa. Written by the solver page and recovered from the
   * FEniCSx worker's `parameters.P0`; the sensitivity route reads it as the
   * case's constant applied load.
   */
  load_magnitude?: number;
}

/** Geometry parameters (dimensions vary by geometry type) */
export interface GeometryParameters {
  [key: string]: number;
}

/**
 * Full simulation entity as the interface consumes it.
 *
 * `geometry_type`, `material_properties` and `solver_settings` are OPTIONAL and
 * the material/solver blocks are partial on purpose. A record reaching the
 * interface may come from three servers that describe a run differently:
 *
 *   - this app's own routes and the seeded catalogue, which write every field;
 *   - `GET /api/v1/simulations/` of FastAPI, whose `config.material` has no
 *     fluid viscosity at all (`backend/src/simulation/domain/entities.py`);
 *   - `GET /api/v1/solver/list`, which describes a FEniCSx run with
 *     `solver_type`/`element_type`/`total_steps` and nothing else.
 *
 * Declaring the fields as always present was the lie behind the two crashes the
 * FEM review found: `capitalize(sim.geometry_type)` on the dashboard and
 * `cached.solver_settings.solver_type` in `api-client`. `normalizeBackendSimulation`
 * (`lib/backend-simulation.ts`) fills in everything that can be derived; what
 * cannot be derived stays absent, and every consumer must say so instead of
 * crashing or inventing a value.
 */
export interface Simulation {
  id: string;
  name: string;
  description?: string;
  status: SimulationStatus;
  progress?: number;
  current_step?: number;
  total_steps?: number;
  geometry_type?: string;
  geometry_parameters?: GeometryParameters;
  material_properties?: Partial<MaterialProperties>;
  boundary_conditions?: BoundaryConditions;
  solver_settings?: Partial<SolverSettings>;
  mesh_file?: string;
  result_file?: string;
  error_message?: string;
  created_at: string;
  updated_at?: string;
  started_at?: string;
  completed_at?: string;
}

/**
 * Payload for creating a new simulation.
 *
 * This is the contract of the Next.js route `POST /api/v1/simulations`, which
 * is where the browser posts. It is deliberately NOT the FastAPI
 * `SimulationCreate` (`material.youngs_modulus`, `mesh.dimensions/divisions`,
 * `time.total_time/time_step`): that schema belongs to the Postgres-backed CRUD
 * pipeline, while the fields below are what the run form fills in and what the
 * viewer reads back. Posting this body straight at FastAPI answers 422, so the
 * browser bundle must keep its API base empty and go through the Next routes —
 * see the frontend service in `docker-compose.yml`.
 */
export interface SimulationCreate {
  name: string;
  description?: string;
  geometry_type: string;
  geometry_parameters?: GeometryParameters;
  material_properties: MaterialProperties;
  boundary_conditions?: BoundaryConditions;
  solver_settings: SolverSettings;
}

/** Payload for partially updating a simulation */
export type SimulationUpdate = Partial<SimulationCreate>;
