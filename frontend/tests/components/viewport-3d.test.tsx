import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";

// Mock Three.js and react-three-fiber since they require WebGL
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="three-canvas">{children}</div>
  ),
  useThree: () => ({
    camera: {
      position: { set: vi.fn() },
      up: { set: vi.fn() },
      lookAt: vi.fn(),
    },
  }),
}));

vi.mock("@react-three/drei", () => ({
  OrbitControls: () => null,
  GizmoHelper: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  GizmoViewport: () => null,
  Grid: () => null,
}));

vi.mock("three", () => {
  const Float32Array = globalThis.Float32Array;
  return {
    BufferGeometry: vi.fn().mockImplementation(() => ({
      setAttribute: vi.fn(),
      setIndex: vi.fn(),
      computeVertexNormals: vi.fn(),
      computeBoundingBox: vi.fn(),
      dispose: vi.fn(),
      attributes: { color: { needsUpdate: false } },
      boundingBox: null,
    })),
    BufferAttribute: vi.fn().mockImplementation((arr, size) => ({ array: arr, itemSize: size })),
    Mesh: vi.fn(),
    MeshStandardMaterial: vi.fn(),
    DoubleSide: 2,
    Color: vi.fn(),
    Vector3: vi.fn().mockImplementation(() => ({
      set: vi.fn(),
    })),
    Box3: vi.fn(),
  };
});

vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getSimulationMesh: vi.fn().mockResolvedValue({
      vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
      cells: [3, 0, 1, 2],
      time_steps: [0, 1],
      fields: {
        pressure: [[0, 0.5, 1.0], [0.1, 0.6, 1.1]],
        displacement: [[0, 0.01, 0.02], [0.001, 0.011, 0.021]],
      },
    }),
  },
}));

// Import after mocking
import { Viewport3D } from "@/components/viewport-3d/index";

describe("Viewport3D", () => {
  const defaultProps = {
    simulationId: "test-sim-123",
    activeField: "pressure",
    currentStepIndex: 0,
    onFieldChange: vi.fn(),
    onMeshDataLoaded: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders without crashing", () => {
    const { container } = render(<Viewport3D {...defaultProps} />);
    expect(container).toBeTruthy();
  });

  it("shows loading state initially", () => {
    const { container } = render(<Viewport3D {...defaultProps} />);
    // The component shows "Loading mesh..." while fetching
    const loadingText = container.querySelector("span");
    expect(loadingText).toBeTruthy();
  });

  it("calls getSimulationMesh with correct ID", async () => {
    const { apiClient } = await import("@/lib/api-client");
    render(<Viewport3D {...defaultProps} />);
    expect(apiClient.getSimulationMesh).toHaveBeenCalledWith("test-sim-123");
  });

  it("calls onMeshDataLoaded when mesh data is loaded", async () => {
    const onMeshDataLoaded = vi.fn();
    render(<Viewport3D {...defaultProps} onMeshDataLoaded={onMeshDataLoaded} />);

    await waitFor(() => {
      expect(onMeshDataLoaded).toHaveBeenCalled();
    });
  });

  it("renders the canvas when mesh is loaded", async () => {
    render(<Viewport3D {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByTestId("three-canvas")).toBeTruthy();
    });
  });

  it("shows error state when mesh loading fails", async () => {
    const { apiClient } = await import("@/lib/api-client");
    (apiClient.getSimulationMesh as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("Network error")
    );

    const { container } = render(<Viewport3D {...defaultProps} />);

    await waitFor(() => {
      const errorText = container.querySelector("p");
      // Should show an error message
      expect(errorText).toBeTruthy();
    });
  });
});
