import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

import { DashboardCards } from "@/app/dashboard/dashboard-cards";
import type { Simulation } from "@/types/simulation";

/**
 * Regressão do defeito "zero fabricado" nos cartões do dashboard.
 *
 * Antes, os contadores nasciam de `simulations?.length ?? 0`. Quando a API
 * caía, o TanStack Query devolvia `data: undefined` com `error` preenchido, e
 * `undefined?.length ?? 0` dava **0** — o painel afirmava, com a mesma
 * tipografia de um número medido, que existem zero simulações. Isso é coisa
 * diferente de "não sei quantas existem", e é exatamente o que a Restrição 2
 * do projeto proíbe: ausência de dado é travessão, nunca zero.
 *
 * O travessão já era desenhado para `Tempo Médio`, que sempre foi
 * `number | null`. O defeito estava só nos dois contadores.
 */

vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getSimulations: vi.fn(),
  },
}));

import { apiClient } from "@/lib/api-client";

const SIMS: Simulation[] = [
  {
    id: "s1",
    name: "Terzaghi tet4",
    status: "completed",
    started_at: "2026-09-01T10:00:00Z",
    completed_at: "2026-09-01T10:04:00Z",
  } as Simulation,
  {
    id: "s2",
    name: "Mandel hex8",
    status: "running",
  } as Simulation,
];

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

describe("DashboardCards — dado honesto quando a API falha", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("mostra travessão, e nunca zero, quando a busca falha", async () => {
    vi.mocked(apiClient.getSimulations).mockRejectedValue(
      new Error("503 Service Unavailable"),
    );

    renderWithClient(<DashboardCards />);

    // Os três cartões têm de convergir para travessão.
    await waitFor(() => {
      expect(screen.getAllByText("—")).toHaveLength(3);
    });

    // E o ponto central: nenhum "0" desenhado como se fosse medição. Um "0"
    // aqui passaria despercebido numa revisão de className — só o texto
    // renderizado distingue "medi zero" de "não sei".
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("mostra os números reais quando a busca dá certo — controle", async () => {
    // Caso de controle: sem ele, um componente que sempre desenha travessão
    // passaria no teste acima e ninguém notaria.
    vi.mocked(apiClient.getSimulations).mockResolvedValue(SIMS);

    renderWithClient(<DashboardCards />);

    // As três asserções vão juntas dentro do `waitFor` porque o `AnimatedValue`
    // interpola de 0 até o valor: fora dele, o teste lê um quadro intermediário
    // e falha de forma intermitente. Medido: os contadores assentavam antes da
    // média, e a média era lida como "3 min" a caminho de "4 min".
    await waitFor(() => {
      expect(screen.getByText("2")).toBeInTheDocument(); // total
      expect(screen.getByText("1")).toBeInTheDocument(); // concluídas
      expect(screen.getByText("4 min")).toBeInTheDocument(); // tempo médio
    });
  });

  it("distingue lista vazia de falha: zero real é zero, e é honesto", async () => {
    // A ausência de dado vira travessão; a PRESENÇA de dado dizendo "nenhuma
    // simulação" é uma medição legítima e tem de continuar aparecendo como 0.
    vi.mocked(apiClient.getSimulations).mockResolvedValue([]);

    renderWithClient(<DashboardCards />);

    await waitFor(() => {
      expect(screen.getAllByText("0")).toHaveLength(2); // total e concluídas
    });
    // Tempo médio segue travessão: não há simulação concluída para promediar.
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
