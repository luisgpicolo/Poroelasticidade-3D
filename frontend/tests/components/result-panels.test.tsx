/**
 * "Material & results" e "Model tree": o que eles dizem sobre ESTA execução.
 *
 * Os dois painéis desenhavam constantes: "Element type: P2-P1 TH",
 * "Coupling: Monolithic" e "Mesh: Tetrahedral, 216 nodes" — inclusive para uma
 * execução HEX8 de 14.896 elementos resolvida pelo caminho analítico. Os
 * botões HDF5 e CSV não faziam nada ao serem clicados, e a linha Structure
 * ainda estava em português ("geometria real — grid publicado").
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, afterEach } from "vitest";
import PropertiesPanel, { buildSummaryCsv } from "@/components/properties-panel";
import SimulationTree from "@/components/simulation-tree";
import LogPanel from "@/components/log-panel";
import type { Simulation } from "@/types/simulation";

const BASE = {
  id: "fem-1790099634802-hex8",
  name: "Analytical Terzaghi — Volve · HEX8 · 04:19 PM",
  status: "completed",
  geometry_type: "block",
  geometry_parameters: {
    length: 5400,
    width: 5000,
    height: 108,
    structure: { heightmap: { credit: "Volve (Equinor Open Data Licence)" } },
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
  solver_settings: {
    time_steps: 50,
    total_time: 100,
    convergence_tolerance: 1e-8,
    element_type: "hex8",
    solver_type: "analytical_terzaghi",
    mesh_elements: 14896,
  },
  created_at: "2026-03-30T16:19:00Z",
  completed_at: "2026-03-30T16:19:07Z",
} as unknown as Simulation;

const FEM: Simulation = {
  ...BASE,
  solver_settings: { ...BASE.solver_settings, element_type: "hex27", solver_type: "fenicsx_biot" },
};

afterEach(() => vi.restoreAllMocks());

describe("PropertiesPanel", () => {
  it("reports the element and the coupling of this run, not a constant", () => {
    const { unmount } = render(<PropertiesPanel simulation={BASE} />);
    expect(screen.getByText("HEX8")).toBeInTheDocument();
    expect(screen.getByText("Terzaghi 1-D confined (per column)")).toBeInTheDocument();
    expect(screen.queryByText("P2-P1 TH")).toBeNull();
    unmount();

    render(<PropertiesPanel simulation={FEM} />);
    expect(screen.getByText("HEX27")).toBeInTheDocument();
    expect(screen.getByText("Monolithic (Biot 3D)")).toBeInTheDocument();
  });

  it("offers only the export that exists, and it downloads", () => {
    const createObjectURL = vi.fn(() => "blob:summary");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    render(<PropertiesPanel simulation={BASE} maxPressure={1e6} />);
    expect(screen.queryByRole("button", { name: "HDF5" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:summary");
  });

  it("writes a CSV out of the values the panel shows", () => {
    const csv = buildSummaryCsv(BASE, { maxDisplacement: 1.5e-3, maxPressure: 1e6 });
    expect(csv.split("\r\n")[0]).toBe("property,value,unit");
    expect(csv).toMatch(/element_type,hex8,/);
    expect(csv).toMatch(/permeability,7\.9e-13,m\^2/);
    expect(csv).toMatch(/max_displacement,1\.500000e-3,m/);
    // Sem medição não há número: campo vazio, nunca zero.
    expect(csv).toMatch(/max_von_mises,,Pa/);
  });
});

describe("SimulationTree", () => {
  it("describes the mesh from the run instead of '216 nodes'", () => {
    render(<SimulationTree simulation={BASE} activeField="pressure" onFieldSelect={vi.fn()} />);
    expect(screen.queryByText(/216 nodes/)).toBeNull();
    expect(screen.getByText("Element")).toBeInTheDocument();
    expect(screen.getByText("HEX8")).toBeInTheDocument();
    expect(screen.getByText("14,896 elements")).toBeInTheDocument();
  });

  it("writes the structure line in English", () => {
    render(<SimulationTree simulation={BASE} activeField="pressure" onFieldSelect={vi.fn()} />);
    expect(
      screen.getByText("real geometry — Volve (Equinor Open Data Licence)"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/geometria real/)).toBeNull();
  });

  it("falls back to an em dash when the run never stored the mesh target", () => {
    const bare: Simulation = {
      ...BASE,
      solver_settings: { time_steps: 50, total_time: 100, convergence_tolerance: 1e-8 },
    };
    render(<SimulationTree simulation={bare} activeField="pressure" onFieldSelect={vi.fn()} />);
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });
});

describe("LogPanel", () => {
  it("does not claim a coupled Biot solve for an analytical run", () => {
    render(<LogPanel simulation={BASE} isCollapsed={false} onToggleCollapse={() => {}} />);
    expect(
      screen.getByText(/Confined 1-D consolidation evaluated per column/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Coupled Biot equations solved/)).toBeNull();
  });

  it("keeps FEM runs describing the coupled solve", () => {
    render(<LogPanel simulation={FEM} isCollapsed={false} onToggleCollapse={() => {}} />);
    expect(screen.getByText(/Coupled Biot equations solved/)).toBeInTheDocument();
  });

  it("stamps only the two instants the run actually recorded", () => {
    const { container } = render(
      <LogPanel simulation={BASE} isCollapsed={false} onToggleCollapse={() => {}} />,
    );
    // Um carimbo para o início e um para o fim — nunca seis horários seguidos
    // fabricados a partir de `created_at + 1s, +2s, ...`.
    const stamps = [...container.querySelectorAll("span")]
      .map((s) => s.textContent ?? "")
      .filter((t) => /^\[\d{2}:\d{2}:\d{2}\]$/.test(t));
    expect(stamps).toHaveLength(2);
  });
});
