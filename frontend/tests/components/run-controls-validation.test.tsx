import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/deployment-mode", () => ({
  useDeploymentMode: () => ({ mode: "cloud", backendUrl: "", detecting: false, probingMode: null }),
}));

import { RunControls } from "@/app/solver/run-controls";

describe("RunControls validation", () => {
  it("does not start a run while a numeric field is invalid", () => {
    render(<RunControls
      config={{
        length: 1, width: 1, height: 10, rockId: "berea-sandstone", fluidId: "pure-water",
        elementType: "tet10", timeSteps: Number.NaN, totalTime: 100, tolerance: 1e-8,
        elementSize: 0.5, loadMagnitude: 1e6,
      }}
      status="idle"
      simId={null}
      analyticalMode={false}
      onRun={vi.fn()}
      onStop={vi.fn()}
      onLog={vi.fn()}
      onAnalyticalFallback={vi.fn()}
    />);

    expect(screen.getByRole("button", { name: "Review simulation inputs" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Time steps must be a finite whole number.");
  });
});
