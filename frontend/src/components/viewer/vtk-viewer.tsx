"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

/** Playback speed options */
const SPEED_OPTIONS = [
  { label: "0.5x", value: 0.5 },
  { label: "1x", value: 1 },
  { label: "2x", value: 2 },
];

export function VtkViewer({ simulationId }: VtkViewerProps) {
  const [meshData, setMeshData] = useState<MeshData | null>(null);
  const [activeField, setActiveField] = useState("displacement");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Timeline state
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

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
  const totalSteps = meshData?.time_steps?.length ?? 0;
  const maxStepIndex = Math.max(0, totalSteps - 1);
  const currentTime = meshData?.time_steps?.[currentStepIndex] ?? 0;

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

  // Playback animation
  useEffect(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (!isPlaying || totalSteps <= 1) return;

    const baseIntervalMs = 500; // ms per step at 1x
    const intervalMs = baseIntervalMs / playbackSpeed;

    intervalRef.current = setInterval(() => {
      setCurrentStepIndex((prev) => {
        if (prev >= maxStepIndex) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [isPlaying, playbackSpeed, maxStepIndex, totalSteps]);

  const handleStepBackward = useCallback(() => {
    setIsPlaying(false);
    setCurrentStepIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const handleStepForward = useCallback(() => {
    setIsPlaying(false);
    setCurrentStepIndex((prev) => Math.min(maxStepIndex, prev + 1));
  }, [maxStepIndex]);

  const handlePlayPause = useCallback(() => {
    setIsPlaying((prev) => {
      // If at the end, restart from beginning
      if (!prev) {
        setCurrentStepIndex((idx) => (idx >= maxStepIndex ? 0 : idx));
      }
      return !prev;
    });
  }, [maxStepIndex]);

  const handleSliderChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setIsPlaying(false);
      setCurrentStepIndex(Number(e.target.value));
    },
    [],
  );

  return (
    <div className="relative h-full w-full" style={{ minHeight: 400 }}>
      {/* Three.js Canvas */}
      {meshData && (
        <Canvas
          camera={{ position: [3, 2.5, 3], fov: 45, up: [0, 0, 1] }}
          style={{ background: "#0d0d12" }}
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
            args={[4, 10, "#1a1a22", "#2a2a35"]}
            rotation={[Math.PI / 2, 0, 0]}
          />
          <axesHelper args={[2]} />
        </Canvas>
      )}

      {/* Loading overlay */}
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60">
          <div className="flex flex-col items-center gap-2">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
            <span className="text-sm text-gray-400">Loading mesh...</span>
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
            <p className="mt-1 text-xs text-gray-500">{error}</p>
          </div>
        </div>
      )}

      {/* Timeline control bar */}
      {meshData && totalSteps > 1 && (
        <div className="absolute bottom-16 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-gray-900/80 px-4 py-2 shadow-lg backdrop-blur">
          {/* Step backward */}
          <button
            onClick={handleStepBackward}
            disabled={currentStepIndex <= 0}
            className="text-sm text-white transition-opacity hover:opacity-80 disabled:opacity-30"
            title="Step backward"
          >
            &#x23EE;
          </button>

          {/* Play / Pause */}
          <button
            onClick={handlePlayPause}
            className="text-sm text-white transition-opacity hover:opacity-80"
            title={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? "\u23F8" : "\u25B6"}
          </button>

          {/* Step forward */}
          <button
            onClick={handleStepForward}
            disabled={currentStepIndex >= maxStepIndex}
            className="text-sm text-white transition-opacity hover:opacity-80 disabled:opacity-30"
            title="Step forward"
          >
            &#x23ED;
          </button>

          {/* Slider */}
          <input
            type="range"
            min={0}
            max={maxStepIndex}
            value={currentStepIndex}
            onChange={handleSliderChange}
            className="h-1.5 w-40 cursor-pointer appearance-none rounded-full bg-gray-600 accent-blue-500 sm:w-56"
          />

          {/* Time display */}
          <span className="min-w-[5rem] text-center text-xs font-mono text-white">
            t = {currentTime.toFixed(2)}s
          </span>

          {/* Playback speed selector */}
          <select
            value={playbackSpeed}
            onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
            className="rounded bg-gray-700 px-1.5 py-0.5 text-xs text-white outline-none"
          >
            {SPEED_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Field selector toolbar */}
      {availableFields.length > 0 && (
        <div className="absolute bottom-4 left-4 flex gap-1 rounded-lg bg-[#1a1a22]/90 p-1 shadow-md backdrop-blur border border-[#2a2a35]">
          {availableFields.map((field) => (
            <button
              key={field}
              onClick={() => setActiveField(field)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeField === field
                  ? "bg-blue-600 text-white"
                  : "text-gray-400 hover:bg-[#2a2a35]"
              }`}
            >
              {field.replace(/_/g, " ")}
            </button>
          ))}
        </div>
      )}

      {/* Color scale legend with min/max */}
      {meshData && (
        <div className="absolute right-4 top-4 rounded bg-[#1a1a22]/90 p-2 shadow-md backdrop-blur border border-[#2a2a35]">
          <p className="mb-1 text-center text-[9px] font-semibold text-gray-400">
            {activeField.replace(/_/g, " ")}
          </p>
          <div className="flex items-stretch gap-1.5">
            <div
              className="h-32 w-4 rounded"
              style={{
                background:
                  "linear-gradient(to bottom, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff)",
              }}
            />
            <div className="flex flex-col justify-between">
              <span className="text-[9px] font-mono text-gray-400">
                {fieldMax.toExponential(2)}
              </span>
              <span className="text-[9px] font-mono text-gray-400">
                {fieldMin.toExponential(2)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
