"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, Html } from "@react-three/drei";
import * as THREE from "three";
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
  time_steps: number[];
  fields: {
    [fieldName: string]: number[][];
  };
}

/** Map a 0-1 value to a blue->cyan->green->yellow->red rainbow color */
function scalarToColor(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.25) {
    const s = clamped / 0.25;
    return [0, s, 1];
  } else if (clamped < 0.5) {
    const s = (clamped - 0.25) / 0.25;
    return [0, 1, 1 - s];
  } else if (clamped < 0.75) {
    const s = (clamped - 0.5) / 0.25;
    return [s, 1, 0];
  } else {
    const s = (clamped - 0.75) / 0.25;
    return [1, 1 - s, 0];
  }
}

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
}: {
  meshData: MeshData;
  activeField: string;
  currentStepIndex: number;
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

  // Dispose geometry on unmount or when it changes
  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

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
    <mesh ref={meshRef} geometry={geometry}>
      <meshStandardMaterial vertexColors side={THREE.DoubleSide} />
    </mesh>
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
          color="#5b5bd6"
          transparent
          opacity={0.15}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments position={[centerX, centerY, zMin]}>
        <primitive object={bottomEdgesGeo} attach="geometry" />
        <lineBasicMaterial color="#5b5bd6" opacity={0.5} transparent />
      </lineSegments>

      {/* Compression arrows on bottom face */}
      {arrowPositions.map((pos, i) => (
        <CompressionArrow key={i} position={pos} length={arrowLen} />
      ))}

      {/* Bottom face label */}
      <BCLabel
        position={[centerX, yMax + sizeY * 0.15, zMin]}
        lines={["\u03C3_zz = \u2013P\u2080 (compression)", "p = 0 (drained)"]}
        borderColor="#5b5bd6"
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
          camera={{ position: [3, 2.5, 3], fov: 45, up: [0, 0, 1] }}
          style={{ background: "var(--bg-viewport, #0a0a0e)" }}
        >
          <ambientLight intensity={0.5} />
          <directionalLight position={[5, 5, 5]} intensity={1} />
          <directionalLight position={[-3, -3, 2]} intensity={0.3} />
          <SimulationMesh
            meshData={meshData}
            activeField={activeField}
            currentStepIndex={currentStepIndex}
          />
          <BoundaryConditionOverlay meshData={meshData} />
          <OrbitControls enableDamping dampingFactor={0.1} />
          <gridHelper
            args={[4, 10, "#15151f", "#1a1a28"]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          <axesHelper args={[2]} />
        </Canvas>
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
                borderTopColor: "var(--accent-primary, #5b5bd6)",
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
          <div>{vertexCount.toLocaleString()} vertices</div>
          <div>{cellCount.toLocaleString()} cells</div>
          <div>{(meshData.time_steps?.length ?? 0)} steps</div>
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
                background:
                  "linear-gradient(to bottom, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff)",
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
                    ? "2px solid var(--accent-primary, #5b5bd6)"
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
