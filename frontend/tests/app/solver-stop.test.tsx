/**
 * O botão Stop em modo FEM.
 *
 * Ele mandava `{"simulation_id": ...}` no corpo para uma rota que lê `sim_id`
 * na query string: o FastAPI respondia 400, a resposta era ignorada, a tela
 * escrevia "Stop signal sent to solver..." e voltava para "idle" depois de
 * 2 s — enquanto o worker continuava rodando. E a mensagem final falava da
 * "tutorial simulation" para qualquer execução.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const state = vi.hoisted(() => ({
  route: {
    mode: "local",
    backendUrl: "http://backend.test",
    detecting: false,
    probingMode: null as string | null,
  },
  stopResponses: [] as { status: number; body: unknown }[],
  stopUrls: [] as string[],
  stopInits: [] as (RequestInit | undefined)[],
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/solver" }));
vi.mock("@/components/deployment-mode", () => ({ useDeploymentMode: () => ({ ...state.route, setMode: vi.fn() }) }));
vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));
vi.mock("@/hooks/use-simulation-progress", () => ({
  useSimulationProgress: () => ({ connectionState: "disconnected", isPolling: false }),
}));
vi.mock("@/components/ui/reservoir-preview", () => ({ ReservoirPreview: () => null }));
vi.mock("@/app/solver/config-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/solver/config-panel")>()),
  ReservoirSelection: () => null,
}));
vi.mock("@/app/solver/results-section", () => ({ ResultsSection: () => null }));
vi.mock("@/app/solver/status-readout", () => ({
  StatusReadout: () => null,
  formatSolverType: (type: string) => ({ label: type, tone: "warm" }),
}));
vi.mock("@/components/onboarding/guided-tour", () => ({
  GuidedTour: () => null,
  GuidedTourReplay: () => null,
}));

import SolverPage from "@/app/solver/page";

function solverFetch(url: unknown, init?: RequestInit): Promise<Response> {
  const href = String(url);
  if (href.endsWith("/api/v1/solver/run")) {
    return Promise.resolve(
      new Response(JSON.stringify({ simulation_id: "fem-stop-1" }), { status: 200 }),
    );
  }
  if (href.includes("/api/v1/solver/status/")) {
    return Promise.resolve(
      new Response(JSON.stringify({ status: "running", progress: 12, step: 0, total_steps: 50 }), {
        status: 200,
      }),
    );
  }
  if (href.includes("/api/v1/solver/stop")) {
    state.stopUrls.push(href);
    state.stopInits.push(init);
    const next = state.stopResponses.shift() ?? { status: 200, body: { status: "stop_requested" } };
    return Promise.resolve(
      new Response(JSON.stringify(next.body), { status: next.status }),
    );
  }
  return Promise.resolve(new Response("{}", { status: 200 }));
}

vi.setConfig({ testTimeout: 30000 });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("poro3d_deployment_mode", "local");
  state.stopResponses = [];
  state.stopUrls = [];
  state.stopInits = [];
  vi.stubGlobal("fetch", vi.fn(solverFetch));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function startAndStop() {
  render(<SolverPage />);
  fireEvent.click(screen.getByRole("button", { name: "Run Simulation" }));
  const stop = await screen.findByRole("button", { name: "Stop Simulation" });
  fireEvent.click(stop);
}

describe("Stop in FEM mode", () => {
  it("calls the route the way FastAPI exposes it: sim_id in the query string", async () => {
    await startAndStop();

    await waitFor(() => expect(state.stopUrls).toHaveLength(1));
    expect(state.stopUrls[0]).toBe(
      "http://backend.test/api/v1/solver/stop?sim_id=fem-stop-1",
    );
    expect(state.stopInits[0]?.body).toBeUndefined();
  });

  it("shows the backend's refusal instead of resetting to idle", async () => {
    state.stopResponses = [{ status: 400, body: { detail: "Informe o identificador da simulação (sim_id)." } }];
    await startAndStop();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Could not stop the simulation \(HTTP 400/);
    expect(alert).toHaveTextContent(/may still be running/);
    // A execução continua running: o botão Stop segue na tela.
    expect(screen.getByRole("button", { name: "Stop Simulation" })).toBeInTheDocument();
  });

  it("does not call a normal run 'the tutorial simulation'", async () => {
    await startAndStop();

    const alert = await screen.findByRole("alert", {}, { timeout: 8000 });
    expect(alert).toHaveTextContent(
      "The simulation was stopped. Adjust the setup and run again.",
    );
    expect(alert).not.toHaveTextContent(/tutorial/);
  });
});
