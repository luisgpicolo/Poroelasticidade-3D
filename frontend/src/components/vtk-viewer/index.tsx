'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { apiClient } from '@/lib/api-client';
import {
  RotateCcw,
  Grid3X3,
  Maximize,
  Camera,
  Activity,
  Droplets,
  Move3D,
  Gauge,
  Waves,
  Compass,
  Palette,
  Layers,
  Slice,
  Box,
  Crosshair,
  Columns2,
} from 'lucide-react';
import { SlicePlane, type SlicePlaneConfig } from './slice-plane';
import { IsosurfaceRenderer, type IsosurfaceConfig } from './isosurface';
import { VolumeRender, type VolumeRenderConfig } from './volume-render';
import { TimelineControls } from './timeline-controls';
import { ProbeTool, type ProbePoint } from './probe-tool';
import { ComparisonView } from './comparison-view';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MeshData {
  vertices: number[];
  cells: number[];
  time_steps: number[];
  fields: { [fieldName: string]: number[][] };
}

export interface VtkViewerProps {
  simulationId: string;
  activeField: string;
  currentStepIndex: number;
  onFieldChange: (field: string) => void;
  onMeshDataLoaded: (data: MeshData) => void;
  /** Optional second simulation ID for comparison view */
  comparisonSimulationId?: string;
}

// ---------------------------------------------------------------------------
// Colormap definitions
// ---------------------------------------------------------------------------

export type ColormapName = 'Viridis' | 'Plasma' | 'Coolwarm' | 'Jet' | 'Turbo';

function viridis(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  if (t < 0.25) {
    const s = t / 0.25;
    return [0.267 * (1 - s) + 0.282 * s, 0.004 * (1 - s) + 0.141 * s, 0.329 * (1 - s) + 0.457 * s];
  }
  if (t < 0.5) {
    const s = (t - 0.25) / 0.25;
    return [0.282 * (1 - s) + 0.127 * s, 0.141 * (1 - s) + 0.567 * s, 0.457 * (1 - s) + 0.551 * s];
  }
  if (t < 0.75) {
    const s = (t - 0.5) / 0.25;
    return [0.127 * (1 - s) + 0.544 * s, 0.567 * (1 - s) + 0.772 * s, 0.551 * (1 - s) + 0.225 * s];
  }
  const s = (t - 0.75) / 0.25;
  return [0.544 * (1 - s) + 0.993 * s, 0.772 * (1 - s) + 0.906 * s, 0.225 * (1 - s) + 0.144 * s];
}

function plasma(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  if (t < 0.25) {
    const s = t / 0.25;
    return [0.050 * (1 - s) + 0.381 * s, 0.030 * (1 - s) + 0.002 * s, 0.530 * (1 - s) + 0.654 * s];
  }
  if (t < 0.5) {
    const s = (t - 0.25) / 0.25;
    return [0.381 * (1 - s) + 0.718 * s, 0.002 * (1 - s) + 0.060 * s, 0.654 * (1 - s) + 0.508 * s];
  }
  if (t < 0.75) {
    const s = (t - 0.5) / 0.25;
    return [0.718 * (1 - s) + 0.950 * s, 0.060 * (1 - s) + 0.370 * s, 0.508 * (1 - s) + 0.161 * s];
  }
  const s = (t - 0.75) / 0.25;
  return [0.950 * (1 - s) + 0.940 * s, 0.370 * (1 - s) + 0.975 * s, 0.161 * (1 - s) + 0.131 * s];
}

function coolwarm(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  if (t < 0.5) {
    const s = t / 0.5;
    return [0.230 * (1 - s) + 0.865 * s, 0.299 * (1 - s) + 0.865 * s, 0.754 * (1 - s) + 0.865 * s];
  }
  const s = (t - 0.5) / 0.5;
  return [0.865 * (1 - s) + 0.706 * s, 0.865 * (1 - s) + 0.016 * s, 0.865 * (1 - s) + 0.150 * s];
}

function jet(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  const r = t < 0.375 ? 0 : t < 0.625 ? (t - 0.375) / 0.25 : t < 0.875 ? 1 : 1 - (t - 0.875) / 0.125 * 0.5;
  const g = t < 0.125 ? 0 : t < 0.375 ? (t - 0.125) / 0.25 : t < 0.625 ? 1 : t < 0.875 ? 1 - (t - 0.625) / 0.25 : 0;
  const b = t < 0.125 ? 0.5 + t / 0.125 * 0.5 : t < 0.375 ? 1 : t < 0.625 ? 1 - (t - 0.375) / 0.25 : 0;
  return [Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b))];
}

function turbo(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  const r = 0.13572 + t * (4.61539 + t * (-42.6603 + t * (132.133 + t * (-152.548 + t * 56.3066))));
  const g = 0.09140 + t * (2.26344 + t * (-14.8522 + t * (42.3443 + t * (-49.4694 + t * 19.0694))));
  const b = 0.10667 + t * (12.6443 + t * (-60.6820 + t * (109.703 + t * (-82.4892 + t * 20.2731))));
  return [Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b))];
}

export function applyColormap(t: number, name: ColormapName): [number, number, number] {
  switch (name) {
    case 'Viridis': return viridis(t);
    case 'Plasma': return plasma(t);
    case 'Coolwarm': return coolwarm(t);
    case 'Jet': return jet(t);
    case 'Turbo': return turbo(t);
    default: return viridis(t);
  }
}

export function colormapGradientCSS(name: ColormapName): string {
  const stops: string[] = [];
  const n = 32;
  for (let i = 0; i <= n; i++) {
    const t = 1 - i / n;
    const [r, g, b] = applyColormap(t, name);
    stops.push(
      `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}) ${((i / n) * 100).toFixed(1)}%`
    );
  }
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

export function fieldAverage(data: number[]): number {
  if (data.length === 0) return 0;
  let sum = 0;
  for (const v of data) sum += v;
  return sum / data.length;
}

const FIELD_ICONS: Record<string, React.ReactNode> = {
  displacement: <Move3D size={12} />,
  pressure: <Gauge size={12} />,
  velocity: <Waves size={12} />,
  stress: <Activity size={12} />,
  pore_pressure: <Droplets size={12} />,
};

function getFieldIcon(field: string): React.ReactNode {
  for (const [key, icon] of Object.entries(FIELD_ICONS)) {
    if (field.toLowerCase().includes(key)) return icon;
  }
  return <Activity size={12} />;
}

// ---------------------------------------------------------------------------
// WebGL Canvas Renderer (pure WebGL2 with fallback to WebGL1)
// ---------------------------------------------------------------------------

interface CanvasRendererState {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  program: WebGLProgram;
  posBuffer: WebGLBuffer;
  colorBuffer: WebGLBuffer;
  indexBuffer: WebGLBuffer;
  normalBuffer: WebGLBuffer;
  indexCount: number;
  wireframeIndexBuffer: WebGLBuffer | null;
  wireframeIndexCount: number;
  rotX: number;
  rotY: number;
  panX: number;
  panY: number;
  zoom: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  scale: number;
}

function createShaderProgram(
  gl: WebGLRenderingContext,
  vsSource: string,
  fsSource: string
): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(vs, vsSource);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    console.error('Vertex shader compile error:', gl.getShaderInfoLog(vs));
    return null;
  }

  const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
  gl.shaderSource(fs, fsSource);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    console.error('Fragment shader compile error:', gl.getShaderInfoLog(fs));
    return null;
  }

  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error('Program link error:', gl.getProgramInfoLog(prog));
    return null;
  }

  return prog;
}

const VERTEX_SHADER = `
  attribute vec3 aPosition;
  attribute vec3 aColor;
  attribute vec3 aNormal;
  uniform mat4 uModelView;
  uniform mat4 uProjection;
  uniform mat3 uNormalMatrix;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vPosition;
  void main() {
    vec4 mvPos = uModelView * vec4(aPosition, 1.0);
    gl_Position = uProjection * mvPos;
    vColor = aColor;
    vNormal = normalize(uNormalMatrix * aNormal);
    vPosition = mvPos.xyz;
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vPosition;
  uniform vec3 uLightDir;
  uniform float uAmbient;
  uniform bool uWireframeMode;
  void main() {
    if (uWireframeMode) {
      gl_FragColor = vec4(0.5, 0.5, 0.5, 1.0);
      return;
    }
    // Flip normal for back-facing fragments (two-sided lighting, since culling is disabled)
    vec3 normal = normalize(vNormal);
    if (!gl_FrontFacing) normal = -normal;
    vec3 lightDir = normalize(uLightDir);
    float diff = max(dot(normal, lightDir), 0.0);
    float diff2 = max(dot(normal, -lightDir), 0.0) * 0.3;
    vec3 color = vColor * (uAmbient + diff * 0.7 + diff2 * 0.2);
    gl_FragColor = vec4(color, 1.0);
  }
`;

function mat4Perspective(fov: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4Identity(): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const r = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[i + k * 4] * b[k + j * 4];
      }
      r[i + j * 4] = sum;
    }
  }
  return r;
}

function mat4RotateX(m: Float32Array, angle: number): Float32Array {
  const c = Math.cos(angle), s = Math.sin(angle);
  const rot = new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
  return mat4Multiply(m, rot);
}

function mat4RotateY(m: Float32Array, angle: number): Float32Array {
  const c = Math.cos(angle), s = Math.sin(angle);
  const rot = new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
  return mat4Multiply(m, rot);
}

function mat4Translate(m: Float32Array, x: number, y: number, z: number): Float32Array {
  const t = mat4Identity();
  t[12] = x; t[13] = y; t[14] = z;
  return mat4Multiply(m, t);
}

function mat3NormalFromMat4(m: Float32Array): Float32Array {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[4], a11 = m[5], a12 = m[6];
  const a20 = m[8], a21 = m[9], a22 = m[10];
  const det = a00 * (a11 * a22 - a12 * a21) - a01 * (a10 * a22 - a12 * a20) + a02 * (a10 * a21 - a11 * a20);
  const id = 1 / det;
  return new Float32Array([
    (a11 * a22 - a12 * a21) * id, (a02 * a21 - a01 * a22) * id, (a01 * a12 - a02 * a11) * id,
    (a12 * a20 - a10 * a22) * id, (a00 * a22 - a02 * a20) * id, (a02 * a10 - a00 * a12) * id,
    (a10 * a21 - a11 * a20) * id, (a01 * a20 - a00 * a21) * id, (a00 * a11 - a01 * a10) * id,
  ]);
}

function buildMeshIndices(cells: number[]): { triangleIndices: number[]; wireframeIndices: number[] } {
  const triangleIndices: number[] = [];
  const wireframeIndices: number[] = [];
  let ptr = 0;
  while (ptr < cells.length) {
    const nVerts = cells[ptr];
    if (nVerts === 3) {
      const a = cells[ptr + 1], b = cells[ptr + 2], c = cells[ptr + 3];
      triangleIndices.push(a, b, c);
      wireframeIndices.push(a, b, b, c, c, a);
    } else if (nVerts === 4) {
      const a = cells[ptr + 1], b = cells[ptr + 2], c = cells[ptr + 3], d = cells[ptr + 4];
      triangleIndices.push(a, b, c, a, c, d);
      wireframeIndices.push(a, b, b, c, c, d, d, a);
    } else if (nVerts >= 4) {
      // Tetrahedron (nVerts=4 indices) or general polygon: fan triangulation
      const base = cells[ptr + 1];
      for (let i = 2; i < nVerts; i++) {
        triangleIndices.push(base, cells[ptr + i], cells[ptr + i + 1]);
      }
      for (let i = 1; i <= nVerts; i++) {
        wireframeIndices.push(cells[ptr + i], cells[ptr + (i % nVerts) + 1]);
      }
    }
    ptr += nVerts + 1;
  }
  return { triangleIndices, wireframeIndices };
}

function computeNormals(positions: Float32Array, indices: number[]): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
    const ax = positions[i1] - positions[i0], ay = positions[i1 + 1] - positions[i0 + 1], az = positions[i1 + 2] - positions[i0 + 2];
    const bx = positions[i2] - positions[i0], by = positions[i2 + 1] - positions[i0 + 1], bz = positions[i2 + 2] - positions[i0 + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
    normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
    normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.sqrt(normals[i] ** 2 + normals[i + 1] ** 2 + normals[i + 2] ** 2);
    if (len > 0) {
      normals[i] /= len; normals[i + 1] /= len; normals[i + 2] /= len;
    }
  }
  return normals;
}

// ---------------------------------------------------------------------------
// Orientation Axes (draws XYZ lines in screen corner)
// ---------------------------------------------------------------------------

function drawOrientationAxes(
  ctx: CanvasRenderingContext2D,
  rotX: number,
  rotY: number,
  cx: number,
  cy: number,
  size: number
) {
  const axes = [
    { label: 'X', color: '#e74c3c', dir: [1, 0, 0] },
    { label: 'Y', color: '#2ecc71', dir: [0, 1, 0] },
    { label: 'Z', color: '#3498db', dir: [0, 0, 1] },
  ];

  const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
  const cosY = Math.cos(rotY), sinY = Math.sin(rotY);

  for (const axis of axes) {
    let [x, y, z] = axis.dir;
    // Apply rotations
    const y1 = y * cosX - z * sinX;
    const z1 = y * sinX + z * cosX;
    const x2 = x * cosY + z1 * sinY;
    const z2 = -x * sinY + z1 * cosY;

    const sx = cx + x2 * size;
    const sy = cy - y1 * size;

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(sx, sy);
    ctx.strokeStyle = axis.color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Arrow tip
    ctx.beginPath();
    ctx.arc(sx, sy, 3, 0, Math.PI * 2);
    ctx.fillStyle = axis.color;
    ctx.fill();

    // Label
    ctx.font = 'bold 11px monospace';
    ctx.fillStyle = axis.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lx = cx + x2 * (size + 12);
    const ly = cy - y1 * (size + 12);
    ctx.fillText(axis.label, lx, ly);
  }
}

// ---------------------------------------------------------------------------
// ToolbarButton
// ---------------------------------------------------------------------------

function ToolbarButton({
  onClick,
  title,
  active,
  children,
}: {
  onClick: () => void;
  title: string;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      style={{
        width: 36,
        height: 36,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        border: `1px solid var(--border-${active ? 'default' : 'subtle'})`,
        background: active ? 'var(--bg-hover, rgba(255,255,255,0.12))' : 'var(--bg-elevated, rgba(30,30,30,0.85))',
        color: active ? 'var(--accent-primary, #3b82f6)' : 'var(--text-secondary, #a1a1aa)',
        cursor: 'pointer',
        transition: 'background 150ms, border-color 150ms',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'var(--bg-hover, rgba(255,255,255,0.12))';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = active
          ? 'var(--bg-hover, rgba(255,255,255,0.12))'
          : 'var(--bg-elevated, rgba(30,30,30,0.85))';
      }}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// VtkViewer (main export)
// ---------------------------------------------------------------------------

export function VtkViewer({
  simulationId,
  activeField,
  currentStepIndex,
  onFieldChange,
  onMeshDataLoaded,
  comparisonSimulationId,
}: VtkViewerProps) {
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [showOrientation, setShowOrientation] = useState(true);
  const [colormap, setColormap] = useState<ColormapName>('Viridis');
  const [showColormapDropdown, setShowColormapDropdown] = useState(false);

  // Advanced feature toggles
  const [showSlicePlane, setShowSlicePlane] = useState(false);
  const [showIsosurface, setShowIsosurface] = useState(false);
  const [showVolumeRender, setShowVolumeRender] = useState(false);
  const [showProbe, setShowProbe] = useState(false);
  const [showComparison, setShowComparison] = useState(false);

  // Slice plane configs
  const [slicePlanes, setSlicePlanes] = useState<SlicePlaneConfig[]>([]);
  // Isosurface configs
  const [isosurfaces, setIsosurfaces] = useState<IsosurfaceConfig[]>([]);
  // Volume render config
  const [volumeConfig, setVolumeConfig] = useState<VolumeRenderConfig>({
    enabled: false,
    preset: 'pressure',
    opacity: 0.5,
    quality: 'medium',
  });
  // Probe points
  const [probePoints, setProbePoints] = useState<ProbePoint[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<CanvasRendererState | null>(null);
  const animFrameRef = useRef<number>(0);
  const isDraggingRef = useRef(false);
  const lastMouseRef = useRef({ x: 0, y: 0 });
  const mouseBtnRef = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);

  // Reset local state immediately when simulation changes to avoid stale data
  useEffect(() => {
    setMeshData(null);
    setError(null);
    setIsLoading(true);
  }, [simulationId]);

  // Fetch mesh on mount or when simulationId changes
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    apiClient
      .getSimulationMesh(simulationId)
      .then((data) => {
        if (!cancelled) {
          const md = data as MeshData;
          setMeshData(md);
          onMeshDataLoaded(md);
          const fields = Object.keys(md.fields ?? {});
          if (fields.length > 0 && !fields.includes(activeField)) {
            onFieldChange(fields[0]);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load mesh');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulationId]);

  // Initialize WebGL renderer
  useEffect(() => {
    if (!meshData || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      setError('WebGL not supported in this browser');
      return;
    }

    const program = createShaderProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER);
    if (!program) {
      setError('Failed to create shader program');
      return;
    }

    const positions = new Float32Array(meshData.vertices);
    const { triangleIndices, wireframeIndices } = buildMeshIndices(meshData.cells);
    const normals = computeNormals(positions, triangleIndices);

    // Compute bounding box
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i] < minX) minX = positions[i];
      if (positions[i] > maxX) maxX = positions[i];
      if (positions[i + 1] < minY) minY = positions[i + 1];
      if (positions[i + 1] > maxY) maxY = positions[i + 1];
      if (positions[i + 2] < minZ) minZ = positions[i + 2];
      if (positions[i + 2] > maxZ) maxZ = positions[i + 2];
    }

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    const maxDim = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;

    // Position buffer
    const posBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

    // Normal buffer
    const normalBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, normals, gl.STATIC_DRAW);

    // Color buffer -- initialize with actual field data so the first frame is not black
    const colorBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    const initialColors = new Float32Array(positions.length); // length = numVerts * 3
    const initFieldSteps = meshData.fields[activeField];
    if (initFieldSteps) {
      const initStepIdx = Math.min(currentStepIndex, initFieldSteps.length - 1);
      const initFieldData = initFieldSteps[initStepIdx];
      if (initFieldData) {
        const { min: initMin, max: initMax } = fieldMinMax(initFieldData);
        const initRange = initMax - initMin || 1;
        for (let i = 0; i < initFieldData.length; i++) {
          const t = (initFieldData[i] - initMin) / initRange;
          const [r, g, b] = applyColormap(t, colormap);
          initialColors[i * 3] = r;
          initialColors[i * 3 + 1] = g;
          initialColors[i * 3 + 2] = b;
        }
      }
    }
    gl.bufferData(gl.ARRAY_BUFFER, initialColors, gl.DYNAMIC_DRAW);

    // Index buffer
    const indexBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(triangleIndices), gl.STATIC_DRAW);

    // Wireframe index buffer
    let wireframeIndexBuffer: WebGLBuffer | null = null;
    let wireframeIndexCount = 0;
    if (wireframeIndices.length > 0) {
      wireframeIndexBuffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wireframeIndexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(wireframeIndices), gl.STATIC_DRAW);
      wireframeIndexCount = wireframeIndices.length;
    }

    rendererRef.current = {
      gl,
      program,
      posBuffer,
      colorBuffer,
      indexBuffer,
      normalBuffer,
      indexCount: triangleIndices.length,
      wireframeIndexBuffer,
      wireframeIndexCount,
      rotX: -0.5,
      rotY: 0.6,
      panX: 0,
      panY: 0,
      zoom: maxDim * 2.5,
      centerX: cx,
      centerY: cy,
      centerZ: cz,
      scale: maxDim,
    };

    gl.enable(gl.DEPTH_TEST);
    // Do NOT enable back-face culling -- meshes may have inconsistent winding
    // (matches the Three.js viewer which uses DoubleSide)
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.05, 0.05, 0.07, 1.0);

    return () => {
      gl.deleteBuffer(posBuffer);
      gl.deleteBuffer(colorBuffer);
      gl.deleteBuffer(indexBuffer);
      gl.deleteBuffer(normalBuffer);
      if (wireframeIndexBuffer) gl.deleteBuffer(wireframeIndexBuffer);
      gl.deleteProgram(program);
      rendererRef.current = null;
    };
  }, [meshData]);

  // Update colors when field/step/colormap changes
  useEffect(() => {
    if (!meshData || !rendererRef.current) return;

    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return;

    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return;

    const { min, max } = fieldMinMax(fieldData);
    const range = max - min || 1;

    const colors = new Float32Array(fieldData.length * 3);
    for (let i = 0; i < fieldData.length; i++) {
      const t = (fieldData[i] - min) / range;
      const [r, g, b] = applyColormap(t, colormap);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    const { gl, colorBuffer } = rendererRef.current;
    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW);
  }, [meshData, activeField, currentStepIndex, colormap]);

  // Render loop
  useEffect(() => {
    if (!rendererRef.current || !canvasRef.current) return;

    const render = () => {
      const state = rendererRef.current;
      if (!state) return;

      const canvas = canvasRef.current!;
      const { gl, program } = state;

      // Resize canvas if needed
      const displayWidth = canvas.clientWidth;
      const displayHeight = canvas.clientHeight;
      if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
        canvas.width = displayWidth;
        canvas.height = displayHeight;
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      gl.useProgram(program);

      const aspect = canvas.width / canvas.height;
      const projection = mat4Perspective(Math.PI / 4, aspect, 0.01, 1000);

      let modelView = mat4Identity();
      modelView = mat4Translate(modelView, state.panX, state.panY, -state.zoom);
      modelView = mat4RotateX(modelView, state.rotX);
      modelView = mat4RotateY(modelView, state.rotY);
      modelView = mat4Translate(modelView, -state.centerX, -state.centerY, -state.centerZ);

      const normalMatrix = mat3NormalFromMat4(modelView);

      // Set uniforms
      const uProjection = gl.getUniformLocation(program, 'uProjection');
      const uModelView = gl.getUniformLocation(program, 'uModelView');
      const uNormalMatrix = gl.getUniformLocation(program, 'uNormalMatrix');
      const uLightDir = gl.getUniformLocation(program, 'uLightDir');
      const uAmbient = gl.getUniformLocation(program, 'uAmbient');
      const uWireframeMode = gl.getUniformLocation(program, 'uWireframeMode');

      gl.uniformMatrix4fv(uProjection, false, projection);
      gl.uniformMatrix4fv(uModelView, false, modelView);
      gl.uniformMatrix3fv(uNormalMatrix, false, normalMatrix);
      gl.uniform3f(uLightDir, 0.5, 0.7, 1.0);
      gl.uniform1f(uAmbient, 0.35);

      // Set attributes
      const aPosition = gl.getAttribLocation(program, 'aPosition');
      const aColor = gl.getAttribLocation(program, 'aColor');
      const aNormal = gl.getAttribLocation(program, 'aNormal');

      gl.bindBuffer(gl.ARRAY_BUFFER, state.posBuffer);
      gl.enableVertexAttribArray(aPosition);
      gl.vertexAttribPointer(aPosition, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, state.colorBuffer);
      gl.enableVertexAttribArray(aColor);
      gl.vertexAttribPointer(aColor, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, state.normalBuffer);
      gl.enableVertexAttribArray(aNormal);
      gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 0, 0);

      // Draw filled mesh
      gl.uniform1i(uWireframeMode, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, state.indexBuffer);
      gl.drawElements(gl.TRIANGLES, state.indexCount, gl.UNSIGNED_INT, 0);

      // Draw wireframe overlay
      if (wireframe && state.wireframeIndexBuffer) {
        gl.uniform1i(uWireframeMode, 1);
        gl.disable(gl.DEPTH_TEST);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, state.wireframeIndexBuffer);
        gl.drawElements(gl.LINES, state.wireframeIndexCount, gl.UNSIGNED_INT, 0);
        gl.enable(gl.DEPTH_TEST);
      }

      // Draw orientation widget on overlay canvas
      if (showOrientation && overlayCanvasRef.current) {
        const overlay = overlayCanvasRef.current;
        if (overlay.width !== displayWidth || overlay.height !== displayHeight) {
          overlay.width = displayWidth;
          overlay.height = displayHeight;
        }
        const ctx = overlay.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, overlay.width, overlay.height);
          drawOrientationAxes(ctx, state.rotX, state.rotY, 60, overlay.height - 60, 30);
        }
      }

      animFrameRef.current = requestAnimationFrame(render);
    };

    animFrameRef.current = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animFrameRef.current);
    };
  }, [meshData, wireframe, showOrientation]);

  // Mouse interaction
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleMouseDown = (e: MouseEvent) => {
      isDraggingRef.current = true;
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
      mouseBtnRef.current = e.button;
      e.preventDefault();
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingRef.current || !rendererRef.current) return;
      const dx = e.clientX - lastMouseRef.current.x;
      const dy = e.clientY - lastMouseRef.current.y;
      lastMouseRef.current = { x: e.clientX, y: e.clientY };

      if (mouseBtnRef.current === 0) {
        // Left button: rotate
        rendererRef.current.rotY += dx * 0.005;
        rendererRef.current.rotX += dy * 0.005;
      } else if (mouseBtnRef.current === 1 || mouseBtnRef.current === 2) {
        // Middle or right button: pan
        const factor = rendererRef.current.zoom * 0.002;
        rendererRef.current.panX += dx * factor;
        rendererRef.current.panY -= dy * factor;
      }
    };

    const handleMouseUp = () => {
      isDraggingRef.current = false;
    };

    const handleWheel = (e: WheelEvent) => {
      if (!rendererRef.current) return;
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1.1 : 0.9;
      rendererRef.current.zoom *= factor;
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('contextmenu', handleContextMenu);

    return () => {
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [meshData]);

  // Derived values
  const availableFields = meshData ? Object.keys(meshData.fields) : [];
  const nodeCount = meshData ? Math.floor(meshData.vertices.length / 3) : 0;

  const elementCount = useMemo(() => {
    if (!meshData) return 0;
    let count = 0;
    let ptr = 0;
    while (ptr < meshData.cells.length) {
      const nVerts = meshData.cells[ptr];
      count++;
      ptr += nVerts + 1;
    }
    return count;
  }, [meshData]);

  const { fieldMin, fieldMax, fieldAvg } = useMemo(() => {
    if (!meshData) return { fieldMin: 0, fieldMax: 0, fieldAvg: 0 };
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return { fieldMin: 0, fieldMax: 0, fieldAvg: 0 };
    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return { fieldMin: 0, fieldMax: 0, fieldAvg: 0 };
    const { min, max } = fieldMinMax(fieldData);
    return { fieldMin: min, fieldMax: max, fieldAvg: fieldAverage(fieldData) };
  }, [meshData, activeField, currentStepIndex]);

  // Toolbar handlers
  const handleResetCamera = useCallback(() => {
    if (!rendererRef.current) return;
    rendererRef.current.rotX = -0.5;
    rendererRef.current.rotY = 0.6;
    rendererRef.current.panX = 0;
    rendererRef.current.panY = 0;
    rendererRef.current.zoom = rendererRef.current.scale * 2.5;
  }, []);

  const handleFitToView = useCallback(() => {
    if (!rendererRef.current) return;
    rendererRef.current.panX = 0;
    rendererRef.current.panY = 0;
    rendererRef.current.zoom = rendererRef.current.scale * 2.0;
  }, []);

  const handleScreenshot = useCallback(() => {
    if (!canvasRef.current) return;
    // Force one more render to get current state
    const canvas = canvasRef.current;
    const dataURL = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `vtk-viewer-${simulationId}-${Date.now()}.png`;
    link.href = dataURL;
    link.click();
  }, [simulationId]);

  const gradientCSS = useMemo(() => colormapGradientCSS(colormap), [colormap]);

  // Comparison view
  if (showComparison && comparisonSimulationId) {
    return (
      <ComparisonView
        simulationIdA={simulationId}
        simulationIdB={comparisonSimulationId}
        activeField={activeField}
        currentStepIndex={currentStepIndex}
        colormap={colormap}
        onClose={() => setShowComparison(false)}
      />
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden"
      style={{ minHeight: 400 }}
    >
      {/* WebGL Canvas */}
      {meshData && (
        <>
          <canvas
            ref={canvasRef}
            style={{
              width: '100%',
              height: '100%',
              display: 'block',
              background: 'var(--bg-base, #0d0d12)',
            }}
          />
          <canvas
            ref={overlayCanvasRef}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
            }}
          />
        </>
      )}

      {/* Loading overlay */}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <div className="flex flex-col items-center gap-2">
            <div
              className="h-8 w-8 animate-spin rounded-full border-4 border-t-transparent"
              style={{ borderColor: 'var(--accent-primary)', borderTopColor: 'transparent' }}
            />
            <span className="text-sm" style={{ color: 'var(--text-secondary, #a1a1aa)' }}>
              Loading mesh...
            </span>
          </div>
        </div>
      )}

      {/* Error overlay */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70">
          <div className="text-center">
            <p className="text-sm font-medium" style={{ color: 'var(--status-error)' }}>
              Failed to load visualization
            </p>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary, #666)' }}>
              {error}
            </p>
          </div>
        </div>
      )}

      {/* Floating Toolbar -- top-left */}
      {meshData && (
        <div
          className="absolute left-3 top-3 flex flex-col gap-1.5"
          style={{ zIndex: 10 }}
        >
          <ToolbarButton onClick={handleResetCamera} title="Reset Camera">
            <RotateCcw size={18} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => setWireframe((w) => !w)}
            title="Toggle Wireframe"
            active={wireframe}
          >
            <Grid3X3 size={18} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => setShowOrientation((o) => !o)}
            title="Toggle Orientation Widget"
            active={showOrientation}
          >
            <Compass size={18} />
          </ToolbarButton>
          <ToolbarButton onClick={handleFitToView} title="Fit to View">
            <Maximize size={18} />
          </ToolbarButton>
          <ToolbarButton onClick={handleScreenshot} title="Screenshot (PNG)">
            <Camera size={18} />
          </ToolbarButton>

          {/* Divider */}
          <div style={{ height: 1, background: 'var(--border-subtle, #333)', margin: '2px 0' }} />

          {/* Colormap selector */}
          <div style={{ position: 'relative' }}>
            <ToolbarButton
              onClick={() => setShowColormapDropdown((d) => !d)}
              title="Colormap"
              active={showColormapDropdown}
            >
              <Palette size={18} />
            </ToolbarButton>
            {showColormapDropdown && (
              <div
                style={{
                  position: 'absolute',
                  left: 42,
                  top: 0,
                  background: 'var(--bg-elevated, rgba(30,30,30,0.95))',
                  border: '1px solid var(--border-subtle, #333)',
                  borderRadius: 8,
                  padding: 4,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  zIndex: 20,
                  minWidth: 120,
                }}
              >
                {(['Viridis', 'Plasma', 'Coolwarm', 'Jet', 'Turbo'] as ColormapName[]).map((cm) => (
                  <button
                    key={cm}
                    onClick={() => { setColormap(cm); setShowColormapDropdown(false); }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 10px',
                      borderRadius: 6,
                      border: 'none',
                      cursor: 'pointer',
                      background: colormap === cm ? 'var(--accent-subtle, rgba(59,130,246,0.15))' : 'transparent',
                      color: colormap === cm ? 'var(--accent-primary, #3b82f6)' : 'var(--text-secondary, #a1a1aa)',
                      fontSize: 12,
                      fontWeight: colormap === cm ? 600 : 400,
                    }}
                  >
                    <div style={{
                      width: 40,
                      height: 12,
                      borderRadius: 3,
                      background: colormapGradientCSS(cm).replace('to bottom', 'to right'),
                    }} />
                    {cm}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Advanced features */}
          <ToolbarButton
            onClick={() => setShowSlicePlane((s) => !s)}
            title="Slice Planes"
            active={showSlicePlane}
          >
            <Slice size={18} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => setShowIsosurface((s) => !s)}
            title="Isosurfaces"
            active={showIsosurface}
          >
            <Layers size={18} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => setShowVolumeRender((v) => !v)}
            title="Volume Rendering"
            active={showVolumeRender}
          >
            <Box size={18} />
          </ToolbarButton>
          <ToolbarButton
            onClick={() => setShowProbe((p) => !p)}
            title="Probe Tool"
            active={showProbe}
          >
            <Crosshair size={18} />
          </ToolbarButton>
          {comparisonSimulationId && (
            <ToolbarButton
              onClick={() => setShowComparison((c) => !c)}
              title="Comparison View"
              active={showComparison}
            >
              <Columns2 size={18} />
            </ToolbarButton>
          )}
        </div>
      )}

      {/* Slice Plane Panel */}
      {showSlicePlane && meshData && (
        <SlicePlane
          meshData={meshData}
          activeField={activeField}
          currentStepIndex={currentStepIndex}
          colormap={colormap}
          planes={slicePlanes}
          onPlanesChange={setSlicePlanes}
        />
      )}

      {/* Isosurface Panel */}
      {showIsosurface && meshData && (
        <IsosurfaceRenderer
          meshData={meshData}
          activeField={activeField}
          currentStepIndex={currentStepIndex}
          colormap={colormap}
          isosurfaces={isosurfaces}
          onIsosurfacesChange={setIsosurfaces}
        />
      )}

      {/* Volume Render Panel */}
      {showVolumeRender && meshData && (
        <VolumeRender
          meshData={meshData}
          activeField={activeField}
          currentStepIndex={currentStepIndex}
          config={volumeConfig}
          onConfigChange={setVolumeConfig}
        />
      )}

      {/* Probe Tool Panel */}
      {showProbe && meshData && (
        <ProbeTool
          meshData={meshData}
          activeField={activeField}
          currentStepIndex={currentStepIndex}
          probePoints={probePoints}
          onProbePointsChange={setProbePoints}
        />
      )}

      {/* Color Bar -- right side */}
      {meshData && (
        <div
          className="absolute right-4 flex flex-col items-center"
          style={{
            top: '20%',
            height: '60%',
            zIndex: 10,
          }}
        >
          <span
            style={{
              writingMode: 'vertical-rl',
              textOrientation: 'mixed',
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 11,
              color: 'var(--text-secondary, #a1a1aa)',
              marginBottom: 8,
              letterSpacing: '0.05em',
            }}
          >
            {activeField.replace(/_/g, ' ')}
          </span>

          <span
            style={{
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 11,
              color: 'var(--text-secondary, #a1a1aa)',
              marginBottom: 4,
            }}
          >
            {fieldMax.toExponential(2)}
          </span>

          <div
            style={{
              width: 24,
              flex: 1,
              borderRadius: 4,
              background: gradientCSS,
              border: '1px solid var(--border-subtle, #333)',
            }}
          />

          <span
            style={{
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 11,
              color: 'var(--text-secondary, #a1a1aa)',
              marginTop: 4,
            }}
          >
            {fieldMin.toExponential(2)}
          </span>
        </div>
      )}

      {/* Field Selector -- bottom center */}
      {availableFields.length > 0 && (
        <div
          className="absolute bottom-4 left-1/2 flex -translate-x-1/2 gap-1 rounded-lg p-1"
          style={{
            background: 'var(--bg-elevated, rgba(30,30,30,0.85))',
            border: '1px solid var(--border-subtle, #333)',
            zIndex: 10,
          }}
        >
          {availableFields.map((field) => {
            const isActive = activeField === field;
            return (
              <button
                key={field}
                onClick={() => onFieldChange(field)}
                className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  background: isActive
                    ? 'var(--accent-subtle, rgba(59,130,246,0.15))'
                    : 'transparent',
                  border: isActive
                    ? '1px solid var(--accent-primary, #3b82f6)'
                    : '1px solid transparent',
                  color: isActive
                    ? 'var(--accent-primary, #3b82f6)'
                    : 'var(--text-secondary, #a1a1aa)',
                  cursor: 'pointer',
                }}
              >
                {getFieldIcon(field)}
                {field.replace(/_/g, ' ')}
              </button>
            );
          })}
        </div>
      )}

      {/* Info Overlay -- top-right */}
      {meshData && (
        <div
          className="absolute right-4 top-3"
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 11,
            color: 'var(--text-tertiary, #666)',
            opacity: 0.7,
            zIndex: 10,
            textAlign: 'right',
            lineHeight: 1.6,
          }}
        >
          <div>{nodeCount.toLocaleString()} nodes | {elementCount.toLocaleString()} elements</div>
          <div>min: {fieldMin.toExponential(3)} | max: {fieldMax.toExponential(3)}</div>
          <div>avg: {fieldAvg.toExponential(3)}</div>
        </div>
      )}
    </div>
  );
}

export default VtkViewer;
