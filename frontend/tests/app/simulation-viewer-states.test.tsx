/**
 * Os estados da página de resultado: carregando e falha.
 *
 * Medido na auditoria: enquanto a malha de 9,7 MB carregava, o cabeçalho
 * afirmava "Completed · 0 available frames" e "— display elements" (zero com
 * cara de medição), e o painel de histórico dizia "No probe history
 * available." ao lado de "Loading probe samples…". No estado de erro, o véu
 * que cobre a tela interceptava o ponteiro e travava o dock "FEM element" —
 * justamente o controle que existe para sair de uma variante inexistente.
 */
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const state = vi.hoisted(() => ({
  id: "fem-1790099634802-tet10",
  simulation: null as unknown,
  error: null as Error | null,
  isPending: false,
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: state.id }),
  useRouter: () => ({ push: state.push }),
}));
vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));
vi.mock("@/hooks/use-simulation", () => ({
  useSimulation: () => ({
    data: state.simulation,
    isPending: state.isPending,
    error: state.error,
  }),
}));
vi.mock("@/components/stage/stage-window", () => ({ StageWindow: () => <div /> }));
vi.mock("@/components/onboarding/guided-tour", () => ({ GuidedTour: () => null }));
vi.mock("@/components/analysis/probe-workbench", () => ({ ProbeWorkbench: () => null }));
vi.mock("@/components/log-panel", () => ({ default: () => null }));
vi.mock("@/components/timeline-scrubber", () => ({ default: () => null }));
vi.mock("@/components/properties-panel", () => ({ default: () => null }));
vi.mock("@/components/simulation-tree", () => ({ default: () => null }));
const api = vi.hoisted(() => ({
  // Nunca resolve: prende a página na janela de carregamento que o defeito
  // descrevia como "0 quadros".
  getSimulationMesh: vi.fn(() => new Promise(() => {})),
  getSimulationProbes: vi.fn(() => new Promise(() => {})),
}));

vi.mock("@/lib/api-client", () => ({ apiClient: api }));

import SimulationViewerPage from "@/app/simulations/[id]/page";

const SIM = {
  id: "fem-1790099634802-tet10",
  name: "Analytical Terzaghi — Volve · TET10 · 04:19 PM",
  status: "completed",
  geometry_type: "block",
  geometry_parameters: { length: 5400, width: 5000, height: 108 },
  material_properties: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 7.9e-13,
    biot_coefficient: 0.79,
    porosity: 0.19,
    fluid_viscosity: 1e-3,
  },
  boundary_conditions: { displacement: [], pressure: [] },
  solver_settings: {
    time_steps: 50,
    total_time: 100,
    convergence_tolerance: 1e-8,
    element_type: "tet10",
    solver_type: "analytical_terzaghi",
  },
  created_at: "2026-03-30T16:19:00Z",
};

beforeEach(() => {
  state.id = "fem-1790099634802-tet10";
  state.simulation = SIM;
  state.error = null;
  state.isPending = false;
  state.push.mockClear();
  api.getSimulationMesh.mockClear();
  api.getSimulationProbes.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("simulation viewer — while the mesh is loading", () => {
  it("says it is loading instead of claiming zero frames and zero elements", async () => {
    render(<SimulationViewerPage />);

    await waitFor(() =>
      expect(screen.getByText(/loading frames…/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/0 available frames/)).toBeNull();
    expect(screen.getByText(/loading display mesh…/)).toBeInTheDocument();
    expect(screen.queryByText(/— display elements/)).toBeNull();
  });

  it("tells the history panel that samples are on the way", async () => {
    render(<SimulationViewerPage />);

    await waitFor(() =>
      expect(screen.getByText("Loading probe samples…")).toBeInTheDocument(),
    );
    expect(screen.queryByText("No probe history available.")).toBeNull();
  });
});

describe("simulation viewer — error state", () => {
  it("keeps the FEM element dock clickable under the failure veil", () => {
    state.simulation = null;
    state.error = new Error("Simulation not found");
    const { container } = render(<SimulationViewerPage />);

    expect(screen.getAllByText(/Simulation not found/).length).toBeGreaterThan(0);
    const veil = container.querySelector(".absolute.inset-0.z-20")!;
    expect(veil.className).toMatch(/pointer-events-none/);
    expect(veil.className).not.toMatch(/pointer-events-auto/);
    // O painel de erro continua clicável (copiar o diagnóstico).
    expect(veil.firstElementChild!.className).toMatch(/pointer-events-auto/);

    // E os quatro botões do dock estão lá, fora do véu.
    for (const label of ["Tet4", "Tet10", "Hex8", "Hex27"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
  });

  /**
   * Uma simulação inexistente dava DOIS painéis empilhados: o palco global
   * dizia "MESH · UNAVAILABLE" por baixo de "CHANNEL UNAVAILABLE — 503 ·
   * Simulation not found" — rótulo 503 fixo para o que a rede mostrava como
   * 404 — e não havia nenhuma saída na tela.
   */
  it("reports a missing simulation as 404, with a way out and no mesh requests", async () => {
    state.id = "does-not-exist";
    state.simulation = null;
    state.error = new Error("Simulation not found");
    render(<SimulationViewerPage />);

    expect(screen.getByText("Simulation not found — 404")).toBeInTheDocument();
    expect(screen.queryByText(/Channel unavailable — 503/)).toBeNull();
    expect(screen.getByText(/No simulation with id "does-not-exist"/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /back to simulations/i })).toHaveAttribute("href", "/simulations");

    // Nada de malha nem de sondas para um id que não existe.
    await waitFor(() => expect(screen.getByRole("link", { name: /back to simulations/i })).toBeInTheDocument());
    const calls = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls.some(([url]) => String(url).includes("/mesh"))).toBe(false);
    expect(api.getSimulationMesh).not.toHaveBeenCalled();
    expect(api.getSimulationProbes).not.toHaveBeenCalled();
  });

  /**
   * FE-C-10/FE-A-16 — a guarda anterior olhava só para `error`, que ainda é
   * `null` ENQUANTO a consulta corre. Nessa janela a página já saía buscando
   * malha e sondas do id inexistente: eram os 3× GET 404 com
   * `console.error('[MeshData] API failed…')` que sobreviveram à rodada
   * anterior. Pendente é "ainda não sei", não "não existe" — e nenhum dos dois
   * autoriza um pedido.
   */
  it("asks for nothing while the simulation query is still pending", async () => {
    state.id = "does-not-exist-123";
    state.simulation = null;
    state.error = null;
    state.isPending = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<SimulationViewerPage />);
      await waitFor(() => expect(document.body).toBeTruthy());

      expect(api.getSimulationMesh).not.toHaveBeenCalled();
      expect(api.getSimulationProbes).not.toHaveBeenCalled();
      const calls = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
      expect(calls).toHaveLength(0);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  /**
   * NEW-1 — a semeadura do servidor (`POST /simulations/<id>/mesh`) era
   * incondicional, e o servidor recusa sobrescrever um exemplo semeado: cada
   * visita a /simulations/demo-* pagava um 409 e escrevia "Failed to load
   * resource: 409 (Conflict)" no console. O servidor já tem esse registro.
   */
  it("does not try to seed a built-in reference example", async () => {
    state.id = "demo-terzaghi-tet4";
    state.simulation = { ...SIM, id: "demo-terzaghi-tet4" };
    render(<SimulationViewerPage />);

    await waitFor(() => expect(api.getSimulationMesh).toHaveBeenCalled());
    const calls = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls.some(([url]) => String(url).includes("/mesh"))).toBe(false);
  });

  it("still seeds the server for a run that came from this browser", async () => {
    render(<SimulationViewerPage />);

    await waitFor(() => {
      const calls = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
      expect(calls.some(([url]) => String(url).includes("/mesh"))).toBe(true);
    });
  });

  it("keeps the channel label for a transport failure that is not a 404", () => {
    state.simulation = null;
    state.error = new Error("Network Error");
    render(<SimulationViewerPage />);

    expect(screen.getByText("Channel unavailable")).toBeInTheDocument();
    expect(screen.getByText("Network Error")).toBeInTheDocument();
  });
});
