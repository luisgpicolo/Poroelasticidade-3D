"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import { OrbitControls, Html } from "@react-three/drei";
import * as THREE from "three";
import { interpolateTurbo } from "d3-scale-chromatic";
import { apiClient } from "@/lib/api-client";

interface VtkViewerProps {
  simulationId: string;
  activeField?: string;
  currentStepIndex?: number;
  onFieldChange?: (field: string) => void;
  onMeshDataLoaded?: (data: MeshData) => void;
}

interface MeshData {
  vertices: number[];
  cells: number[];
  /** Flat vertex-index pairs [a0,b0, a1,b1, ...] for the element-edge wireframe. */
  edges?: number[];
  time_steps: number[];
  fields: {
    [fieldName: string]: number[][];
  };
}

/** Axis-aligned bounding box of the mesh (world units). */
interface Bounds {
  center: [number, number, number];
  size: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  radius: number;
}

/** Minimal shape of the OrbitControls instance we touch. */
type ControlsLike = { target: THREE.Vector3; update: () => void } | null;

/** Axes available for the cross-section (clipping) plane. */
const CLIP_AXES = ["x", "y", "z"] as const;
type ClipAxis = (typeof CLIP_AXES)[number];

/* ── Scientific colormap: Google Turbo (via d3-scale-chromatic) ─────────────
 * Perceptually ordered — unlike the legacy rainbow/jet, equal data steps read
 * as equal colour steps, so field gradients are neither exaggerated nor
 * hidden. A 256-entry LUT keeps per-vertex per-frame cost to a lookup. */
const TURBO_LUT: [number, number, number][] = Array.from(
  { length: 256 },
  (_, i) => {
    const rgb = interpolateTurbo(i / 255)
      .match(/\d+(\.\d+)?/g)!
      .map(Number);
    return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
  },
);

/** Map a 0-1 scalar to a Turbo RGB triple (0-1 floats). */
function scalarToColor(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  return TURBO_LUT[Math.round(clamped * 255)];
}

/** Legend gradient (top = max) generated from the SAME colormap, so the
 *  legend bar always matches the mesh colours exactly. */
const TURBO_LEGEND_GRADIENT = `linear-gradient(to bottom, ${Array.from(
  { length: 9 },
  (_, i) => `${interpolateTurbo(1 - i / 8)} ${((i / 8) * 100).toFixed(1)}%`,
).join(", ")})`;

/** Compute min/max of a numeric array */
function fieldMinMax(data: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/** The 3D mesh rendered inside the Canvas */
function SimulationMesh({
  meshData,
  activeField,
  currentStepIndex,
  showWireframe,
  showXray,
  clippingPlanes,
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
  showWireframe: boolean;
  showXray: boolean;
  clippingPlanes: THREE.Plane[] | null;
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();

    const vertices = meshData.vertices ?? [];
    const cells = meshData.cells ?? [];

    const positions = new Float32Array(vertices);
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    // Build index from cell data (format: [3, i0, i1, i2, 3, i0, i1, i2, ...])
    const indices: number[] = [];
    let ptr = 0;
    while (ptr < cells.length) {
      const nVerts = cells[ptr];
      if (typeof nVerts !== "number" || nVerts <= 0) break;
      if (nVerts === 3) {
        indices.push(
          cells[ptr + 1],
          cells[ptr + 2],
          cells[ptr + 3],
        );
      }
      ptr += nVerts + 1;
    }
    if (indices.length > 0) {
      geo.setIndex(indices);
    }
    geo.computeVertexNormals();

    return geo;
  }, [meshData.vertices, meshData.cells]);

  // Element-edge overlay so users can see the FE mesh. Prefer the explicit
  // edges emitted by the generator (they reflect the element type — hex shows
  // quad edges, tet shows triangular faces). Otherwise derive clean quad edges
  // from the surface triangles by dropping each triangle's longest edge (the
  // quad's triangulation diagonal — the hypotenuse is always the longest).
  const wireframe = useMemo(() => {
    const verts = meshData.vertices ?? [];
    const positions: number[] = [];
    const pushEdge = (a: number, b: number) => {
      positions.push(verts[a * 3], verts[a * 3 + 1], verts[a * 3 + 2]);
      positions.push(verts[b * 3], verts[b * 3 + 1], verts[b * 3 + 2]);
    };

    const explicit = meshData.edges;
    if (explicit && explicit.length >= 2) {
      for (let e = 0; e + 1 < explicit.length; e += 2) {
        pushEdge(explicit[e], explicit[e + 1]);
      }
    } else {
      const cells = meshData.cells ?? [];
      const dist2 = (i: number, j: number) => {
        const dx = verts[i * 3] - verts[j * 3];
        const dy = verts[i * 3 + 1] - verts[j * 3 + 1];
        const dz = verts[i * 3 + 2] - verts[j * 3 + 2];
        return dx * dx + dy * dy + dz * dz;
      };
      const edgeSet = new Set<string>();
      const addEdge = (i: number, j: number) =>
        edgeSet.add(i < j ? `${i}_${j}` : `${j}_${i}`);

      let ptr = 0;
      while (ptr < cells.length) {
        const n = cells[ptr];
        if (typeof n !== "number" || n <= 0) break;
        if (n === 3) {
          const a = cells[ptr + 1], b = cells[ptr + 2], c = cells[ptr + 3];
          const eAB = dist2(a, b), eBC = dist2(b, c), eCA = dist2(c, a);
          const longest = Math.max(eAB, eBC, eCA);
          if (eAB < longest) addEdge(a, b);
          if (eBC < longest) addEdge(b, c);
          if (eCA < longest) addEdge(c, a);
        } else if (n === 4) {
          const a = cells[ptr + 1], b = cells[ptr + 2], c = cells[ptr + 3], d = cells[ptr + 4];
          addEdge(a, b); addEdge(b, c); addEdge(c, d); addEdge(d, a);
        }
        ptr += n + 1;
      }
      for (const key of edgeSet) {
        const us = key.indexOf("_");
        pushEdge(Number(key.slice(0, us)), Number(key.slice(us + 1)));
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(positions), 3),
    );
    return g;
  }, [meshData.vertices, meshData.cells, meshData.edges]);

  // Dispose geometries on unmount or when they change
  useEffect(() => {
    return () => {
      geometry.dispose();
      wireframe.dispose();
    };
  }, [geometry, wireframe]);

  // Compute GLOBAL min/max across ALL timesteps for the active field (fixed color scale)
  const globalRange = useMemo(() => {
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps || fieldSteps.length === 0) return { min: 0, max: 1 };
    let gMin = Infinity;
    let gMax = -Infinity;
    for (const stepData of fieldSteps) {
      for (const v of stepData) {
        if (v < gMin) gMin = v;
        if (v > gMax) gMax = v;
      }
    }
    return { min: gMin, max: gMax };
  }, [meshData.fields, activeField]);

  // Apply scalar field colors using the GLOBAL range (scale stays fixed, colors change)
  useEffect(() => {
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps || !geometry) return;

    const stepIdx = Math.min(currentStepIndex, fieldSteps.length - 1);
    const fieldData = fieldSteps[stepIdx];
    if (!fieldData) return;

    const range = globalRange.max - globalRange.min || 1;

    const colors = new Float32Array(fieldData.length * 3);
    for (let i = 0; i < fieldData.length; i++) {
      const t = (fieldData[i] - globalRange.min) / range;
      const [r, g, b] = scalarToColor(t);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.attributes.color.needsUpdate = true;
  }, [geometry, meshData.fields, activeField, currentStepIndex, globalRange]);

  return (
    <group>
      {/* X-ray mode (the "Raio-X" toggle) fades the surface to translucent so
          the internal element edges (hex boxes / tetrahedra) become visible.
          Off by default → solid surface. `key` forces a fresh material so the
          transparency change takes effect cleanly when toggling. */}
      <mesh ref={meshRef} geometry={geometry}>
        <meshStandardMaterial
          key={`${showXray ? "xray" : "solid"}-${clippingPlanes ? "clip" : "noclip"}`}
          vertexColors
          side={THREE.DoubleSide}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
          transparent={showXray}
          opacity={showXray ? 0.25 : 1}
          depthWrite={!showXray}
          clippingPlanes={clippingPlanes}
        />
      </mesh>
      {showWireframe && (
        <lineSegments geometry={wireframe}>
          <lineBasicMaterial
            key={clippingPlanes ? "clip" : "noclip"}
            color="#ced4ea"
            transparent
            opacity={0.55}
            clippingPlanes={clippingPlanes}
          />
        </lineSegments>
      )}
    </group>
  );
}

/** Axis label rendered as an HTML overlay in the 3D scene */
function AxisLabel({
  position,
  label,
  color,
}: {
  position: [number, number, number];
  label: string;
  color: string;
}) {
  return (
    <Html position={position} center distanceFactor={6} zIndexRange={[0, 0]}>
      <span
        style={{
          fontFamily: "var(--font-mono, monospace)",
          fontSize: 13,
          fontWeight: 700,
          color,
          textShadow: "0 0 4px rgba(0,0,0,0.8)",
          pointerEvents: "none",
          userSelect: "none",
        }}
      >
        {label}
      </span>
    </Html>
  );
}

/** BC label rendered as HTML overlay attached to a face */
function BCLabel({
  position,
  lines,
  borderColor,
}: {
  position: [number, number, number];
  lines: string[];
  borderColor: string;
}) {
  return (
    <Html position={position} center zIndexRange={[0, 0]} style={{ transform: 'none' }}>
      <div
        style={{
          background: "rgba(10,10,14,0.95)",
          backdropFilter: "blur(12px)",
          border: `2px solid ${borderColor}`,
          borderLeft: `4px solid ${borderColor}`,
          borderRadius: 10,
          padding: "12px 16px",
          pointerEvents: "none",
          userSelect: "none",
          whiteSpace: "nowrap",
          boxShadow: `0 8px 32px rgba(0,0,0,0.6), 0 0 20px ${borderColor}30`,
          minWidth: 140,
        }}
      >
        {lines.map((line, i) => (
          <div
            key={i}
            style={{
              fontFamily: "var(--font-mono, monospace)",
              fontSize: i === 0 ? 14 : 11,
              fontWeight: i === 0 ? 700 : 500,
              color: i === 0 ? borderColor : "#e8e8ec",
              lineHeight: 1.7,
              letterSpacing: "0.02em",
            }}
          >
            {line}
          </div>
        ))}
      </div>
    </Html>
  );
}

/** Simple arrow made from a line + small cone, pointing downward */
function CompressionArrow({
  position,
  length,
}: {
  position: [number, number, number];
  length: number;
}) {
  const [x, y, z] = position;
  const shaftEnd = z + length * 0.7;
  const tipEnd = z;

  return (
    <group>
      {/* Shaft */}
      <line>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            args={[new Float32Array([x, y, z + length, x, y, shaftEnd]), 3]}
            count={2}
            itemSize={3}
          />
        </bufferGeometry>
        <lineBasicMaterial color="#f5a623" linewidth={3} />
      </line>
      {/* Arrowhead cone */}
      <mesh position={[x, y, tipEnd + length * 0.35]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[length * 0.12, length * 0.35, 8]} />
        <meshBasicMaterial color="#f5a623" />
      </mesh>
    </group>
  );
}

/** Visual overlay showing boundary conditions on the mesh faces */
function BoundaryConditionOverlay({ meshData }: { meshData: MeshData }) {
  const { xMin, xMax, yMin, yMax, zMin, zMax } = useMemo(() => {
    let xMin = Infinity,
      xMax = -Infinity;
    let yMin = Infinity,
      yMax = -Infinity;
    let zMin = Infinity,
      zMax = -Infinity;
    const verts = meshData.vertices ?? [];
    if (verts.length === 0) return { xMin: 0, xMax: 1, yMin: 0, yMax: 1, zMin: 0, zMax: 1 };
    for (let i = 0; i < verts.length; i += 3) {
      const x = verts[i],
        y = verts[i + 1],
        z = verts[i + 2];
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
    return { xMin, xMax, yMin, yMax, zMin, zMax };
  }, [meshData.vertices]);

  const sizeX = xMax - xMin;
  const sizeY = yMax - yMin;
  const centerX = (xMin + xMax) / 2;
  const centerY = (yMin + yMax) / 2;
  const arrowLen = (zMax - zMin) * 0.25;

  // Positions for compression arrows (3x3 grid on bottom face)
  const arrowPositions = useMemo(() => {
    const positions: [number, number, number][] = [];
    for (let ix = 0; ix < 3; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        const ax = xMin + sizeX * (0.25 + ix * 0.25);
        const ay = yMin + sizeY * (0.25 + iy * 0.25);
        positions.push([ax, ay, zMin]);
      }
    }
    return positions;
  }, [xMin, yMin, sizeX, sizeY, zMin]);

  // Bottom-face plane geometry (at z=zMin)
  const bottomPlaneGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(sizeX * 1.05, sizeY * 1.05);
    return g;
  }, [sizeX, sizeY]);

  // Top-face plane geometry (at z=zMax)
  const topPlaneGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(sizeX * 1.05, sizeY * 1.05);
    return g;
  }, [sizeX, sizeY]);

  // Edge geometries for visible outlines
  const bottomEdgesGeo = useMemo(
    () => new THREE.EdgesGeometry(bottomPlaneGeo),
    [bottomPlaneGeo],
  );
  const topEdgesGeo = useMemo(
    () => new THREE.EdgesGeometry(topPlaneGeo),
    [topPlaneGeo],
  );

  const axisLen = Math.max(sizeX, sizeY, zMax - zMin) * 0.6 + 0.3;

  return (
    <group>
      {/* ---- Bottom face: z=0 drained surface ---- */}
      <mesh
        position={[centerX, centerY, zMin]}
        /* PlaneGeometry faces +Z by default, which is correct for z=zMin */
      >
        <primitive object={bottomPlaneGeo} attach="geometry" />
        <meshBasicMaterial
          color="#2dd4bf"
          transparent
          opacity={0.15}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments position={[centerX, centerY, zMin]}>
        <primitive object={bottomEdgesGeo} attach="geometry" />
        <lineBasicMaterial color="#2dd4bf" opacity={0.5} transparent />
      </lineSegments>

      {/* Compression arrows on bottom face */}
      {arrowPositions.map((pos, i) => (
        <CompressionArrow key={i} position={pos} length={arrowLen} />
      ))}

      {/* Bottom face label */}
      <BCLabel
        position={[centerX, yMax + sizeY * 0.15, zMin]}
        lines={["\u03C3_zz = \u2013P\u2080 (compression)", "p = 0 (drained)"]}
        borderColor="#2dd4bf"
      />

      {/* ---- Top face: z=H fixed surface ---- */}
      <mesh position={[centerX, centerY, zMax]}>
        <primitive object={topPlaneGeo} attach="geometry" />
        <meshBasicMaterial
          color="#e5484d"
          transparent
          opacity={0.15}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments position={[centerX, centerY, zMax]}>
        <primitive object={topEdgesGeo} attach="geometry" />
        <lineBasicMaterial color="#e5484d" opacity={0.5} transparent />
      </lineSegments>

      {/* Top face label */}
      <BCLabel
        position={[centerX, yMax + sizeY * 0.15, zMax]}
        lines={["Fixed (u = 0)"]}
        borderColor="#e5484d"
      />

      {/* ---- Axis labels ---- */}
      <AxisLabel position={[axisLen + 0.15, 0, 0]} label="X" color="#e5484d" />
      <AxisLabel position={[0, axisLen + 0.15, 0]} label="Y" color="#4ade80" />
      <AxisLabel position={[0, 0, axisLen + 0.15]} label="Z" color="#60a5fa" />
    </group>
  );
}

/**
 * Frames the camera on the mesh bounding box and keeps the near/far clipping
 * planes adapted to the camera distance every frame. This fixes large
 * geometries getting clipped ("disappearing") when zooming in or out: the
 * frustum always brackets the geometry instead of using fixed 0.1/1000 planes.
 */
function CameraRig({ bounds, fitKey }: { bounds: Bounds | null; fitKey: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as ControlsLike;

  // Frame the geometry whenever the mesh changes or the user clicks "Enquadrar".
  useEffect(() => {
    if (!bounds) return;
    const { center, radius } = bounds;
    const r = Math.max(radius, 1e-3);

    const fov = (camera.fov * Math.PI) / 180;
    const dist = (r / Math.sin(fov / 2)) * 1.2;

    // Isometric-ish viewing direction (world is z-up).
    const dir = new THREE.Vector3(1, -1, 0.75).normalize();
    camera.position.set(
      center[0] + dir.x * dist,
      center[1] + dir.y * dist,
      center[2] + dir.z * dist,
    );
    camera.near = Math.max(r * 0.01, dist - r * 2);
    camera.far = dist + r * 4;
    camera.updateProjectionMatrix();

    if (controls) {
      controls.target.set(center[0], center[1], center[2]);
      controls.update();
    } else {
      camera.lookAt(center[0], center[1], center[2]);
    }
  }, [bounds, fitKey, camera, controls]);

  // Keep near/far bracketing the geometry on every zoom so nothing is clipped.
  useFrame(() => {
    if (!bounds) return;
    const r = Math.max(bounds.radius, 1e-3);
    const tx = controls?.target.x ?? bounds.center[0];
    const ty = controls?.target.y ?? bounds.center[1];
    const tz = controls?.target.z ?? bounds.center[2];
    const d = Math.hypot(
      camera.position.x - tx,
      camera.position.y - ty,
      camera.position.z - tz,
    );
    const near = Math.max(r * 0.001, d - r * 2.5);
    const far = d + r * 2.5;
    if (
      Math.abs(camera.near - near) > near * 0.05 ||
      Math.abs(camera.far - far) > far * 0.05
    ) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  });

  return null;
}

export function VtkViewer({
  simulationId,
  activeField: externalField,
  currentStepIndex: externalStep,
  onFieldChange,
  onMeshDataLoaded,
}: VtkViewerProps) {
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [internalField, setInternalField] = useState("displacement");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [internalStep, setInternalStep] = useState(0);
  const [showWireframe, setShowWireframe] = useState(true);
  const [showXray, setShowXray] = useState(false);
  // Cross-section plane — off by default; position is the kept fraction (0-1)
  // of the mesh extent along the chosen axis.
  const [clipEnabled, setClipEnabled] = useState(false);
  const [clipAxis, setClipAxis] = useState<ClipAxis>("x");
  const [clipPos, setClipPos] = useState(0.5);
  const [fitKey, setFitKey] = useState(0);
  // Vertical (Z) exaggeration — visualization only, physics untouched. Real
  // reservoirs are km-wide but only tens-to-hundreds of m thick (150:1 for
  // Groningen), so at true scale they render as a paper-thin sheet. Industry
  // tools (Petrel, CMG) solve this with vertical exaggeration; we do the same.
  const Z_SCALE_STEPS = [1, 5, 10, 20] as const;
  const [zScale, setZScale] = useState<number>(1);

  // Use external props if provided, otherwise use internal state
  const activeField = externalField ?? internalField;
  const currentStepIndex = externalStep ?? internalStep;
  const setActiveField = onFieldChange ?? setInternalField;

  // Reset local state immediately when simulation changes to avoid stale data
  useEffect(() => {
    setMeshData(null);
    setError(null);
    setIsLoading(true);
  }, [simulationId]);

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
          const fields = Object.keys(md.fields ?? {});
          if (fields.length > 0 && !externalField) setInternalField(fields[0]);
          if (externalStep === undefined) setInternalStep(0);
          onMeshDataLoaded?.(md);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load mesh");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [simulationId]);

  const availableFields = meshData ? Object.keys(meshData.fields) : [];
  const vertexCount = meshData ? Math.floor(meshData.vertices.length / 3) : 0;

  // Bounding box of the mesh — frames the camera and sizes the grid/axes so
  // large geometries stay fully in view (no clipping) and centred.
  const bounds = useMemo<Bounds | null>(() => {
    const verts = meshData?.vertices;
    if (!verts || verts.length === 0) return null;
    let xMin = Infinity, yMin = Infinity, zMin = Infinity;
    let xMax = -Infinity, yMax = -Infinity, zMax = -Infinity;
    for (let i = 0; i < verts.length; i += 3) {
      const x = verts[i], y = verts[i + 1], z = verts[i + 2];
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
    const size: [number, number, number] = [xMax - xMin, yMax - yMin, zMax - zMin];
    const center: [number, number, number] = [
      (xMin + xMax) / 2,
      (yMin + yMax) / 2,
      (zMin + zMax) / 2,
    ];
    const radius = Math.max(Math.hypot(size[0], size[1], size[2]) / 2, 1e-3);
    return { center, size, min: [xMin, yMin, zMin], max: [xMax, yMax, zMax], radius };
  }, [meshData]);

  // Auto-pick a sensible initial Z exaggeration for very flat geometries
  // (real reservoir slabs). The user can still cycle it manually.
  useEffect(() => {
    if (!bounds) return;
    const flatness =
      Math.max(bounds.size[0], bounds.size[1]) / Math.max(bounds.size[2], 1e-9);
    setZScale(flatness >= 50 ? 20 : flatness >= 20 ? 10 : flatness >= 8 ? 5 : 1);
  }, [bounds]);

  // Bounds of the Z-exaggerated scene — what the camera/grid actually frame.
  const scaledBounds = useMemo<Bounds | null>(() => {
    if (!bounds) return null;
    if (zScale === 1) return bounds;
    const size: [number, number, number] = [
      bounds.size[0],
      bounds.size[1],
      bounds.size[2] * zScale,
    ];
    return {
      center: [bounds.center[0], bounds.center[1], bounds.center[2] * zScale],
      size,
      min: [bounds.min[0], bounds.min[1], bounds.min[2] * zScale],
      max: [bounds.max[0], bounds.max[1], bounds.max[2] * zScale],
      radius: Math.max(Math.hypot(size[0], size[1], size[2]) / 2, 1e-3),
    };
  }, [bounds, zScale]);

  // Cross-section clipping plane, in WORLD space (i.e. after the Z exaggeration
  // group scale, which three.js clipping ignores), so it follows the geometry
  // the user actually sees. Normal points down-axis: fragments beyond
  // min + clipPos·extent are discarded by the material shaders.
  const clippingPlanes = useMemo<THREE.Plane[] | null>(() => {
    if (!clipEnabled || !scaledBounds) return null;
    const axisIdx = CLIP_AXES.indexOf(clipAxis);
    const normal = new THREE.Vector3();
    normal.setComponent(axisIdx, -1);
    const extent = Math.max(
      scaledBounds.max[axisIdx] - scaledBounds.min[axisIdx],
      1e-9,
    );
    return [new THREE.Plane(normal, scaledBounds.min[axisIdx] + clipPos * extent)];
  }, [clipEnabled, clipAxis, clipPos, scaledBounds]);

  // Count cells
  const cellCount = useMemo(() => {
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

  // Compute GLOBAL min/max across ALL timesteps for the active field (fixed color scale)
  const { fieldMin, fieldMax } = useMemo(() => {
    if (!meshData) return { fieldMin: 0, fieldMax: 0 };
    const fieldSteps = meshData.fields[activeField];
    if (!fieldSteps || fieldSteps.length === 0) return { fieldMin: 0, fieldMax: 0 };
    let gMin = Infinity;
    let gMax = -Infinity;
    for (const stepData of fieldSteps) {
      for (const v of stepData) {
        if (v < gMin) gMin = v;
        if (v > gMax) gMax = v;
      }
    }
    return { fieldMin: gMin, fieldMax: gMax };
  }, [meshData, activeField]);

  return (
    <div
      style={{
        position: "relative",
        height: "100%",
        width: "100%",
        minHeight: 400,
      }}
    >
      {/* Three.js Canvas */}
      {meshData && (meshData.vertices?.length ?? 0) > 0 && (
        <Canvas
          camera={{ position: [3, 2.5, 3], fov: 45, up: [0, 0, 1], near: 0.01, far: 5000 }}
          style={{ background: "var(--bg-viewport, #0a0a0e)" }}
          onCreated={({ gl }) => {
            // Per-material clipping planes (the cross-section) only run when
            // the renderer has local clipping on; harmless with no plane set.
            gl.localClippingEnabled = true;
          }}
        >
          <ambientLight intensity={0.5} />
          <directionalLight position={[5, 5, 5]} intensity={1} />
          <directionalLight position={[-3, -3, 2]} intensity={0.3} />
          {/* Z exaggeration applies to the whole scene (mesh + BC overlay) —
              visualization only; field values and physics are untouched. */}
          <group scale={[1, 1, zScale]}>
            <SimulationMesh
              meshData={meshData}
              activeField={activeField}
              currentStepIndex={currentStepIndex}
              showWireframe={showWireframe}
              showXray={showXray}
              clippingPlanes={clippingPlanes}
            />
            <BoundaryConditionOverlay meshData={meshData} />
          </group>
          <CameraRig bounds={scaledBounds} fitKey={fitKey} />
          <OrbitControls makeDefault enableDamping dampingFactor={0.1} />
          {scaledBounds && (
            <gridHelper
              args={[
                Math.max(scaledBounds.size[0], scaledBounds.size[1], 1e-3) * 2.5,
                12,
                "#15151f",
                "#1a1a28",
              ]}
              position={[scaledBounds.center[0], scaledBounds.center[1], scaledBounds.min[2]]}
              rotation={[Math.PI / 2, 0, 0]}
            />
          )}
          <axesHelper
            args={[
              scaledBounds
                ? Math.max(scaledBounds.size[0], scaledBounds.size[1], scaledBounds.size[2]) * 0.6
                : 2,
            ]}
          />
        </Canvas>
      )}

      {/* View controls (top-left): mesh wireframe toggle + re-fit camera */}
      {meshData && (
        <div
          style={{
            position: "absolute",
            top: 12,
            left: 12,
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", gap: 6 }}>
          <button
            onClick={() => setShowWireframe((v) => !v)}
            title="Mostrar/ocultar a malha de elementos finitos"
            style={{
              padding: "6px 12px",
              fontSize: 12,
              fontWeight: 500,
              border: "1px solid var(--border-subtle, #1e1e2e)",
              borderRadius: 6,
              cursor: "pointer",
              transition: "all 150ms ease",
              background: showWireframe
                ? "var(--bg-active, #24243a)"
                : "var(--bg-elevated, #1a1a24)",
              color: showWireframe
                ? "var(--text-primary, #ededef)"
                : "var(--text-tertiary, #555)",
              borderLeft: showWireframe
                ? "2px solid var(--accent-primary, #2dd4bf)"
                : "2px solid transparent",
            }}
          >
            Malha
          </button>
          <button
            onClick={() => setShowXray((v) => !v)}
            title="Raio-X: deixa a superfície translúcida para ver os elementos por dentro"
            style={{
              padding: "6px 12px",
              fontSize: 12,
              fontWeight: 500,
              border: "1px solid var(--border-subtle, #1e1e2e)",
              borderRadius: 6,
              cursor: "pointer",
              transition: "all 150ms ease",
              background: showXray
                ? "var(--bg-active, #24243a)"
                : "var(--bg-elevated, #1a1a24)",
              color: showXray
                ? "var(--text-primary, #ededef)"
                : "var(--text-tertiary, #555)",
              borderLeft: showXray
                ? "2px solid var(--accent-primary, #2dd4bf)"
                : "2px solid transparent",
            }}
          >
            Raio-X
          </button>
          <button
            onClick={() => setClipEnabled((v) => !v)}
            title="Plano de corte: oculta parte da geometria ao longo de um eixo para ver o interior do campo"
            style={{
              padding: "6px 12px",
              fontSize: 12,
              fontWeight: 500,
              border: "1px solid var(--border-subtle, #1e1e2e)",
              borderRadius: 6,
              cursor: "pointer",
              transition: "all 150ms ease",
              background: clipEnabled
                ? "var(--bg-active, #24243a)"
                : "var(--bg-elevated, #1a1a24)",
              color: clipEnabled
                ? "var(--text-primary, #ededef)"
                : "var(--text-tertiary, #555)",
              borderLeft: clipEnabled
                ? "2px solid var(--accent-primary, #2dd4bf)"
                : "2px solid transparent",
            }}
          >
            Corte
          </button>
          <button
            onClick={() =>
              setZScale((v) => {
                const i = Z_SCALE_STEPS.indexOf(v as (typeof Z_SCALE_STEPS)[number]);
                return Z_SCALE_STEPS[(i + 1) % Z_SCALE_STEPS.length];
              })
            }
            title="Exagero vertical (apenas visual): reservatórios reais são muito mais largos do que espessos; multiplicar Z facilita ver a estrutura. Não altera a física."
            style={{
              padding: "6px 12px",
              fontSize: 12,
              fontWeight: 500,
              border: "1px solid var(--border-subtle, #1e1e2e)",
              borderRadius: 6,
              cursor: "pointer",
              transition: "all 150ms ease",
              background: zScale > 1
                ? "var(--bg-active, #24243a)"
                : "var(--bg-elevated, #1a1a24)",
              color: zScale > 1
                ? "var(--text-primary, #ededef)"
                : "var(--text-tertiary, #555)",
              borderLeft: zScale > 1
                ? "2px solid var(--accent-primary, #2dd4bf)"
                : "2px solid transparent",
            }}
          >
            Z ×{zScale}
          </button>
          <button
            onClick={() => setFitKey((k) => k + 1)}
            title="Reenquadrar a câmera na geometria"
            style={{
              padding: "6px 12px",
              fontSize: 12,
              fontWeight: 500,
              border: "1px solid var(--border-subtle, #1e1e2e)",
              borderRadius: 6,
              cursor: "pointer",
              transition: "all 150ms ease",
              background: "var(--bg-elevated, #1a1a24)",
              color: "var(--text-secondary, #a1a1aa)",
            }}
          >
            Enquadrar
          </button>
          </div>

          {/* Cross-section controls — visible only while the plane is on */}
          {clipEnabled && (
            <div
              style={{
                background: "var(--bg-elevated, #1a1a24)",
                border: "1px solid var(--border-subtle, #1e1e2e)",
                borderRadius: 8,
                padding: "8px 10px",
                display: "flex",
                flexDirection: "column",
                gap: 8,
                width: 210,
              }}
            >
              <span
                style={{
                  fontSize: 10,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  fontWeight: 500,
                  color: "var(--text-tertiary, #555)",
                }}
              >
                Plano de corte
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    fontSize: 11,
                    color: "var(--text-secondary, #a1a1aa)",
                    minWidth: 44,
                  }}
                >
                  Eixo
                </span>
                <div style={{ display: "flex", gap: 2 }}>
                  {CLIP_AXES.map((axis) => {
                    const isActive = clipAxis === axis;
                    return (
                      <button
                        key={axis}
                        onClick={() => setClipAxis(axis)}
                        style={{
                          padding: "3px 9px",
                          fontSize: 11,
                          fontWeight: 500,
                          fontFamily: "var(--font-mono, monospace)",
                          border: "1px solid var(--border-subtle, #1e1e2e)",
                          borderRadius: 4,
                          cursor: "pointer",
                          transition: "all 150ms ease",
                          background: isActive
                            ? "var(--bg-active, #24243a)"
                            : "var(--bg-elevated, #1a1a24)",
                          color: isActive
                            ? "var(--text-primary, #ededef)"
                            : "var(--text-tertiary, #555)",
                          borderLeft: isActive
                            ? "2px solid var(--accent-primary, #2dd4bf)"
                            : "2px solid transparent",
                        }}
                      >
                        {axis.toUpperCase()}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    fontSize: 11,
                    color: "var(--text-secondary, #a1a1aa)",
                    minWidth: 44,
                  }}
                >
                  Posição
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(clipPos * 100)}
                  onChange={(e) => setClipPos(Number(e.target.value) / 100)}
                  style={{ flex: 1, accentColor: "var(--accent-primary, #2dd4bf)" }}
                />
                <span
                  style={{
                    fontFamily: "var(--font-mono, monospace)",
                    fontSize: 10,
                    color: "var(--text-secondary, #a1a1aa)",
                    minWidth: 30,
                    textAlign: "right",
                  }}
                >
                  {Math.round(clipPos * 100)}%
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Loading overlay */}
      {isLoading && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--bg-base, #0c0c10)",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
            }}
          >
            <div
              style={{
                width: 28,
                height: 28,
                border: "3px solid var(--border-subtle, #1e1e2e)",
                borderTopColor: "var(--accent-primary, #2dd4bf)",
                borderRadius: "50%",
                animation: "spin 0.8s linear infinite",
              }}
            />
            <span
              style={{
                fontSize: 12,
                color: "var(--text-tertiary, #555)",
                letterSpacing: "0.02em",
              }}
            >
              Loading mesh...
            </span>
          </div>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}

      {/* Error overlay */}
      {error && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--bg-base, #0c0c10)",
          }}
        >
          <div style={{ textAlign: "center", maxWidth: 320 }}>
            <svg
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--text-error, #e5484d)"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ margin: "0 auto 12px" }}
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <p
              style={{
                fontSize: 13,
                fontWeight: 500,
                color: "var(--text-error, #e5484d)",
                margin: "0 0 6px",
              }}
            >
              Failed to load visualization
            </p>
            <p
              style={{
                fontSize: 11,
                color: "var(--text-tertiary, #555)",
                margin: 0,
              }}
            >
              {error}
            </p>
          </div>
        </div>
      )}

      {/* Mesh info (top-right) */}
      {meshData && (
        <div
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            fontFamily: "var(--font-mono, monospace)",
            fontSize: 10,
            color: "var(--text-tertiary, #555)",
            opacity: 0.5,
            lineHeight: 1.6,
            textAlign: "right",
            pointerEvents: "none",
            userSelect: "none",
          }}
        >
          <div style={{ fontWeight: 600, opacity: 0.85 }}>malha de visualização</div>
          <div>{vertexCount.toLocaleString()} vértices</div>
          <div>{cellCount.toLocaleString()} faces</div>
          <div>{(meshData.time_steps?.length ?? 0)} frames</div>
          {zScale > 1 && (
            <div style={{ color: "var(--status-warning, #f5a623)", opacity: 0.9 }}>
              exagero Z ×{zScale} (visual)
            </div>
          )}
        </div>
      )}

      {/* Color legend (right side) */}
      {meshData && (
        <div
          style={{
            position: "absolute",
            right: 12,
            top: "50%",
            transform: "translateY(-50%)",
            background: "color-mix(in srgb, var(--bg-elevated, #1a1a24) 80%, transparent)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            border: "1px solid var(--border-subtle, #1e1e2e)",
            borderRadius: 8,
            padding: "10px 10px 10px 10px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 6,
          }}
        >
          <span
            style={{
              fontSize: 10,
              textTransform: "uppercase",
              color: "var(--text-tertiary, #555)",
              letterSpacing: "0.08em",
              fontWeight: 500,
            }}
          >
            {activeField.replace(/_/g, " ")}
          </span>

          <div style={{ display: "flex", alignItems: "stretch", gap: 6 }}>
            <div
              style={{
                height: 120,
                width: 14,
                borderRadius: 4,
                background: TURBO_LEGEND_GRADIENT,
              }}
            />
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
              }}
            >
              <span
                style={{
                  fontFamily: "var(--font-mono, monospace)",
                  fontSize: 10,
                  color: "var(--text-secondary, #a1a1aa)",
                }}
              >
                {fieldMax.toExponential(2)}
              </span>
              <span
                style={{
                  fontFamily: "var(--font-mono, monospace)",
                  fontSize: 10,
                  color: "var(--text-secondary, #a1a1aa)",
                }}
              >
                {fieldMin.toExponential(2)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Field selector (bottom-center) */}
      {availableFields.length > 0 && (
        <div
          style={{
            position: "absolute",
            bottom: 16,
            left: "50%",
            transform: "translateX(-50%)",
            background: "var(--bg-elevated, #1a1a24)",
            border: "1px solid var(--border-subtle, #1e1e2e)",
            borderRadius: 8,
            padding: 3,
            display: "flex",
            gap: 2,
          }}
        >
          {availableFields.map((field) => {
            const isActive = activeField === field;
            return (
              <button
                key={field}
                onClick={() => setActiveField(field)}
                style={{
                  position: "relative",
                  padding: "6px 14px",
                  fontSize: 12,
                  fontWeight: 500,
                  border: "none",
                  borderRadius: 6,
                  cursor: "pointer",
                  transition: "all 150ms ease",
                  background: isActive
                    ? "var(--bg-active, #24243a)"
                    : "transparent",
                  color: isActive
                    ? "var(--text-primary, #ededef)"
                    : "var(--text-tertiary, #555)",
                  borderLeft: isActive
                    ? "2px solid var(--accent-primary, #2dd4bf)"
                    : "2px solid transparent",
                }}
                onMouseEnter={(e) => {
                  if (!isActive) {
                    e.currentTarget.style.color =
                      "var(--text-secondary, #a1a1aa)";
                  }
                }}
                onMouseLeave={(e) => {
                  if (!isActive) {
                    e.currentTarget.style.color =
                      "var(--text-tertiary, #555)";
                  }
                }}
              >
                {field.replace(/_/g, " ")}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default VtkViewer;
