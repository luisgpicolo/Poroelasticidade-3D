/**
 * O lote dos quatro elementos e a barra "FEM element" da página de resultado.
 *
 * A barra deriva as variantes trocando SÓ o sufixo do id (`<base>-tet10`),
 * mas cada execução do lote gerava o seu próprio `fem-${Date.now()}`: os
 * quatro ids nasciam com milissegundos diferentes e três dos quatro botões
 * levavam a "Simulation not found" (404). Este teste roda o lote de verdade
 * (equações analíticas reais, via a rota do próprio app) e exige um único
 * carimbo de tempo para o lote inteiro.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { hostedFetch } from "../hosted-fetch";
import { RunControls } from "@/app/solver/run-controls";
import { lsLoadSimulation } from "@/lib/api-client";
import { forgetRecipes } from "@/lib/mesh-store";
import type { SimConfig } from "@/types/solver";

vi.mock("@/components/deployment-mode", () => ({
  useDeploymentMode: () => ({
    mode: "cloud",
    backendUrl: "",
    detecting: false,
    probingMode: null,
    setMode: vi.fn(),
  }),
}));

const CONFIG: SimConfig = {
  length: 1,
  width: 1,
  height: 10,
  rockId: "berea-sandstone",
  fluidId: "pure-water",
  elementType: "tet10",
  timeSteps: 2,
  totalTime: 10,
  tolerance: 1e-8,
  elementSize: 0.5,
  loadMagnitude: 1e6,
};

vi.setConfig({ testTimeout: 60000 });

beforeEach(() => {
  localStorage.clear();
  forgetRecipes();
  vi.stubGlobal("fetch", vi.fn(hostedFetch));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Run All — element variants", () => {
  it("gives the whole batch one base id, so every variant button resolves", async () => {
    render(
      <RunControls
        config={CONFIG}
        status="idle"
        simId={null}
        analyticalMode
        onRun={vi.fn()}
        onStop={vi.fn()}
        onLog={vi.fn()}
        onAnalyticalFallback={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Run All 4 Elements/ }));

    await waitFor(
      () => expect(screen.getAllByRole("link", { name: /^Open / })).toHaveLength(4),
      { timeout: 45000 },
    );

    const hrefs = screen
      .getAllByRole("link", { name: /^Open / })
      .map((a) => a.getAttribute("href")!.replace("/simulations/", ""));

    const bases = new Set(hrefs.map((id) => id.replace(/-(tet4|tet10|hex8|hex27)$/, "")));
    expect(bases.size).toBe(1);
    const [base] = [...bases];
    expect(base).toMatch(/^fem-\d+$/);
    expect(hrefs.sort()).toEqual(
      ["tet4", "tet10", "hex8", "hex27"].map((et) => `${base}-${et}`).sort(),
    );

    // E o que foi guardado se chama pela rota que calculou, não "FEM Solver".
    const stored = lsLoadSimulation(`${base}-hex27`);
    expect(stored?.name).toMatch(/^Analytical Terzaghi — Custom block · HEX27 · /);
    expect(stored?.description).toMatch(/Analytical Terzaghi 1D/);
  });
});
