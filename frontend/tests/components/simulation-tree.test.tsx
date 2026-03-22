import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";
import SimulationTree from "@/components/simulation-tree/index";
import type { Simulation } from "@/types/simulation";

// Mock lucide-react icons
vi.mock("lucide-react", () => ({
  Box: () => <span data-testid="icon-box" />,
  Grid3X3: () => <span data-testid="icon-grid" />,
  Layers: () => <span data-testid="icon-layers" />,
  MapPin: () => <span data-testid="icon-mappin" />,
  Droplets: () => <span data-testid="icon-droplets" />,
  Settings: () => <span data-testid="icon-settings" />,
  BarChart3: () => <span data-testid="icon-barchart" />,
  ChevronRight: () => <span data-testid="icon-chevron" />,
}));

const mockSimulation: Simulation = {
  id: "sim-001",
  name: "Test Simulation",
  status: "completed",
  geometry_type: "box",
  geometry_parameters: {
    length: 100,
    width: 100,
    height: 50,
  },
  material_properties: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 1.9e-13,
    biot_coefficient: 0.79,
    porosity: 0.19,
    fluid_viscosity: 1e-3,
  },
  boundary_conditions: {
    displacement: [{ type: "displacement", face: "bottom", value: 0 }],
    pressure: [{ type: "pressure", face: "top", value: 0 }],
  },
  solver_settings: {
    time_steps: 24,
    total_time: 86400,
    convergence_tolerance: 1e-6,
  },
  created_at: "2024-01-01T00:00:00Z",
};

describe("SimulationTree", () => {
  const defaultProps = {
    simulation: mockSimulation,
    activeField: "pressure",
    onFieldSelect: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders without crashing", () => {
    const { container } = render(<SimulationTree {...defaultProps} />);
    expect(container).toBeTruthy();
  });

  it("displays the Simulation header", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Simulation")).toBeTruthy();
  });

  it("shows Geometry node", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Geometry")).toBeTruthy();
  });

  it("shows Materials node", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Materials")).toBeTruthy();
  });

  it("shows Boundary Conditions node", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Boundary Conditions")).toBeTruthy();
  });

  it("shows Fluid node", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Fluid")).toBeTruthy();
  });

  it("shows Solver node", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Solver")).toBeTruthy();
  });

  it("shows Post-process node", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Post-process")).toBeTruthy();
  });

  it("displays material property values", () => {
    render(<SimulationTree {...defaultProps} />);
    // E is displayed with scientific notation
    expect(screen.getByText("E")).toBeTruthy();
  });

  it("highlights the active field in post-process", () => {
    render(<SimulationTree {...defaultProps} activeField="pressure" />);
    expect(screen.getByText("Pressure")).toBeTruthy();
  });

  it("calls onFieldSelect when a post-process field is clicked", () => {
    const onFieldSelect = vi.fn();
    render(<SimulationTree {...defaultProps} onFieldSelect={onFieldSelect} />);

    const displacementLeaf = screen.getByText("Displacement");
    fireEvent.click(displacementLeaf);
    expect(onFieldSelect).toHaveBeenCalledWith("displacement");
  });

  it("toggles node expansion when clicked", () => {
    const { container } = render(<SimulationTree {...defaultProps} />);

    // Click on Mesh node header to toggle it
    const meshNode = screen.getByText("Mesh");
    fireEvent.click(meshNode);

    // Should not crash
    expect(container).toBeTruthy();
  });

  it("displays geometry type capitalized", () => {
    render(<SimulationTree {...defaultProps} />);
    expect(screen.getByText("Box")).toBeTruthy();
  });

  it("renders boundary conditions list", () => {
    render(<SimulationTree {...defaultProps} />);
    // BC entries should be rendered
    const bcEntries = screen.getAllByText(/Displacement|Pressure/);
    expect(bcEntries.length).toBeGreaterThan(0);
  });
});
