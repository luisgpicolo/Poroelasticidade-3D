import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * FE-A-01 — em 390 px o select do caso e o botão "Run analysis" saíam da tela:
 * a linha era `flex items-center justify-between` com um bloco `shrink-0`, então
 * os controles eram empurrados para fora em vez de quebrarem para baixo.
 * FE-A-23 — as opções eram "<nome> · <8 últimos caracteres do id>", o que produz
 * sufixos ilegíveis como "· ghi-tet4".
 */

vi.mock("@/lib/api-client", () => ({
  apiClient: { getSimulations: vi.fn() },
}));

vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));

import { apiClient } from "@/lib/api-client";
import SensitivityPage from "@/app/sensitivity/page";
import type { Simulation } from "@/types/simulation";

const RUNS = [
  {
    id: "fem-1790092914665-tet10",
    name: "Terzaghi 1-D Consolidation (Benchmark)",
    status: "completed",
    created_at: "2026-09-22T15:33:00.000Z",
    solver_settings: { element_type: "tet10" },
  },
  {
    id: "fem-1790099633939-tet4",
    name: "Terzaghi 1-D Consolidation (Benchmark)",
    status: "completed",
    created_at: "2026-09-22T16:02:00.000Z",
    solver_settings: { element_type: "tet4" },
  },
] as unknown as Simulation[];

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const originalRO = globalThis.ResizeObserver;

beforeEach(() => {
  vi.mocked(apiClient.getSimulations).mockResolvedValue(RUNS);
  // @ts-expect-error test polyfill
  globalThis.ResizeObserver = MockResizeObserver;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
  );
});

afterEach(() => {
  globalThis.ResizeObserver = originalRO;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("SensitivityPage — run card", () => {
  it("keeps the case select and the run button reachable on a narrow screen", async () => {
    render(<SensitivityPage />);
    const select = await screen.findByLabelText("Sensitivity case");
    const button = screen.getByRole("button", { name: /Run analysis/ });

    // jsdom não faz layout, então a garantia verificável é a regra de quebra:
    // a linha empilha por padrão e só vira linha a partir de `sm`, e o grupo de
    // controles pode quebrar em vez de ser empurrado para fora da viewport.
    const row = select.closest(".flex-col");
    expect(row).not.toBeNull();
    expect(row!.className).toContain("sm:flex-row");
    expect(row!.contains(button)).toBe(true);

    const controls = select.parentElement!;
    expect(controls.className).toContain("flex-wrap");
    expect(controls.className).not.toMatch(/(^|\s)shrink-0(\s|$)/);
    expect(select.className).toContain("max-w-full");
  });

  it("distinguishes two runs of the same benchmark in the case select", async () => {
    render(<SensitivityPage />);
    const select = (await screen.findByLabelText("Sensitivity case")) as HTMLSelectElement;

    await waitFor(() => expect(select.options.length).toBe(3));
    const labels = Array.from(select.options).map((option) => option.textContent ?? "");
    expect(labels[0]).toBe("Reference Terzaghi case");
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels[1]).toContain("Tet10");
    expect(labels[2]).toContain("Tet4");
    expect(labels.join(" ")).not.toContain("ghi-tet4");
  });
});
