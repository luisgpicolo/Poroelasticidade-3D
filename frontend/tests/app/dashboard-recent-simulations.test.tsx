/**
 * /dashboard não pode cair por causa de um campo que o backend não manda.
 *
 * Em modo External FEM a lista inclui as execuções do backend FEniCSx, que não
 * declaram `geometry_type`. `capitalize(sim.geometry_type)` lia `.charAt(0)` de
 * `undefined` e a página inteira ia para o ErrorBoundary: "Page Content crashed
 * — Cannot read properties of undefined (reading 'charAt')".
 *
 * Contrato: campo ausente vira leitura explícita ("Unknown", travessão), nunca
 * um crash e nunca um valor inventado.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Simulation } from "@/types/simulation";

const state = vi.hoisted(() => ({
  data: [] as Simulation[],
  isLoading: false,
  error: null as unknown,
}));

vi.mock("@/hooks/use-simulation", () => ({
  useSimulations: () => state,
}));

import { RecentSimulations } from "@/app/dashboard/recent-simulations";

/** Exatamente o que `GET /api/v1/solver/list` descreve, nada mais. */
const BACKEND_RUN = {
  id: "fem-1790124728312",
  name: "FEniCSx TET10 — fenicsx_biot",
  status: "completed",
  total_steps: 20,
  created_at: "2026-09-23T00:52:08Z",
} as unknown as Simulation;

describe("Recent Simulations with backend-owned runs", () => {
  it("renders a run that declares no geometry type", () => {
    state.data = [BACKEND_RUN];

    render(<RecentSimulations />);

    expect(screen.getByText("FEniCSx TET10 — fenicsx_biot")).toBeInTheDocument();
    expect(screen.getByText("Unknown")).toBeInTheDocument();
  });

  it("still capitalizes the geometry type when the record has one", () => {
    state.data = [{ ...BACKEND_RUN, geometry_type: "block" } as Simulation];

    render(<RecentSimulations />);

    expect(screen.getByText("Block")).toBeInTheDocument();
  });

  it("shows a dash instead of a fabricated date when the run has none", () => {
    state.data = [{ ...BACKEND_RUN, created_at: undefined } as unknown as Simulation];

    render(<RecentSimulations />);

    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });
});
