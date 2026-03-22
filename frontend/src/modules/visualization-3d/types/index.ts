/**
 * Visualization 3D types.
 */

/** Mesh data returned from the API */
export interface MeshData {
  vertices: number[];
  cells: number[];
  time_steps: number[];
  fields: { [fieldName: string]: number[][] };
}

/** Probe line data */
export interface ProbeLineData {
  id: string;
  label: string;
  positions: number[];
  timesteps: {
    time: number;
    step: number;
    displacement_z: number[];
    pressure: number[];
    von_mises: number[];
  }[];
}

/** Camera state for persistence */
export interface CameraState {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  fov: number;
}

/** Visualization render mode */
export type RenderMode = 'solid' | 'wireframe' | 'solid+wireframe';

/** Available scalar fields */
export type ScalarField = 'displacement' | 'pressure' | 'von_mises' | string;
