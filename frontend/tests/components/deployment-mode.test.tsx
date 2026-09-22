// frontend/tests/components/deployment-mode.test.tsx
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import React from "react";

import { DeploymentModeProvider, useDeploymentMode } from "@/components/deployment-mode";

/**
 * O defeito que estes testes prendem: `setMode` aplicava o modo pedido direto,
 * sem sondar nada. O clique manual contornava a detecção automática e a
 * interface passava a afirmar "FEniCSx (Docker Local)" com Docker nenhum do
 * outro lado — dado desonesto pela definição do DESIGN.md §5.
 */

function Sonda() {
  const { mode, setMode, refusal, probingMode, detecting, healthLatencyMs } = useDeploymentMode();
  return (
    <div>
      <span data-testid="mode">{mode}</span>
      <span data-testid="detecting">{String(detecting)}</span>
      <span data-testid="probing">{probingMode ?? "—"}</span>
      <span data-testid="refusal">{refusal?.reason ?? "—"}</span>
      <span data-testid="latencia">{healthLatencyMs ?? "—"}</span>
      <button type="button" onClick={() => setMode("local")}>ir para local</button>
      <button type="button" onClick={() => setMode("tunnel")}>ir para tunel</button>
    </div>
  );
}

const fetchMock = vi.fn();

/** Nenhum backend de pé: é o estado real da plataforma no ar. */
function nadaResponde() {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DeploymentModeProvider — troca de modo verificada", () => {
  it("sem Docker de pé, a detecção cai para nuvem e não inventa latência", async () => {
    nadaResponde();
    render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);

    await waitFor(() => expect(screen.getByTestId("detecting")).toHaveTextContent("false"));
    expect(screen.getByTestId("mode")).toHaveTextContent("cloud");
    // Fallback declarado, não medido: latência é ausência, e ausência é travessão.
    expect(screen.getByTestId("latencia")).toHaveTextContent("—");
  });

  it("clicar em 'local' sem Docker NÃO troca o modo — e a recusa diz o que fazer", async () => {
    nadaResponde();
    render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);
    await waitFor(() => expect(screen.getByTestId("detecting")).toHaveTextContent("false"));

    fireEvent.click(screen.getByRole("button", { name: /ir para local/i }));

    await waitFor(() => expect(screen.getByTestId("refusal")).not.toHaveTextContent("—"));
    // Ninguém fica preso: quem estava em nuvem continua em nuvem.
    expect(screen.getByTestId("mode")).toHaveTextContent("cloud");
    const motivo = screen.getByTestId("refusal").textContent ?? "";
    expect(motivo).toMatch(/external compute service/i);
    // A mensagem tem de dizer o conserto, não só que falhou.
    expect(motivo).toMatch(/API URL in Settings/i);
    expect(screen.getByTestId("probing")).toHaveTextContent("—");
  });

  it("com o backend de pé, a troca é aplicada com a latência realmente medida", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("http://localhost:8000")
        ? { ok: true, status: 200 }
        : Promise.reject(new TypeError("Failed to fetch")),
    );
    render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);

    await waitFor(() => expect(screen.getByTestId("detecting")).toHaveTextContent("false"));
    expect(screen.getByTestId("mode")).toHaveTextContent("cloud");
    fireEvent.click(screen.getByRole("button", { name: /ir para local/i }));
    await waitFor(() => expect(screen.getByTestId("mode")).toHaveTextContent("local"));
    expect(screen.getByTestId("latencia")).not.toHaveTextContent("—");
  });

  it("backend de pé mas doente (HTTP 503): recusa cita o status e manda ver os logs", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("http://localhost:8000")
        ? { ok: false, status: 503 }
        : Promise.reject(new TypeError("Failed to fetch")),
    );
    render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);
    await waitFor(() => expect(screen.getByTestId("detecting")).toHaveTextContent("false"));
    expect(screen.getByTestId("mode")).toHaveTextContent("cloud");

    fireEvent.click(screen.getByRole("button", { name: /ir para local/i }));

    await waitFor(() => expect(screen.getByTestId("refusal")).toHaveTextContent(/HTTP 503/));
    expect(screen.getByTestId("refusal").textContent ?? "").toMatch(/API URL in Settings and service health/i);
    expect(screen.getByTestId("mode")).toHaveTextContent("cloud");
  });

  it("túnel sem NEXT_PUBLIC_BACKEND_URL: recusa explica a variável sem sequer sondar", async () => {
    nadaResponde();
    render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);
    await waitFor(() => expect(screen.getByTestId("detecting")).toHaveTextContent("false"));
    const chamadasAntes = fetchMock.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: /ir para tunel/i }));

    await waitFor(() =>
      expect(screen.getByTestId("refusal")).toHaveTextContent(/NEXT_PUBLIC_BACKEND_URL/),
    );
    // Sem URL não há o que sondar: nenhuma requisição nova saiu.
    expect(fetchMock.mock.calls.length).toBe(chamadasAntes);
    expect(screen.getByTestId("mode")).toHaveTextContent("cloud");
  });
});

/**
 * Duas correções da revisão final:
 *
 * 1. a recusa do modo túnel citava o host do ngrok do desenvolvedor
 *    ("lael-…-torie.ngrok-free.dev") para qualquer visitante do site público;
 * 2. quando a preferência salva (External FEM) não respondia, a aplicação
 *    voltava para HOSTED em silêncio E sobrescrevia a preferência.
 */
describe("DeploymentModeProvider — o que a recusa pode dizer", () => {
  it("nunca revela o host do túnel do desenvolvedor", async () => {
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "https://lael-nonreductional-torie.ngrok-free.dev");
    nadaResponde();
    try {
      render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);
      await waitFor(() => expect(screen.getByTestId("detecting")).toHaveTextContent("false"));

      fireEvent.click(screen.getByRole("button", { name: /ir para tunel/i }));

      await waitFor(() => expect(screen.getByTestId("refusal")).not.toHaveTextContent("—"));
      const motivo = screen.getByTestId("refusal").textContent ?? "";
      expect(motivo).not.toMatch(/ngrok/i);
      expect(motivo).toMatch(/configured for this deployment/i);
      expect(motivo).toMatch(/Hosted analytical/i);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("diz que a preferência salva não respondeu — e a mantém para a próxima carga", async () => {
    localStorage.setItem("poro3d_deployment_mode", "local");
    nadaResponde();
    render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);

    await waitFor(() => expect(screen.getByTestId("detecting")).toHaveTextContent("false"));
    expect(screen.getByTestId("mode")).toHaveTextContent("cloud");
    const motivo = screen.getByTestId("refusal").textContent ?? "";
    expect(motivo).toMatch(/saved compute mode could not be used/i);
    expect(motivo).toMatch(/hosted analytical solver is running instead/i);
    // A escolha de quem a fez não é apagada por uma indisponibilidade.
    expect(localStorage.getItem("poro3d_deployment_mode")).toBe("local");
  });
});

it('uses the saved external API URL for probing and actionable failures', async () => {
  localStorage.setItem('poro3d-settings', JSON.stringify({ apiUrl: 'https://fem.example.test' }));
  nadaResponde();
  render(<DeploymentModeProvider><Sonda /></DeploymentModeProvider>);
  await waitFor(() => expect(screen.getByTestId('detecting')).toHaveTextContent('false'));
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('localhost:8000'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /ir para local/i }));
  await waitFor(() => expect(screen.getByTestId('refusal')).toHaveTextContent('fem.example.test'));
  expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('https://fem.example.test/'))).toBe(true);
});
