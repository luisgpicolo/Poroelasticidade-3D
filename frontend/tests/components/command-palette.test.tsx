/**
 * A paleta de comandos é global (Ctrl+K em qualquer rota) e estava metade em
 * português: o diálogo anunciava-se como "Paleta de comandos", o campo pedia
 * "Digite um comando ou busque…" e a seção Actions oferecia "Alternar solver"
 * e "Copiar rota do backend". A regra do projeto é interface 100% em inglês
 * (CLAUDE.md), e o rótulo da ação agora descreve o efeito real — ela percorre
 * os modos de cálculo, não "alterna o solver".
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const setMode = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-simulation", () => ({ useSimulations: () => ({ data: [] }) }));
vi.mock("@/components/deployment-mode", () => ({
  useDeploymentMode: () => ({
    mode: "cloud",
    setMode,
    routeLabel: "Application -> Hosted server -> Terzaghi analytical solver",
  }),
}));

import { CommandPalette } from "@/components/command-palette";

function openPalette() {
  render(<CommandPalette><div /></CommandPalette>);
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
}

describe("command palette", () => {
  beforeEach(() => setMode.mockClear());

  it("labels the dialog, the search field and both actions in English", () => {
    openPalette();

    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Type a command or search…")).toBeInTheDocument();
    expect(screen.getByText("Switch compute mode")).toBeInTheDocument();
    expect(screen.getByText("Copy backend route")).toBeInTheDocument();

    const text = dialog.textContent ?? "";
    for (const portuguese of ["Alternar solver", "Copiar rota do backend", "Digite um comando"]) {
      expect(text).not.toContain(portuguese);
    }
  });

  it("still asks the deployment provider for the next compute mode", () => {
    openPalette();

    fireEvent.click(screen.getByText("Switch compute mode"));
    expect(setMode).toHaveBeenCalledWith("local");
  });
});
