import type { AnalyticalFrames } from '@/lib/analytical-frames';
export interface SimConfig {
  // Geometry
  length: number;
  width: number;
  height: number;
  // Material & Fluid
  rockId: string;
  fluidId: string;
  fluidBulkModulus?: number;
  // Element type
  elementType: string;
  // Solver
  timeSteps: number;
  totalTime: number;
  tolerance: number;
  elementSize: number;
  // Boundary conditions
  loadMagnitude: number;
  // Optional: id of a real-reservoir preset (reservoirs-database). When set,
  // material/fluid come from the reservoir instead of rockId/fluidId.
  reservoirId?: string;
}

export type SimStatus = "idle" | "running" | "completed" | "error";

export interface StatusResponse {
  simulation_id: string;
  status: string;
  solver_type?: string;
  element_type?: string;
  progress?: number;
  step?: number;
  total_steps?: number;
  time?: number;
  elapsed?: number;
  message?: string;
  error?: string;
  _results?: SolverResults;
}

export interface SolverResults {
  simulation_id: string;
  solver_type: string;
  element_type: string;
  status: string;
  elapsed_seconds: number;
  mesh: {
    vertices: number[];
    cells: number[];
    /** Flat vertex-index pairs [a0,b0, a1,b1, ...] for the element-edge wireframe. */
    edges?: number[];
  element_type?: string;
  elements?: number[][];
  node_indices?: number[];
      analytical_frames?: AnalyticalFrames;
    time_steps: number[];
    fields: {
      displacement: number[][];
      pressure: number[][];
      von_mises: number[][];
    };
  };
  probes: {
    probe_lines: Array<{
      id: string;
      label: string;
      positions: number[];
      x?: number;
      y?: number;
      timesteps: Array<{
        time: number;
        step: number;
        displacement_z: number[];
        pressure: number[];
        von_mises: number[];
      }>;
    }>;
  };
  parameters: {
    E: number;
    nu: number;
    k: number;
    alpha: number;
    phi: number;
    mu_f: number;
    K_f?: number;
    K_s?: number;
    P0: number;
    cv: number;
    H: number;
    total_time: number;
    num_steps: number;
  };
}

export interface BatchRun {
  elementType: string;
  label: string;
  status: SimStatus;
  simId?: string;
  progress: number;
  results?: SolverResults;
}

export const ELEMENT_TYPES = [
  {
    id: "tet4",
    label: "Tet4 (P1)",
    description: "Linear tetrahedron -- 4 nodes, fast but less accurate",
  },
  {
    id: "tet10",
    label: "Tet10 (P2)",
    description: "Quadratic tetrahedron -- 10 nodes, good balance",
  },
  {
    id: "hex8",
    label: "Hex8 (Q1)",
    description: "Trilinear hexahedron -- 8 nodes, structured meshes",
  },
  {
    id: "hex27",
    label: "Hex27 (Q2)",
    description: "Triquadratic hexahedron -- 27 nodes, highest accuracy",
  },
] as const;
