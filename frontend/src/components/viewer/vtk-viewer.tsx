"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { apiClient } from "@/lib/api-client";

interface VtkViewerProps {
  simulationId: string;
}

interface MeshData {
  vertices: number[];
  cells: number[];
  fields: Record<string, number[]>;
}

/** Map a 0-1 value to a blue→cyan→green→yellow→red rainbow color */
function scalarToColor(t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  // 5-stop rainbow: blue(0) → cyan(0.25) → green(0.5) → yellow(0.75) → red(1)
  if (clamped < 0.25) {
    const s = clamped / 0.25;
    return [0, s, 1]; // blue → cyan
  } else if (clamped < 0.5) {
    const s = (clamped - 0.25) / 0.25;
    return [0, 1, 1 - s]; // cyan → green
  } else if (clamped < 0.75) {
    const s = (clamped - 0.5) / 0.25;
    return [s, 1, 0]; // green → yellow
  } else {
    const s = (clamped - 0.75) / 0.25;
    return [1, 1 - s, 0]; // yellow → red
  }
}

/** The 3D mesh rendered inside the Canvas */
function SimulationMesh({
  meshData,
  activeField,
}: {
  meshData: MeshData;
  activeField: string;
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();

    // Vertices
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

    // Compute normals for proper lighting
    geo.computeVertexNormals();

    return geo;
  }, [meshData.vertices, meshData.cells]);

  // Apply scalar field colors
  useEffect(() => {
    const fieldData = meshData.fields[activeField];
    if (!fieldData || !geometry) return;

    let min = Infinity;
    let max = -Infinity;
    for (const v of fieldData) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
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
  }, [geometry, meshData.fields, activeField]);

  // Gentle rotation for visual appeal
  useFrame((_, delta) => {
    if (meshRef.current) {
      meshRef.current.rotation.y += delta * 0.1;
    }
  });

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

  return (
    <div className="relative h-full w-full" style={{ minHeight: 400 }}>
      {/* Three.js Canvas */}
      {meshData && (
        <Canvas
          camera={{ position: [2, 2, 2], fov: 50 }}
          style={{ background: "#f1f5f9" }}
        >
          <ambientLight intensity={0.5} />
          <directionalLight position={[5, 5, 5]} intensity={1} />
          <directionalLight position={[-3, -3, 2]} intensity={0.3} />
          <SimulationMesh meshData={meshData} activeField={activeField} />
          <OrbitControls enableDamping dampingFactor={0.1} />
          <gridHelper args={[4, 10, "#cbd5e1", "#e2e8f0"]} />
        </Canvas>
      )}

      {/* Loading overlay */}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/80">
          <div className="flex flex-col items-center gap-2">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
            <span className="text-sm text-gray-500">Loading mesh...</span>
          </div>
        </div>
      )}

      {/* Error overlay */}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/90">
          <div className="text-center">
            <p className="text-sm font-medium text-red-600">
              Failed to load visualization
            </p>
            <p className="mt-1 text-xs text-gray-500">{error}</p>
          </div>
        </div>
      )}

      {/* Field selector toolbar */}
      {availableFields.length > 0 && (
        <div className="absolute bottom-4 left-4 flex gap-1 rounded-lg bg-white/90 p-1 shadow-md backdrop-blur">
          {availableFields.map((field) => (
            <button
              key={field}
              onClick={() => setActiveField(field)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeField === field
                  ? "bg-blue-600 text-white"
                  : "text-gray-600 hover:bg-gray-100"
              }`}
            >
              {field.replace(/_/g, " ")}
            </button>
          ))}
        </div>
      )}

      {/* Color scale legend */}
      {meshData && (
        <div className="absolute right-4 top-4 rounded bg-white/90 p-2 shadow-md backdrop-blur">
          <div
            className="h-32 w-4 rounded"
            style={{
              background:
                "linear-gradient(to bottom, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff)",
            }}
          />
          <p className="mt-1 text-center text-[9px] font-medium text-gray-600">
            High
          </p>
          <p className="text-center text-[9px] font-medium text-gray-600">
            Low
          </p>
        </div>
      )}
    </div>
  );
}
