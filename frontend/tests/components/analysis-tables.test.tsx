import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ScrollableTable } from "@/components/analysis/scrollable-table";
import {
  formatSimulationLabel,
  simulationElementLabel,
  simulationTimeLabel,
} from "@/components/analysis/simulation-label";

/**
 * FE-A-23 — quatro entradas "Terzaghi 1-D Consolidation (Benchmark)" idênticas
 * num seletor, e sufixos como "· ghi-tet4" vindos de `id.slice(-8)`.
 * FE-A-29 — tabelas largas rolando lateralmente sem nenhuma pista de que rolam.
 */

const base = {
  id: "fem-1790092914665-tet10",
  name: "Terzaghi 1-D Consolidation (Benchmark)",
  created_at: "2026-09-22T15:33:00.000Z",
  solver_settings: { element_type: "tet10" },
};

afterEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    value: 0,
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    value: 0,
  });
});

describe("formatSimulationLabel", () => {
  it("distinguishes two runs of the same case by element type and time", () => {
    const tet10 = formatSimulationLabel(base);
    const tet4 = formatSimulationLabel({
      ...base,
      id: "fem-1790099633939-tet4",
      created_at: "2026-09-22T16:02:00.000Z",
      solver_settings: { element_type: "tet4" },
    });
    expect(tet10).not.toBe(tet4);
    expect(tet10).toContain("Terzaghi 1-D Consolidation (Benchmark)");
    expect(tet10).toContain("Tet10");
    expect(tet4).toContain("Tet4");
    // Nunca o lixo do antigo id.slice(-8).
    expect(tet10).not.toContain("ghi-tet");
    expect(tet10).not.toContain("hi-tet10");
  });

  it("recovers the element type from the id suffix when the solver settings omit it", () => {
    expect(simulationElementLabel({ id: "fem-123-hex8", solver_settings: {} })).toBe("Hex8");
  });

  it("does not repeat an element type or a clock the run name already carries", () => {
    // `runDisplayName` (solver/run-controls) agora gera este nome; sem a
    // deduplicação o seletor mostrava "… · TET10 · 15:33 — Tet10 · 22 Sep, 15:33".
    const label = formatSimulationLabel({
      ...base,
      name: "FEM Solver — Volve Field (North Sea) · TET10 · 15:33",
    });
    expect(label).toBe("FEM Solver — Volve Field (North Sea) · TET10 · 15:33");
    expect(label.match(/tet10/gi)).toHaveLength(1);

    // O nome vindo do backend não traz nem elemento nem hora: recebe os dois.
    expect(formatSimulationLabel(base)).toContain("Tet10");
    expect(formatSimulationLabel(base)).toMatch(/\d{2}:\d{2}$/);
  });

  it("omits what the simulation does not declare instead of inventing it", () => {
    expect(simulationElementLabel({ id: "sim-without-suffix" })).toBeNull();
    expect(simulationTimeLabel("not-a-date")).toBeNull();
    expect(simulationTimeLabel(undefined)).toBeNull();
    expect(formatSimulationLabel({ id: "sim-1", name: "Bare run" })).toBe("Bare run");
  });
});

describe("ScrollableTable", () => {
  function setWidths(scroll: number, client: number) {
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      value: scroll,
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      value: client,
    });
  }

  it("announces the hidden columns when the table overflows its container", async () => {
    setWidths(720, 360);
    render(
      <ScrollableTable label="Trial history">
        <table>
          <tbody>
            <tr>
              <td>k</td>
            </tr>
          </tbody>
        </table>
      </ScrollableTable>,
    );

    const region = await screen.findByRole("region", {
      name: /trial history — horizontally scrollable/i,
    });
    // Focável pelo teclado: sem isso a rolagem só existe para o mouse.
    expect(region).toHaveAttribute("tabindex", "0");
    expect(screen.getByText(/scroll sideways/i)).toBeInTheDocument();
    expect(screen.getByTestId("scroll-fade-right")).toBeInTheDocument();
  });

  it("stays silent — no region, no hint, no fade — when everything fits", async () => {
    setWidths(300, 360);
    render(
      <ScrollableTable label="Trial history">
        <table>
          <tbody>
            <tr>
              <td>k</td>
            </tr>
          </tbody>
        </table>
      </ScrollableTable>,
    );

    await waitFor(() => {
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/scroll sideways/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("scroll-fade-right")).not.toBeInTheDocument();
  });
});
