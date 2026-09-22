/**
 * O painel de log do resultado tinha três defeitos de honestidade:
 *
 * 1. uma aba "Console" que desenhava um terminal ("Type 'help' for available
 *    commands", cursor piscando) sem nenhum campo de entrada nem comando do
 *    outro lado;
 * 2. um chevron "Collapse log panel" que não recolhia nada, porque a rota
 *    passava `onToggleCollapse={() => {}}`;
 * 3. um stream ligado a `/ws/simulations/{id}/logs`, canal que o backend nunca
 *    declarou (`websocket.py` só tem /progress, /fields e /ws/notifications).
 *
 * E a linha "Coupled Biot equations solved" era escrita também para execuções
 * analíticas, que resolvem consolidação confinada 1-D, não Biot 3-D acoplado.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-websocket", () => ({
  useWebSocket: () => ({ connectionState: "disconnected" }),
}));
vi.mock("recharts", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("recharts");
  return { ...actual, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div style={{ width: 400, height: 200 }}>{children}</div> };
});

import LogPanel, { toLogEntry } from "@/components/log-panel";
import type { Simulation } from "@/types/simulation";

const SIM = {
  id: "fem-1",
  name: "Analytical Terzaghi — Volve",
  status: "completed",
  geometry_type: "block",
  geometry_parameters: { length: 1, width: 1, height: 10 },
  material_properties: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 1.9e-13,
    biot_coefficient: 0.79,
    porosity: 0.21,
    fluid_viscosity: 1e-3,
  },
  boundary_conditions: { displacement: [], pressure: [] },
  solver_settings: {
    time_steps: 12,
    total_time: 10,
    convergence_tolerance: 1e-8,
    solver_type: "analytical_terzaghi",
  },
  created_at: "2026-03-30T16:19:00Z",
} as unknown as Simulation;

describe("log panel", () => {
  it("offers no fake console tab", () => {
    render(<LogPanel simulation={SIM} />);

    expect(screen.getByRole("button", { name: "Solver Log" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Consolidation" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Console" })).toBeNull();
    expect(screen.queryByText(/available commands/i)).toBeNull();
  });

  it("hides the collapse chevron when there is nothing to collapse", () => {
    const { rerender } = render(<LogPanel simulation={SIM} />);
    expect(screen.queryByRole("button", { name: /collapse log panel/i })).toBeNull();

    const onToggleCollapse = vi.fn();
    rerender(<LogPanel simulation={SIM} isCollapsed={false} onToggleCollapse={onToggleCollapse} />);
    fireEvent.click(screen.getByRole("button", { name: /collapse log panel/i }));
    expect(onToggleCollapse).toHaveBeenCalledOnce();

    rerender(<LogPanel simulation={SIM} isCollapsed onToggleCollapse={onToggleCollapse} />);
    expect(screen.getByRole("button", { name: /expand log panel/i })).toBeInTheDocument();
  });

  it("describes an analytical run as confined 1-D consolidation, with measured clocks only", () => {
    const { container } = render(<LogPanel simulation={SIM} />);
    const text = container.textContent ?? "";

    expect(text).toContain("Confined 1-D consolidation evaluated per column");
    expect(text).not.toContain("Coupled Biot equations solved");
    // Só created_at (e completed_at, ausente aqui) carimbam horário: uma única
    // linha entre colchetes, nunca uma sequência inventada de +1 s.
    expect((text.match(/\[\d{2}:\d{2}:\d{2}\]/g) ?? [])).toHaveLength(1);
  });
});

describe("progress messages turned into log lines", () => {
  it("renders a measured step, its physical time and its residual", () => {
    const entry = toLogEntry({
      type: "progress",
      timestamp: "2026-03-30T16:19:07Z",
      payload: { step: 7, total_steps: 12, time: 1.25, residual: 3.4e-7, status: "RUNNING" },
    });

    expect(entry).not.toBeNull();
    expect(entry!.message).toBe("Step 7/12 · t = 1.2500 s · residual 3.40e-7");
    expect(entry!.level).toBe("info");
  });

  it("marks the completion and keeps a backend log line verbatim", () => {
    expect(toLogEntry({ type: "progress", payload: { step: 12, total_steps: 12, status: "COMPLETED" } })!.level).toBe("converged");
    expect(toLogEntry({
      type: "log",
      payload: { simulation_id: "fem-1", level: "warning", message: "Mesh reduced", timestamp: "2026-03-30T16:19:07Z" },
    })).toMatchObject({ message: "Mesh reduced", level: "warning" });
  });

  it("ignores heartbeats and anything without a measured step", () => {
    expect(toLogEntry({ type: "heartbeat", payload: { ts: 1 } })).toBeNull();
    expect(toLogEntry({ type: "progress", payload: {} })).toBeNull();
  });
});
