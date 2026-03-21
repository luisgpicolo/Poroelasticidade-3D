"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiClient } from "@/lib/api-client";

/**
 * Dynamically import a VTK.js module at runtime only.
 * The template literal prevents Next.js / webpack from attempting
 * static resolution of the path during the build.
 */
async function loadVtkModule(subpath: string) {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  const mod = await import(
    /* webpackIgnore: true */
    `@kitware/vtk.js/${subpath}`
  );
  return mod.default ?? mod;
}

/**
 * Custom hook for managing a VTK.js 3D scene.
 *
 * Encapsulates the full VTK rendering pipeline:
 *   RenderWindow -> Renderer -> Actor -> Mapper -> PolyData
 *
 * Responsibilities:
 * - Initialise the VTK render window and attach it to a DOM container
 * - Load mesh data (vertices + cells) from the backend
 * - Attach scalar field arrays and configure a colour lookup table
 * - Expose camera reset / field-switching helpers
 * - Clean up GPU resources on unmount
 */
export function useVtkScene(
  containerRef: React.RefObject<HTMLDivElement | null>,
  simulationId: string
) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [availableFields, setAvailableFields] = useState<string[]>([]);

  // Hold references to VTK objects so we can update / dispose them
  const vtkObjects = useRef<{
    renderWindow: unknown;
    renderer: unknown;
    mapper: unknown;
    actor: unknown;
    polyData: unknown;
    interactor: unknown;
    lookupTable: unknown;
  } | null>(null);

  /**
   * Initialise the VTK.js rendering pipeline.
   * All VTK modules are loaded dynamically at runtime so the build
   * never attempts to statically resolve them.
   */
  const initScene = useCallback(async () => {
    if (typeof window === "undefined") return;

    const container = containerRef.current;
    if (!container) return;

    try {
      // Dynamic imports — VTK.js is browser-only
      const vtkFullScreenRenderWindow = await loadVtkModule(
        "Rendering/Misc/vtkFullScreenRenderWindow"
      );
      const vtkMapper = await loadVtkModule("Rendering/Core/vtkMapper");
      const vtkActor = await loadVtkModule("Rendering/Core/vtkActor");
      const vtkPolyData = await loadVtkModule("Common/DataModel/vtkPolyData");
      const vtkColorTransferFunction = await loadVtkModule(
        "Rendering/Core/vtkColorTransferFunction"
      );

      // 1. Create the render window bound to the container element
      const fullScreenRenderer = vtkFullScreenRenderWindow.newInstance({
        container,
        background: [0.95, 0.95, 0.95],
      });

      const renderWindow = fullScreenRenderer.getRenderWindow();
      const renderer = fullScreenRenderer.getRenderer();
      const interactor = renderWindow.getInteractor();

      // 2. Build the colour lookup table (blue -> red rainbow)
      const lookupTable = vtkColorTransferFunction.newInstance();
      lookupTable.addRGBPoint(0.0, 0.0, 0.0, 1.0); // blue
      lookupTable.addRGBPoint(0.5, 0.0, 1.0, 0.0); // green
      lookupTable.addRGBPoint(1.0, 1.0, 0.0, 0.0); // red

      // 3. Mapper — translates data to graphics primitives
      const mapper = vtkMapper.newInstance({
        scalarVisibility: true,
        lookupTable,
      });

      // 4. Actor — a renderable object placed in the scene
      const actor = vtkActor.newInstance();
      actor.setMapper(mapper);
      renderer.addActor(actor);

      // 5. Empty PolyData — will be populated by loadMesh()
      const polyData = vtkPolyData.newInstance();
      mapper.setInputData(polyData);

      // Store references for later use
      vtkObjects.current = {
        renderWindow,
        renderer,
        mapper,
        actor,
        polyData,
        interactor,
        lookupTable,
      };

      renderer.resetCamera();
      renderWindow.render();
    } catch (err) {
      console.error("Failed to initialise VTK scene:", err);
      setError("VTK.js initialisation failed");
    }
  }, [containerRef]);

  /**
   * Load mesh geometry and scalar fields from the backend,
   * then populate the VTK PolyData.
   */
  const loadMesh = useCallback(async () => {
    if (typeof window === "undefined") return;

    setIsLoading(true);
    setError(null);

    try {
      // Ensure the scene is initialised
      if (!vtkObjects.current) {
        await initScene();
      }

      const meshData = await apiClient.getSimulationMesh(simulationId);

      if (!vtkObjects.current) {
        throw new Error("VTK scene not initialised");
      }

      const { polyData, renderer, renderWindow } = vtkObjects.current as {
        polyData: {
          getPoints: () => { setData: (d: Float32Array, n: number) => void };
          getPolys: () => { setData: (d: Uint32Array) => void };
          getPointData: () => {
            addArray: (a: unknown) => void;
            setActiveScalars: (n: string) => void;
          };
          modified: () => void;
        };
        renderer: { resetCamera: () => void };
        renderWindow: { render: () => void };
      };

      // Set vertex positions (flattened [x, y, z, x, y, z, ...])
      const points = new Float32Array(meshData.vertices);
      polyData.getPoints().setData(points, 3);

      // Set cell connectivity
      const cells = new Uint32Array(meshData.cells);
      polyData.getPolys().setData(cells);

      // Attach scalar field arrays
      const fields = Object.keys(meshData.fields ?? {});
      setAvailableFields(fields);

      for (const fieldName of fields) {
        const vtkDataArray = await loadVtkModule("Common/Core/vtkDataArray");

        const arr = vtkDataArray.newInstance({
          name: fieldName,
          values: new Float32Array(meshData.fields[fieldName]),
        });
        polyData.getPointData().addArray(arr);
      }

      // Activate the first field for colouring
      if (fields.length > 0) {
        polyData.getPointData().setActiveScalars(fields[0]);
      }

      polyData.modified();
      renderer.resetCamera();
      renderWindow.render();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to load mesh";
      setError(message);
    } finally {
      setIsLoading(false);
    }
  }, [simulationId, initScene]);

  /**
   * Switch the active scalar field displayed on the mesh.
   */
  const updateField = useCallback((fieldName: string) => {
    if (!vtkObjects.current) return;

    const { polyData, renderWindow } = vtkObjects.current as {
      polyData: {
        getPointData: () => { setActiveScalars: (n: string) => void };
        modified: () => void;
      };
      renderWindow: { render: () => void };
    };

    polyData.getPointData().setActiveScalars(fieldName);
    polyData.modified();
    renderWindow.render();
  }, []);

  // Clean up VTK resources on unmount
  useEffect(() => {
    return () => {
      if (vtkObjects.current) {
        const rw = vtkObjects.current.renderWindow as {
          delete?: () => void;
        } | null;
        rw?.delete?.();
        vtkObjects.current = null;
      }
    };
  }, []);

  return { isLoading, error, availableFields, loadMesh, updateField };
}
