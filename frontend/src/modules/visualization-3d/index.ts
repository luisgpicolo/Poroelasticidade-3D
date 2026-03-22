/**
 * Visualization 3D Module — public API.
 *
 * Provides all 3D rendering components and visualization state management.
 */

// Components
export { VtkViewer } from './components/VtkViewer';
export { ThreeViewer } from './components/ThreeViewer';
export { SlicePlane } from './components/SlicePlane';
export { Probe } from './components/Probe';

// Store
export { useVisualizationStore } from './store';
export type { VisualizationState } from './store';

// Types
export type {
  MeshData,
  ProbeLineData,
  CameraState,
  RenderMode,
  ScalarField,
} from './types';
