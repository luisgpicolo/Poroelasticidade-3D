import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { hostedFetch } from "../hosted-fetch";
import SolverPage from "@/app/solver/page";
import { solverClient, lsLoadSimulation } from "@/lib/api-client";
import { forgetRecipes, readRecipe, resolveMesh } from "@/lib/mesh-store";
import { clearResultTour, hasResultTour } from "@/lib/tutorial-simulation";

const state = vi.hoisted(() => ({
  route: { mode: "cloud", backendUrl: "", detecting: false, probingMode: null as string | null },
  push: vi.fn(),
  progress: vi.fn((_options: unknown) => ({ connectionState: "disconnected", isPolling: false })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: state.push }), usePathname: () => "/solver" }));
vi.mock("@/components/deployment-mode", () => ({ useDeploymentMode: () => ({ ...state.route, setMode: vi.fn() }) }));
vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));
vi.mock("@/hooks/use-simulation-progress", () => ({ useSimulationProgress: (options: unknown) => state.progress(options) }));
// Only visual WebGL/chart components are excluded. The form, run handlers,
// analytical equations, serialization and mesh recovery below are real.
vi.mock("@/components/ui/reservoir-preview", () => ({ ReservoirPreview: () => <div data-tour="reservoir-preview" /> }));
vi.mock("@/app/solver/config-panel", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/app/solver/config-panel")>(),
  ReservoirSelection: () => null,
}));
vi.mock("@/app/solver/results-section", () => ({ ResultsSection: () => null }));
vi.mock("@/app/solver/status-readout", () => ({
  StatusReadout: () => null,
  formatSolverType: (type: string) => ({ label: type, tone: "warm" }),
}));

let fetchMock: ReturnType<typeof vi.fn>;
vi.setConfig({ testTimeout: 30000 });
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearResultTour();
  Element.prototype.scrollIntoView = vi.fn();
  forgetRecipes();
  state.push.mockReset();
  state.progress.mockClear();
  state.route = { mode: "cloud", backendUrl: "", detecting: false, probingMode: null };
  vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "https://old-tunnel.invalid");
  // A stale preference must not override the visible provider selection.
  localStorage.setItem("poro3d_deployment_mode", "tunnel");
  fetchMock = vi.fn(hostedFetch);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Run Simulation — selected route through persisted results", () => {
  it("runs the guided example through real equations and hands off its persisted result", async () => {
    render(<SolverPage />);
    fireEvent.change(screen.getByRole("textbox", { name: "Height (m)", exact: true }), { target: { value: "22" } });
    fireEvent.click(screen.getByRole("button", { name: /replay guide/i }));
    await screen.findByRole("dialog");
    expect(screen.getByRole("textbox", { name: "Height (m)", exact: true })).toHaveValue("22");
    fireEvent.click(screen.getByRole("button", { name: /use example/i }));
    expect(screen.getByRole("textbox", { name: "Height (m)", exact: true })).toHaveValue("10");
    expect(screen.getByRole("textbox", { name: "Time steps", exact: true })).toHaveValue("12");
    for (let index = 0; index < 3; index++) fireEvent.click(screen.getByRole("button", { name: /^next/i }));
    expect(state.push).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(state.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /run my first simulation/i }));
    await waitFor(() => expect(state.push).toHaveBeenCalledOnce(), { timeout: 10000 });
    const id = (state.push.mock.calls[0][0] as string).split("/").at(-1)!;
    expect(hasResultTour(id)).toBe(true);
    expect(hasResultTour("unrelated-result")).toBe(false);
    expect(lsLoadSimulation(id)?.solver_settings.solver_type).toBe("analytical_terzaghi");
    const { mesh } = await resolveMesh(id, async () => { throw new Error("No server"); });
    expect(mesh.time_steps).toHaveLength(13);
    expect(mesh.time_steps.at(-1)).toBe(100);
    expect(mesh.vertices.length).toBeGreaterThan(24);
    expect(fetchMock.mock.calls.every(([url]) => (String(url).startsWith("/api/v1/simulations/") || String(url) === "/api/v1/solver/analytical"))).toBe(true);
  });

  it.each([
    ["tet4", "Tet4 (P1)"],
    ["tet10", "Tet10 (P2)"],
    ["hex8", "Hex8 (Q1)"],
    ["hex27", "Hex27 (Q2)"],
  ])("opens a real %s analytical result despite an offline configured tunnel", async (element, label) => {
    render(<SolverPage />);
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(label.replace(/[()]/g, "\\$&")) }));
    fireEvent.click(screen.getByRole("button", { name: "Run Simulation", exact: true }));
    await waitFor(() => expect(state.push).toHaveBeenCalledOnce(), { timeout: 10000 });
    const path = state.push.mock.calls[0][0] as string;
    expect(path).toMatch(/^\/simulations\/fem-/);
    const id = path.split("/").at(-1)!;
    const sim = lsLoadSimulation(id)!;
    expect(sim.status).toBe("completed");
    expect(sim.solver_settings.element_type).toBe(element);
    const recipe = readRecipe(id)!;
    expect(recipe.solverType).toBe("analytical_terzaghi");
    const { mesh } = await resolveMesh(id, async () => { throw new Error("No server cache"); });
    expect(mesh.time_steps.at(-1)).toBe(100);
    expect(mesh.vertices.length).toBeGreaterThan(24);
    expect(fetchMock.mock.calls.every(([url]) => (String(url).startsWith("/api/v1/simulations/") || String(url) === "/api/v1/solver/analytical"))).toBe(true);
    expect(state.progress.mock.calls.every(([options]) => !(options as { enabled: boolean }).enabled)).toBe(true);
  });

  it("shows an actionable error at the run button and never fabricates a FEM result", async () => {
    state.route = { mode: "local", backendUrl: "http://localhost:8000", detecting: false, probingMode: null };
    render(<SolverPage />);
    fireEvent.click(screen.getByRole("button", { name: "Run Simulation", exact: true }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Failed to fetch"));
    expect(state.push).not.toHaveBeenCalled();
    expect(localStorage.getItem("poro3d_sim_ids")).toBeNull();
    expect(screen.getByRole("button", { name: "Run Simulation", exact: true })).toBeEnabled();
  });

  it("rejects invalid inputs visibly and supports retrying after correction", async () => {
    render(<SolverPage />);
    fireEvent.change(screen.getByRole("textbox", { name: "Time steps", exact: true }), { target: { value: "-1" } });
    expect(screen.getByRole("button", { name: "Review simulation inputs", exact: true })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Time steps must be between 1 and 500"));
    expect(state.push).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Time steps", exact: true }), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Run Simulation", exact: true }));
    await waitFor(() => expect(state.push).toHaveBeenCalledOnce(), { timeout: 10000 });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits for runtime detection before allowing a run", () => {
    state.route.detecting = true;
    render(<SolverPage />);
    expect(screen.getByRole("button", { name: "Checking solver..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run All 4 Elements" })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves all four analytical batch results and exposes their viewer links", async () => {
    render(<SolverPage />);
    fireEvent.change(screen.getByRole("textbox", { name: "Time steps", exact: true }), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Run All 4 Elements" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "Open hex27" })).toBeVisible(), { timeout: 15000 });
    for (const element of ["tet4", "tet10", "hex8", "hex27"]) {
      const path = screen.getByRole("link", { name: "Open " + element }).getAttribute("href")!;
      expect(lsLoadSimulation(path.split("/").at(-1)!)?.solver_settings.element_type).toBe(element);
    }
    expect(fetchMock.mock.calls.every(([url]) => (String(url).startsWith("/api/v1/simulations/") || String(url) === "/api/v1/solver/analytical"))).toBe(true);
  });
});

describe("solverClient route selection", () => {
  it("never uses the environment tunnel in cloud mode", () => {
    localStorage.setItem("poro3d_deployment_mode", "cloud");
    expect(solverClient.getBaseUrl()).toBe("");
    localStorage.setItem("poro3d_deployment_mode", "tunnel");
    expect(solverClient.getBaseUrl()).toBe("https://old-tunnel.invalid");
    localStorage.setItem("poro3d_deployment_mode", "local");
    expect(solverClient.getBaseUrl()).toBe("http://localhost:8000");
  });
  it("does not throw before the run error handler when storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage disabled"); });
    expect(solverClient.getBaseUrl()).toBe("");
  });
});
