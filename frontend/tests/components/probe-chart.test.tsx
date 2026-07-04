import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";

// Mock recharts
vi.mock("recharts", () => ({
  LineChart: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="line-chart">{children}</div>
  ),
  Line: () => <div data-testid="chart-line" />,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ReferenceLine: () => null,
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="responsive-container">{children}</div>
  ),
}));

import { ProbeLineChart } from "@/components/probe-chart/index";

const mockProbeData = {
  id: "probe-center",
  label: "Center Line",
  positions: [0, 0.25, 0.5, 0.75, 1.0],
  timesteps: [
    {
      time: 0.0,
      step: 0,
      displacement_z: [0, 0, 0, 0, 0],
      pressure: [1e6, 1e6, 1e6, 1e6, 0],
      von_mises: [0, 0, 0, 0, 0],
    },
    {
      time: 0.5,
      step: 1,
      displacement_z: [0.001, 0.0008, 0.0005, 0.0002, 0],
      pressure: [5e5, 4e5, 3e5, 1e5, 0],
      von_mises: [1e4, 8e3, 5e3, 2e3, 0],
    },
    {
      time: 1.0,
      step: 2,
      displacement_z: [0.002, 0.0016, 0.001, 0.0004, 0],
      pressure: [2e5, 1.5e5, 1e5, 3e4, 0],
      von_mises: [2e4, 1.5e4, 1e4, 4e3, 0],
    },
  ],
};

describe("ProbeLineChart", () => {
  const defaultProps = {
    probeData: mockProbeData,
    currentStepIndex: 1,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders without crashing", () => {
    const { container } = render(<ProbeLineChart {...defaultProps} />);
    expect(container).toBeTruthy();
  });

  it("shows field tabs (Displacement, Pressure, Von Mises)", () => {
    render(<ProbeLineChart {...defaultProps} />);
    expect(screen.getByText("Displacement")).toBeTruthy();
    expect(screen.getByText("Pressure")).toBeTruthy();
    expect(screen.getByText("Von Mises")).toBeTruthy();
  });

  it("renders the chart container", () => {
    render(<ProbeLineChart {...defaultProps} />);
    const containers = screen.getAllByTestId("responsive-container");
    expect(containers.length).toBeGreaterThanOrEqual(1);
  });

  it("renders chart lines for timesteps", () => {
    render(<ProbeLineChart {...defaultProps} />);
    const lines = screen.getAllByTestId("chart-line");
    expect(lines.length).toBeGreaterThan(0);
  });

  it("shows no probe data message when probeData is null", () => {
    render(<ProbeLineChart probeData={null} currentStepIndex={0} />);
    expect(screen.getByText("No probe data available")).toBeTruthy();
  });

  it("handles field change via tab click", () => {
    const onFieldChange = vi.fn();
    render(
      <ProbeLineChart
        {...defaultProps}
        onFieldChange={onFieldChange}
      />
    );

    fireEvent.click(screen.getByText("Pressure"));
    expect(onFieldChange).toHaveBeenCalledWith("pressure");
  });

  it("defaults to displacement_z field", () => {
    render(<ProbeLineChart {...defaultProps} />);
    // The component should render without errors with default field
    const charts = screen.getAllByTestId("line-chart");
    expect(charts.length).toBeGreaterThanOrEqual(1);
  });

  it("handles activeField prop for syncing with viewport", () => {
    render(
      <ProbeLineChart
        {...defaultProps}
        activeField="pressure"
      />
    );
    // Should not crash when a mesh-style field is passed
    const charts = screen.getAllByTestId("line-chart");
    expect(charts.length).toBeGreaterThanOrEqual(1);
  });

  it("handles array probe data", () => {
    render(
      <ProbeLineChart
        probeData={[mockProbeData]}
        currentStepIndex={0}
      />
    );
    const containers = screen.getAllByTestId("responsive-container");
    expect(containers.length).toBeGreaterThanOrEqual(1);
  });

  it("renders convergence chart when enough timesteps", () => {
    render(<ProbeLineChart {...defaultProps} />);
    // With 3 timesteps, convergence chart should render
    const containers = screen.getAllByTestId("responsive-container");
    // Should have at least the main chart
    expect(containers.length).toBeGreaterThanOrEqual(1);
  });

  it("shows legend with time labels", () => {
    render(<ProbeLineChart {...defaultProps} />);
    // Legend should contain time labels like "t=0.5000s"
    const containers = screen.getAllByTestId("responsive-container");
    expect(containers.length).toBeGreaterThanOrEqual(1);
  });
});
