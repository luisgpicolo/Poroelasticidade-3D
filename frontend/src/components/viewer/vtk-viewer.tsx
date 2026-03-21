"use client";

import { useEffect, useRef, useState } from "react";
import { useVtkScene } from "@/hooks/use-vtk-scene";

interface VtkViewerProps {
  simulationId: string;
}

/**
 * VtkViewer — renders a 3D visualization of simulation mesh data using VTK.js.
 *
 * VTK.js Rendering Pipeline Overview:
 * 1. vtkRenderWindow   — top-level container that manages the rendering context
 * 2. vtkRenderer       — holds actors, lights, and camera; performs the actual drawing
 * 3. vtkRenderWindowInteractor — captures mouse/keyboard events for interaction
 * 4. vtkActor          — represents a renderable entity in the scene
 * 5. vtkMapper         — maps data (vtkPolyData) into graphics primitives for the actor
 * 6. vtkLookupTable    — maps scalar field values to colors for visualization
 *
 * Data flow:
 *   Mesh data (vertices + cells) → vtkPolyData → vtkMapper → vtkActor → vtkRenderer
 *   Scalar field array attached to PolyData → LookupTable → color mapping on the mesh
 */
export function VtkViewer({ simulationId }: VtkViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeField, setActiveField] = useState<string>("displacement");

  const { isLoading, error, availableFields, loadMesh, updateField } =
    useVtkScene(containerRef, simulationId);

  // Load mesh data when the simulation ID changes
  useEffect(() => {
    loadMesh();
  }, [simulationId, loadMesh]);

  // Update the displayed scalar field when the user selects a different one
  useEffect(() => {
    updateField(activeField);
  }, [activeField, updateField]);

  return (
    <div className="relative h-full w-full">
      {/* VTK.js render target — the library will create a <canvas> inside this div */}
      <div ref={containerRef} className="h-full w-full" />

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
              {field}
            </button>
          ))}
        </div>
      )}

      {/* Color scale legend */}
      <div className="absolute right-4 top-4 w-6 rounded bg-white/90 p-1 shadow-md backdrop-blur">
        <div
          className="h-32 w-full rounded"
          style={{
            background:
              "linear-gradient(to bottom, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff)",
          }}
        />
        <p className="mt-1 text-center text-[8px] text-gray-500">High</p>
        <p className="text-center text-[8px] text-gray-500">Low</p>
      </div>
    </div>
  );
}
