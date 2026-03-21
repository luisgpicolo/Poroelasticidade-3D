'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, GizmoHelper, GizmoViewport, Grid } from '@react-three/drei';
import * as THREE from 'three';
import { apiClient } from '@/lib/api-client';
import {
  RotateCcw,
  Grid3X3,
  Box,
  Maximize,
  Camera,
  Activity,
  Droplets,
  Move3D,
  Gauge,
  Waves,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MeshData {
  vertices: number[];
  cells: number[];
  time_steps: number[];
  fields: { [fieldName: string]: number[][] };
}

interface Viewport3DProps {
  simulationId: string;
  activeField: string;
  currentStepIndex: number;
  onFieldChange: (field: string) => void;
  onMeshDataLoaded: (data: MeshData) => void;
}

// ---------------------------------------------------------------------------
// Viridis color map approximation (dark purple -> blue -> teal -> green -> yellow)
// ---------------------------------------------------------------------------

function viridis(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  if (t < 0.25) {
    const s = t / 0.25;
    return [
      0.267 * (1 - s) + 0.282 * s,
      0.004 * (1 - s) + 0.141 * s,
      0.329 * (1 - s) + 0.457 * s,
    ];
  }
  if (t < 0.5) {
    const s = (t - 0.25) / 0.25;
    return [
      0.282 * (1 - s) + 0.127 * s,
      0.141 * (1 - s) + 0.567 * s,
      0.457 * (1 - s) + 0.551 * s,
    ];
  }
  if (t < 0.75) {
    const s = (t - 0.5) / 0.25;
    return [
      0.127 * (1 - s) + 0.544 * s,
      0.567 * (1 - s) + 0.772 * s,
      0.551 * (1 - s) + 0.225 * s,
    ];
  }
  const s = (t - 0.75) / 0.25;
  return [
    0.544 * (1 - s) + 0.993 * s,
    0.772 * (1 - s) + 0.906 * s,
    0.225 * (1 - s) + 0.144 * s,
  ];
}

/** Build a CSS linear-gradient string for the viridis colormap (top = max, bottom = min) */
function viridisGradientCSS(): string {
  const stops: string[] = [];
  const n = 32;
  for (let i = 0; i <= n; i++) {
    const t = 1 - i / n; // top = 1, bottom = 0
    const [r, g, b] = viridis(t);
    stops.push(
      `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}) ${((i / n) * 100).toFixed(1)}%`
    );
  }
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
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
// SimulationMesh -- renders colored mesh inside the Canvas
// ---------------------------------------------------------------------------

function SimulationMesh({
  meshData,
  activeField,
  currentStepIndex,
  wireframe,
  showBoundingBox,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  wireframe: boolean;
  showBoundingBox: boolean;
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(meshData.vertices);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    // Build index from cell data (format: [nVerts, i0, i1, i2, nVerts, ...])
    const indices: number[] = [];
    let ptr = 0;
    while (ptr < meshData.cells.length) {
      const nVerts = meshData.cells[ptr];
      if (nVerts === 3) {
        indices.push(
          meshData.cells[ptr + 1],
          meshData.cells[ptr + 2],
          meshData.cells[ptr + 3]
        );
      } else if (nVerts === 4) {
        // Quad -> two triangles
        indices.push(
          meshData.cells[ptr + 1],
          meshData.cells[ptr + 2],
          meshData.cells[ptr + 3]
        );
        indices.push(
          meshData.cells[ptr + 1],
          meshData.cells[ptr + 3],
          meshData.cells[ptr + 4]
        );
      }
      ptr += nVerts + 1;
    }
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    return geo;
  }, [meshData.vertices, meshData.cells]);

  // Apply viridis vertex colors
  useEffect(() => {
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps || !geometry) return;

    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return;

    const { min, max } = fieldMinMax(fieldData);
    const range = max - min || 1;

    const colors = new Float32Array(fieldData.length * 3);
    for (let i = 0; i < fieldData.length; i++) {
      const t = (fieldData[i] - min) / range;
      const [r, g, b] = viridis(t);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.attributes.color.needsUpdate = true;
  }, [geometry, meshData.fields, activeField, currentStepIndex]);

  return (
    <group>
      <mesh ref={meshRef} geometry={geometry}>
        <meshStandardMaterial
          vertexColors
          side={THREE.DoubleSide}
          wireframe={wireframe}
        />
      </mesh>
      {showBoundingBox && geometry.boundingBox && (
        <box3Helper args={[geometry.boundingBox, new THREE.Color('#888888')]} />
      )}
    </group>
  );
}

// ---------------------------------------------------------------------------
// CameraController -- exposes reset & fit-to-view via ref
// ---------------------------------------------------------------------------

interface CameraControllerHandle {
  reset: () => void;
  fitToView: (bb: THREE.Box3) => void;
}

function CameraController({
  controllerRef,
}: {
  controllerRef: React.MutableRefObject<CameraControllerHandle | null>;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<any>(null);

  useEffect(() => {
    controllerRef.current = {
      reset: () => {
        camera.position.set(3, 2.5, 3);
        camera.up.set(0, 0, 1);
        camera.lookAt(0, 0, 0);
        controlsRef.current?.target.set(0, 0, 0);
        controlsRef.current?.update();
      },
      fitToView: (bb: THREE.Box3) => {
        const center = new THREE.Vector3();
        bb.getCenter(center);
        const size = new THREE.Vector3();
        bb.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z);
        const dist = maxDim * 2;
        camera.position.set(
          center.x + dist * 0.7,
          center.y + dist * 0.5,
          center.z + dist * 0.7
        );
        camera.up.set(0, 0, 1);
        camera.lookAt(center);
        controlsRef.current?.target.copy(center);
        controlsRef.current?.update();
      },
    };
  }, [camera, controllerRef]);

  return (
    <OrbitControls
      ref={controlsRef}
      enableDamping
      dampingFactor={0.1}
      makeDefault
    />
  );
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
      className="toolbar-btn"
      style={{
        width: 36,
        height: 36,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        border: `1px solid var(--border-${active ? 'default' : 'subtle'})`,
        background: active ? 'var(--bg-hover, rgba(255,255,255,0.12))' : 'var(--bg-elevated, rgba(30,30,30,0.85))',
        color: 'var(--text-secondary, #a1a1aa)',
        cursor: 'pointer',
        transition: 'background 150ms, border-color 150ms',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = 'var(--bg-hover, rgba(255,255,255,0.12))';
        e.currentTarget.style.borderColor = 'var(--border-default, #555)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = active
          ? 'var(--bg-hover, rgba(255,255,255,0.12))'
          : 'var(--bg-elevated, rgba(30,30,30,0.85))';
        e.currentTarget.style.borderColor = `var(--border-${active ? 'default' : 'subtle'})`;
      }}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Viewport3D (main export)
// ---------------------------------------------------------------------------

export function Viewport3D({
  simulationId,
  activeField,
  currentStepIndex,
  onFieldChange,
  onMeshDataLoaded,
}: Viewport3DProps) {
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [showBoundingBox, setShowBoundingBox] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraCtrl = useRef<CameraControllerHandle | null>(null);

  // Fetch mesh on mount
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

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simulationId]);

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

  const { fieldMin, fieldMax } = useMemo(() => {
    if (!meshData) return { fieldMin: 0, fieldMax: 0 };
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps) return { fieldMin: 0, fieldMax: 0 };
    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return { fieldMin: 0, fieldMax: 0 };
    const { min, max } = fieldMinMax(fieldData);
    return { fieldMin: min, fieldMax: max };
  }, [meshData, activeField, currentStepIndex]);

  // Toolbar handlers
  const handleResetCamera = useCallback(() => {
    cameraCtrl.current?.reset();
  }, []);

  const handleFitToView = useCallback(() => {
    if (!meshData) return;
    const positions = new Float32Array(meshData.vertices);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.computeBoundingBox();
    if (geo.boundingBox) {
      cameraCtrl.current?.fitToView(geo.boundingBox);
    }
    geo.dispose();
  }, [meshData]);

  const handleScreenshot = useCallback(() => {
    if (!canvasRef.current) return;
    const dataURL = canvasRef.current.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `viewport-${simulationId}-${Date.now()}.png`;
    link.href = dataURL;
    link.click();
  }, [simulationId]);

  const viridisGradient = useMemo(() => viridisGradientCSS(), []);

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ minHeight: 400 }}
    >
      {/* Three.js Canvas */}
      {meshData && (
        <Canvas
          ref={(el) => {
            // Canvas returns the root element; get the underlying <canvas>
            if (el) {
              const c = (el as any as HTMLElement)?.querySelector?.('canvas');
              canvasRef.current = c ?? (el as unknown as HTMLCanvasElement);
            }
          }}
          camera={{ position: [3, 2.5, 3], fov: 45, up: [0, 0, 1] }}
          gl={{ preserveDrawingBuffer: true }}
          style={{
            background: 'radial-gradient(ellipse at center, var(--bg-viewport, #1a1a2e) 0%, var(--bg-viewport, #0d0d1a) 100%)',
          }}
          onCreated={({ gl }) => {
            canvasRef.current = gl.domElement;
          }}
        >
          <ambientLight intensity={0.5} />
          <directionalLight position={[5, 5, 5]} intensity={1} />
          <directionalLight position={[-3, -3, 2]} intensity={0.3} />

          <SimulationMesh
            meshData={meshData}
            activeField={activeField}
            currentStepIndex={currentStepIndex}
            wireframe={wireframe}
            showBoundingBox={showBoundingBox}
          />

          <CameraController controllerRef={cameraCtrl} />

          {/* Gizmo -- bottom-left view orientation helper */}
          <GizmoHelper alignment="bottom-left" margin={[80, 80]}>
            <GizmoViewport
              axisColors={['#e74c3c', '#2ecc71', '#3498db']}
              labelColor="white"
            />
          </GizmoHelper>

          {/* Grid on XY plane (Z-up convention) */}
          <Grid
            args={[10, 10]}
            cellSize={0.5}
            cellThickness={0.5}
            cellColor="#444"
            sectionSize={2}
            sectionThickness={1}
            sectionColor="#666"
            fadeDistance={20}
            fadeStrength={1}
            infiniteGrid
            side={THREE.DoubleSide}
            rotation={[0, 0, 0]}
          />
        </Canvas>
      )}

      {/* Loading overlay */}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <div className="flex flex-col items-center gap-2">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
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
            <p className="text-sm font-medium text-red-400">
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
            onClick={() => setShowBoundingBox((b) => !b)}
            title="Toggle Bounding Box"
            active={showBoundingBox}
          >
            <Box size={18} />
          </ToolbarButton>
          <ToolbarButton onClick={handleFitToView} title="Fit to View">
            <Maximize size={18} />
          </ToolbarButton>
          <ToolbarButton onClick={handleScreenshot} title="Screenshot">
            <Camera size={18} />
          </ToolbarButton>
        </div>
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
          {/* Field name rotated vertically */}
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

          {/* Max label */}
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

          {/* Gradient bar */}
          <div
            style={{
              width: 24,
              flex: 1,
              borderRadius: 4,
              background: viridisGradient,
              border: '1px solid var(--border-subtle, #333)',
            }}
          />

          {/* Min label */}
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
        <span
          className="absolute right-4 top-3"
          style={{
            fontFamily: 'var(--font-mono, monospace)',
            fontSize: 11,
            color: 'var(--text-tertiary, #666)',
            opacity: 0.5,
            zIndex: 10,
          }}
        >
          {nodeCount.toLocaleString()} nodes | {elementCount.toLocaleString()} elements
        </span>
      )}
    </div>
  );
}

export default Viewport3D;
