"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { apiClient } from "@/lib/api-client";

interface VtkViewerProps {
  simulationId: string;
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

    const positions = new Float32Array(meshData.vertices);
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    // Build index from cell data (format: [3, i0, i1, i2, 3, i0, i1, i2, ...])
    const indices: number[] = [];
    let ptr = 0;
    while (ptr < meshData.cells.length) {
      const nVerts = meshData.cells[ptr];
      if (nVerts === 3) {
        indices.push(
          meshData.cells[ptr + 1],
          meshData.cells[ptr + 2],
          meshData.cells[ptr + 3],
        );
      }
      ptr += nVerts + 1;
    }
    geo.setIndex(indices);
    geo.computeVertexNormals();

    return geo;
  }, [meshData.vertices, meshData.cells]);

  // Dispose geometry on unmount or when it changes
  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  // Apply scalar field colors for the active field at the current time step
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
      const [r, g, b] = scalarToColor(t);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.attributes.color.needsUpdate = true;
  }, [geometry, meshData.fields, activeField, currentStepIndex]);

  return (
    <mesh ref={meshRef} geometry={geometry}>
      <meshStandardMaterial vertexColors side={THREE.DoubleSide} />
    </mesh>
  );
}

export function VtkViewer({ simulationId }: VtkViewerProps) {
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [activeField, setActiveField] = useState("displacement");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentStepIndex, setCurrentStepIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    apiClient
      .getSimulationMesh(simulationId)
      .then((data) => {
        if (!cancelled) {
          setMeshData(data as MeshData);
          const fields = Object.keys((data as MeshData).fields ?? {});
          if (fields.length > 0) setActiveField(fields[0]);
          setCurrentStepIndex(0);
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

  // Compute min/max for the current field at the current timestep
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
      {meshData && (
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
