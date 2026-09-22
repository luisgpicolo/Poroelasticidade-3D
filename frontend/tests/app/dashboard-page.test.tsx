/**
 * Hidratação do /dashboard.
 *
 * O cabeçalho chamava `formatDate(new Date())` no corpo do componente. Esta
 * rota é pré-renderizada, então o HTML servido carregava a data do BUILD
 * ("2026-09-08 · Tuesday" no dia em que a auditoria rodou) enquanto o cliente
 * desenhava a data de hoje: React error #418 (hydration mismatch) em toda
 * carga da página, visível no console de qualquer visitante.
 *
 * Contrato: no servidor não há data — ausência é travessão; a data aparece
 * depois que o efeito roda, no navegador.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-stage-intent", () => ({ useStageIntent: () => {} }));
vi.mock("@/app/dashboard/dashboard-cards", () => ({ DashboardCards: () => <div /> }));
vi.mock("@/app/dashboard/recent-simulations", () => ({ RecentSimulations: () => <div /> }));
vi.mock("@/app/dashboard/system-status", () => ({ SystemStatus: () => <div /> }));

import DashboardPage from "@/app/dashboard/page";

const ISO_DATE = /\d{4}-\d{2}-\d{2}/;

describe("dashboard header date", () => {
  it("renders no date on the server, so the markup cannot disagree with the browser", () => {
    const markup = renderToStaticMarkup(<DashboardPage />);

    expect(markup).not.toMatch(ISO_DATE);
    expect(markup).toContain("—");
  });

  it("shows today's date in the browser, after mount", async () => {
    render(<DashboardPage />);

    await waitFor(() => expect(screen.getByText(ISO_DATE)).toBeInTheDocument());
  });

  it("says what the metric cards actually count", () => {
    render(<DashboardPage />);

    expect(
      screen.getByText(/Counts the built-in reference examples and the runs saved in this browser\./),
    ).toBeInTheDocument();
  });
});
