/** Status of a simulation run */
export type SimulationStatus = "pending" | "running" | "completed" | "failed";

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
}

/** Geometry parameters (dimensions vary by geometry type) */
export interface GeometryParameters {
  [key: string]: number;
}

/** Full simulation entity returned by the backend */
export interface Simulation {
  id: string;
  name: string;
  description?: string;
  status: SimulationStatus;
  progress?: number;
  current_step?: number;
  total_steps?: number;
  geometry_type: string;
  geometry_parameters?: GeometryParameters;
  material_properties: MaterialProperties;
  boundary_conditions?: BoundaryConditions;
  solver_settings: SolverSettings;
  mesh_file?: string;
  result_file?: string;
  error_message?: string;
  created_at: string;
  updated_at?: string;
  started_at?: string;
  completed_at?: string;
}

/** Payload for creating a new simulation */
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
