/**
 * Poll de status recusado pelo servidor.
 *
 * O laço de polling fazia `if (!res.ok) return;`: um 429 do limitador de taxa
 * (ou um 5xx) congelava a barra de progresso e NADA na tela dizia por quê — a
 * execução parecia travada enquanto o worker seguia rodando. Agora a recusa
 * vira uma linha de log, com o tempo de espera que o servidor pediu.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const state = vi.hoisted(() => ({
  statusResponses: [] as { status: number; headers?: Record<string, string>; body?: unknown }[],
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/solver" }));
vi.mock("@/components/deployment-mode", () => ({
  useDeploymentMode: () => ({
    mode: "local",
    backendUrl: "http://backend.test",
    detecting: false,
    probingMode: null,
    setMode: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));
vi.mock("@/hooks/use-simulation-progress", () => ({
  useSimulationProgress: () => ({ connectionState: "disconnected", isPolling: false }),
}));
vi.mock("@/components/ui/reservoir-preview", () => ({ ReservoirPreview: () => null }));
vi.mock("@/app/solver/config-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/solver/config-panel")>()),
  ReservoirSelection: () => null,
}));
vi.mock("@/app/solver/results-section", () => ({ ResultsSection: () => null }));
vi.mock("@/app/solver/status-readout", () => ({
  // O painel real desenha gráficos; aqui só o que o teste precisa ler.
  StatusReadout: ({ logLines }: { logLines: string[] }) => (
    <pre data-testid="solver-log">{logLines.join("\n")}</pre>
  ),
  formatSolverType: (type: string) => ({ label: type, tone: "warm" }),
}));
vi.mock("@/components/onboarding/guided-tour", () => ({
  GuidedTour: () => null,
  GuidedTourReplay: () => null,
}));

import SolverPage from "@/app/solver/page";

function solverFetch(url: unknown): Promise<Response> {
  const href = String(url);
  if (href.endsWith("/api/v1/solver/run")) {
    return Promise.resolve(
      new Response(JSON.stringify({ simulation_id: "fem-poll-1" }), { status: 200 }),
    );
  }
  if (href.includes("/api/v1/solver/status/")) {
    const next = state.statusResponses.shift() ?? {
      status: 200,
      body: { status: "running", progress: 5, step: 0, total_steps: 50 },
    };
    return Promise.resolve(
      new Response(JSON.stringify(next.body ?? { detail: "refused" }), {
        status: next.status,
        headers: next.headers,
      }),
    );
  }
  return Promise.resolve(new Response("{}", { status: 200 }));
}

vi.setConfig({ testTimeout: 30000 });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("poro3d_deployment_mode", "local");
  state.statusResponses = [];
  vi.stubGlobal("fetch", vi.fn(solverFetch));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function run() {
  render(<SolverPage />);
  fireEvent.click(screen.getByRole("button", { name: "Run Simulation" }));
  await screen.findByRole("button", { name: "Stop Simulation" });
}

describe("solver status polling — refused polls", () => {
  it("says the poll was rate-limited and repeats the server's Retry-After", async () => {
    state.statusResponses = [
      { status: 429, headers: { "Retry-After": "7" } },
      { status: 429, headers: { "Retry-After": "7" } },
    ];
    await run();

    const log = await screen.findByTestId("solver-log");
    await waitFor(() => expect(log.textContent).toMatch(/rate-limited \(HTTP 429\)/), {
      timeout: 10000,
    });
    expect(log.textContent).toContain("Retry in 7 s.");
    expect(log.textContent).toContain("the run keeps going");
    // A mesma recusa seguida não vira duas linhas iguais.
    expect(log.textContent!.match(/rate-limited/g)).toHaveLength(1);
  });

  it("reports a server error poll with its status code instead of freezing silently", async () => {
    state.statusResponses = [{ status: 503 }];
    await run();

    const log = await screen.findByTestId("solver-log");
    await waitFor(() => expect(log.textContent).toMatch(/Status poll failed \(HTTP 503\)/), {
      timeout: 10000,
    });
  });
});
