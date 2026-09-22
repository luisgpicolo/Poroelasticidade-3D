/**
 * A lista de simulações: o que cada linha AFIRMA e o que acontece ao excluir.
 *
 * Defeitos medidos: permeabilidade rotulada "m/s" (o solver usa m²), coluna
 * Geometry mostrando só "block" para execuções de preset, exclusão que falhava
 * em silêncio, e a 390 px o texto de "Created" quebrando por cima da linha
 * vizinha (altura fixa `h-11`) com o botão de excluir inalcançável sem hover.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Simulation } from "@/types/simulation";

const state = vi.hoisted(() => ({
  deleteError: null as Error | null,
  mutate: vi.fn(),
  simulations: [] as unknown[],
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));
vi.mock("@/hooks/use-simulation", () => ({
  useSimulations: () => ({ data: state.simulations, isLoading: false, error: null }),
  useDeleteSimulation: () => ({
    mutate: (id: string, options?: { onError?: (e: Error) => void }) => {
      state.mutate(id);
      if (state.deleteError) options?.onError?.(state.deleteError);
    },
  }),
}));

import SimulationsPage from "@/app/simulations/page";

const PRESET_RUN = {
  id: "fem-1790099634802-hex27",
  name: "Analytical Terzaghi — Volve · HEX27 · 04:19 PM",
  status: "completed",
  geometry_type: "block",
  // Execução de preset: as dimensões vêm acompanhadas do id e da forma
  // estrutural do reservatório — foi isso que quebrou a coluna Geometry.
  geometry_parameters: {
    length: 5400,
    width: 5000,
    height: 108,
    reservoir_id: "volve",
    structure: { relief_m: 40 },
  },
  material_properties: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 7.9e-13,
    biot_coefficient: 0.79,
    porosity: 0.19,
    fluid_viscosity: 1e-3,
  },
  boundary_conditions: { displacement: [], pressure: [] },
  solver_settings: { time_steps: 50, total_time: 100, convergence_tolerance: 1e-8 },
  created_at: new Date(Date.now() - 18 * 60_000).toISOString(),
} as unknown as Simulation;

beforeEach(() => {
  state.deleteError = null;
  state.simulations = [PRESET_RUN];
  state.mutate.mockClear();
});

describe("/simulations list", () => {
  it("shows the preset run's real dimensions, not just 'block'", () => {
    render(<SimulationsPage />);
    expect(screen.getByText("block 5,400 × 5,000 × 108 m")).toBeInTheDocument();
  });

  it("labels permeability in m², the unit the solver uses", () => {
    render(<SimulationsPage />);
    fireEvent.click(screen.getByText(PRESET_RUN.name));
    expect(screen.getByText(/7\.90e-13 m²/)).toBeInTheDocument();
    expect(screen.queryByText(/7\.90e-13 m\/s/)).toBeNull();
  });

  it("says why a delete failed instead of leaving the row unexplained", () => {
    state.deleteError = new Error("The API refused to delete this simulation (HTTP 500).");
    render(<SimulationsPage />);

    fireEvent.click(screen.getByRole("button", { name: `Delete simulation ${PRESET_RUN.name}` }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(state.mutate).toHaveBeenCalledWith(PRESET_RUN.id);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Could not delete/);
    expect(alert).toHaveTextContent(/HTTP 500/);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stays usable at phone width: the row grows, 'Created' never wraps, delete is reachable", () => {
    render(<SimulationsPage />);

    const created = screen.getByText("18 min ago");
    expect(created.className).toMatch(/whitespace-nowrap/);
    // Altura mínima, não fixa: com `h-11` o texto quebrado invadia a linha acima.
    expect(created.closest("div")!.className).toMatch(/min-h-11/);
    expect(created.closest("div")!.className).not.toMatch(/(^|\s)h-11(\s|$)/);

    // Sem hover no toque: o botão não pode nascer invisível em tela estreita.
    const remove = screen.getByRole("button", { name: `Delete simulation ${PRESET_RUN.name}` });
    expect(remove.className).not.toMatch(/(^|\s)opacity-0(\s|$)/);
    expect(remove.className).toMatch(/sm:opacity-0/);

    // A geometria é a coluna que sai abaixo de `sm` (o detalhe expandido a repete).
    expect(screen.getByText("block 5,400 × 5,000 × 108 m").className).toMatch(/hidden/);
    expect(screen.getByText("block 5,400 × 5,000 × 108 m").className).toMatch(/sm:block/);
  });

  it("does not print the word 'Status' over 'Created' in the narrow header", () => {
    render(<SimulationsPage />);

    // Abaixo de `sm` a coluna de estado tem 16 px (só o ponto): o rótulo
    // escrito nela era desenhado por cima da coluna seguinte.
    const header = screen.getByText("Status");
    expect(header.className).toMatch(/hidden/);
    expect(header.className).toMatch(/sm:inline/);
    // As outras continuam visíveis em qualquer largura.
    expect(screen.getByText("Name").className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(screen.getByText("Created").className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });
});
