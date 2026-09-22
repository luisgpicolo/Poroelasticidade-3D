/**
 * Elemento oferecido × elemento aceito, e o nome que a execução recebe.
 *
 * Dois defeitos medidos na auditoria:
 *
 *  1. A interface oferecia Tet4 e Hex8 (e um "Run All 4 Elements") enquanto o
 *     serviço FEM recusa os dois com 422 — metade do lote falhava sempre.
 *  2. Todo resultado se chamava "FEM Solver — TET10", inclusive o analítico
 *     rodado no navegador, e duas execuções seguidas ficavam indistinguíveis.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  route: { mode: "cloud", backendUrl: "", detecting: false, probingMode: null as string | null },
}));
vi.mock("@/components/deployment-mode", () => ({
  useDeploymentMode: () => ({ ...state.route, setMode: vi.fn() }),
}));

import { ConfigPanel } from "@/app/solver/config-panel";
import { RunControls, runDisplayName } from "@/app/solver/run-controls";
import {
  isElementSupported,
  supportedElementIds,
  unsupportedElementMessage,
} from "@/app/solver/element-support";
import type { SimConfig } from "@/types/solver";

const CONFIG: SimConfig = {
  length: 1,
  width: 1,
  height: 10,
  rockId: "berea-sandstone",
  fluidId: "pure-water",
  elementType: "tet10",
  timeSteps: 5,
  totalTime: 100,
  tolerance: 1e-8,
  elementSize: 0.5,
  loadMagnitude: 1e6,
};

const runProps = {
  status: "idle" as const,
  simId: null,
  analyticalMode: false,
  onRun: vi.fn(),
  onStop: vi.fn(),
  onLog: vi.fn(),
  onAnalyticalFallback: vi.fn(),
};

beforeEach(() => {
  state.route = { mode: "cloud", backendUrl: "", detecting: false, probingMode: null };
});

describe("element support per compute mode", () => {
  it("offers the four elements only where they actually run", () => {
    expect(supportedElementIds("cloud")).toEqual(["tet4", "tet10", "hex8", "hex27"]);
    expect(supportedElementIds("local")).toEqual(["tet10", "hex27"]);
    expect(supportedElementIds("tunnel")).toEqual(["tet10", "hex27"]);
    expect(isElementSupported("local", "hex8")).toBe(false);
    expect(isElementSupported("cloud", "hex8")).toBe(true);
  });

  it("explains the refusal in English, with the way out", () => {
    expect(unsupportedElementMessage("cloud", "tet4")).toBeNull();
    const message = unsupportedElementMessage("local", "tet4")!;
    expect(message).toMatch(/Tet4/);
    expect(message).toMatch(/Select Tet10 or Hex27/);
    expect(message).toMatch(/Hosted analytical/);
  });

  it("disables the unsupported radios in FEM mode and keeps them in analytical mode", () => {
    state.route = { ...state.route, mode: "local", backendUrl: "http://localhost:8000" };
    const { unmount } = render(<ConfigPanel config={CONFIG} onChange={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /Tet4/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Hex8/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Tet10/ })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /Hex27/ })).toBeEnabled();
    unmount();

    state.route = { ...state.route, mode: "cloud", backendUrl: "" };
    render(<ConfigPanel config={CONFIG} onChange={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /Tet4/ })).toBeEnabled();
  });

  it("refuses to start a FEM run whose element the service rejects", () => {
    state.route = { ...state.route, mode: "local", backendUrl: "http://localhost:8000" };
    render(<RunControls {...runProps} config={{ ...CONFIG, elementType: "tet4" }} />);

    expect(screen.getByRole("button", { name: "Review simulation inputs" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Select Tet10 or Hex27/);
  });

  it("sizes the batch by what the mode runs", () => {
    const { unmount } = render(<RunControls {...runProps} config={CONFIG} />);
    expect(screen.getByRole("button", { name: /Run All 4 Elements/ })).toBeInTheDocument();
    unmount();

    state.route = { ...state.route, mode: "local", backendUrl: "http://localhost:8000" };
    render(<RunControls {...runProps} config={CONFIG} />);
    expect(screen.getByRole("button", { name: /Run All 2 Elements/ })).toBeInTheDocument();
  });
});

describe("runDisplayName", () => {
  const at = new Date("2026-03-30T16:19:00");

  it("names the analytical run after the route that actually computed it", () => {
    expect(runDisplayName(CONFIG, "analytical_terzaghi", at)).toMatch(
      /^Analytical Terzaghi — Custom block · TET10 · /,
    );
  });

  it("keeps FEM runs labelled as FEM", () => {
    expect(runDisplayName({ ...CONFIG, elementType: "hex27" }, "fenicsx_biot", at)).toMatch(
      /^FEM Solver — Custom block · HEX27 · /,
    );
  });

  it("writes the clock in 24 h, like the labels it sits next to", () => {
    // `simulationTimeLabel` usa 24 h; misturar "04:19 PM" com "16:19" na mesma
    // lista fazia a mesma execução parecer duas.
    expect(runDisplayName(CONFIG, "analytical_terzaghi", at)).toMatch(/· 16:19$/);
  });

  it("carries the reservoir and the clock so two runs are distinguishable", () => {
    const volve = { ...CONFIG, reservoirId: "volve" };
    const first = runDisplayName(volve, "analytical_terzaghi", new Date("2026-03-30T16:19:00"));
    const second = runDisplayName(volve, "analytical_terzaghi", new Date("2026-03-30T17:42:00"));
    expect(first).toMatch(/Volve/);
    expect(first).not.toEqual(second);
  });
});
