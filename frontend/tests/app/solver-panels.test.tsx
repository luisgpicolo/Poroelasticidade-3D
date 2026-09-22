/**
 * Leituras dos painéis de configuração e de contorno.
 *
 * Três valores que a auditoria pegou afirmando o que não existe: "NaN MPa"
 * para um campo vazio, "K_f = 0.0 GPa" para os 40 MPa do CO2 supercrítico, e
 * selects desabilitados exibindo "Berea Sandstone"/"Pure Water" enquanto o
 * material em vigor era o do reservatório. Mais a geometria do preset que
 * ficava para trás ao voltar para "Custom geometry".
 */
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/deployment-mode", () => ({
  useDeploymentMode: () => ({
    mode: "cloud",
    backendUrl: "",
    detecting: false,
    probingMode: null,
    setMode: vi.fn(),
  }),
}));

import { BcPanel, formatMegapascals } from "@/app/solver/bc-panel";
import { ConfigPanel, ReservoirSelection, formatModulus } from "@/app/solver/config-panel";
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

describe("P0 readout", () => {
  it("never prints NaN or -0", () => {
    expect(formatMegapascals(1e6)).toBe("1");
    expect(formatMegapascals(-1)).toBe("0");
    expect(formatMegapascals(4e7)).toBe("40");
  });

  it("hides the MPa line while the field has no finite value", () => {
    const { rerender } = render(
      <BcPanel loadMagnitude={1e6} onChange={vi.fn()} />,
    );
    expect(screen.getByText("1 MPa")).toBeInTheDocument();

    rerender(<BcPanel loadMagnitude={Number.NaN} onChange={vi.fn()} />);
    expect(screen.queryByText(/MPa$/)).toBeNull();
    expect(screen.queryByText(/NaN/)).toBeNull();
    // O campo continua dizendo o que corrigir.
    expect(screen.getByText("Load magnitude must be a finite number.")).toBeInTheDocument();
  });
});

describe("fluid bulk modulus readout", () => {
  it("switches unit instead of rounding a real value to zero", () => {
    expect(formatModulus(2.2e9)).toBe("2.2 GPa");
    expect(formatModulus(4e7)).toBe("40 MPa");
    expect(formatModulus(1.5e6)).toBe("1.5 MPa");
    expect(formatModulus(Number.NaN)).toBe("—");
  });

  it("shows 40 MPa for supercritical CO2 instead of 0.0 GPa", () => {
    render(
      <ConfigPanel config={{ ...CONFIG, fluidId: "supercritical-co2" }} onChange={vi.fn()} />,
    );
    expect(screen.getByText(/K_f = 40 MPa/)).toBeInTheDocument();
    expect(screen.queryByText(/K_f = 0\.0 GPa/)).toBeNull();
  });
});

describe("material selects with a reservoir preset", () => {
  it("says the reservoir is in charge instead of showing an inert default", () => {
    render(<ConfigPanel config={{ ...CONFIG, reservoirId: "groningen" }} onChange={vi.fn()} />);

    const rock = screen.getByRole("combobox", { name: "Rock material" });
    const fluid = screen.getByRole("combobox", { name: "Fluid" });
    expect(rock).toBeDisabled();
    expect(fluid).toBeDisabled();
    expect(rock).toHaveTextContent(/Defined by the reservoir — Groningen/);
    expect(fluid).toHaveTextContent(/Defined by the reservoir —/);
    expect(rock).not.toHaveTextContent(/Berea Sandstone/);
    expect(fluid).not.toHaveTextContent(/Pure Water/);
  });
});

/** Formulário controlado: o painel só emite patches, a página guarda o estado. */
function SelectionHarness({ onConfig }: { onConfig: (c: SimConfig) => void }) {
  const [config, setConfig] = useState<SimConfig>(CONFIG);
  return (
    <ReservoirSelection
      config={config}
      onChange={(patch) =>
        setConfig((prev) => {
          const next = { ...prev, ...patch };
          onConfig(next);
          return next;
        })
      }
    />
  );
}

describe("Custom geometry after a preset", () => {
  it("restores the manual block instead of keeping the preset's dimensions", () => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const seen: SimConfig[] = [];
    render(<SelectionHarness onConfig={(c) => seen.push(c)} />);

    fireEvent.click(screen.getByRole("radio", { name: /Forties/ }));
    const preset = seen.at(-1)!;
    expect(preset.reservoirId).toBe("forties");
    expect(preset.length).toBeGreaterThan(1000);

    fireEvent.click(screen.getByRole("radio", { name: "Custom geometry" }));
    const custom = seen.at(-1)!;
    expect(custom.reservoirId).toBeUndefined();
    expect({
      length: custom.length,
      width: custom.width,
      height: custom.height,
      elementSize: custom.elementSize,
    }).toEqual({ length: 1, width: 1, height: 10, elementSize: 0.5 });
  });
});
