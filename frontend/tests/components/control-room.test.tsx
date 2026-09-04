// frontend/tests/components/control-room.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/stage/field-stage", () => ({
  FieldStage: () => <div data-testid="field-stage" />,
}));
// `ControlRoom` compõe o `CommandPalette` já existente
// (`@/components/command-palette`, 724 linhas). Ele chama, incondicionalmente,
// `useSidebar()` de `@/app/providers` (o context real só existe dentro de
// `<Providers>`, que carrega WebSocket/notificações — peso desnecessário para
// um teste de shell) e `useSimulations()` de `@/hooks/use-simulation` (via
// `@tanstack/react-query`, que sem um `QueryClientProvider` ancestral lança
// "No QueryClient set" já no primeiro render). Mockar os dois hooks no mesmo
// espírito dos mocks acima — sem isso a suíte inteira falha com essas duas
// exceções, não com falhas de asserção (verificado rodando o teste).
vi.mock("@/app/providers", () => ({
  useSidebar: () => ({ isCollapsed: false, toggle: vi.fn() }),
}));
vi.mock("@/hooks/use-simulation", () => ({
  useSimulations: () => ({ data: [] }),
}));

import { useStageStore } from "@/lib/stores/stage";
import { ControlRoom } from "@/components/layout/control-room";

const initial = useStageStore.getState();

describe("ControlRoom", () => {
  beforeEach(() => useStageStore.setState(initial, true));

  it("monta o palco, a espinha e a barra de comando", () => {
    render(<ControlRoom><div>modo</div></ControlRoom>);
    expect(screen.getByTestId("field-stage")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /modos/i })).toBeInTheDocument();
    expect(screen.getByRole("search")).toBeInTheDocument();
  });

  it("a espinha tem a largura do token", () => {
    render(<ControlRoom><div>modo</div></ControlRoom>);
    const nav = screen.getByRole("navigation", { name: /modos/i });
    expect(nav.style.width).toBe("var(--spine-width)");
  });

  it("o trilho de tempo é um slider acessível", () => {
    useStageStore.getState().setTotalSteps(100);
    useStageStore.getState().setTimestep(50);
    render(<ControlRoom><div>modo</div></ControlRoom>);
    const slider = screen.getByRole("slider", { name: /passo/i });
    expect(slider).toHaveAttribute("aria-valuenow", "50");
    expect(slider).toHaveAttribute("aria-valuemax", "100");
    expect(slider).toHaveAttribute("aria-valuetext");
  });

  it("esconde o HUD quando a rota pede hud none", () => {
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "glass-full",
    });
    render(<ControlRoom><div>modo</div></ControlRoom>);
    expect(screen.queryByTestId("hud-channels")).not.toBeInTheDocument();
  });

  it("renderiza o conteúdo da rota", () => {
    render(<ControlRoom><div>conteúdo do modo</div></ControlRoom>);
    expect(screen.getByText("conteúdo do modo")).toBeInTheDocument();
  });

  // Regressão: o invólucro de cromo (`absolute inset-0`, z30) cobria a tela
  // inteira com `pointer-events: auto` implícito, então nenhum arrasto
  // chegava ao `<canvas>` do `FieldStage` por baixo (z0) — nem nas áreas
  // vazias entre espinha/telemetria/trilho, onde o usuário gira o palco 3D.
  // `css: false` no vitest não processa Tailwind, então a asserção é sobre
  // as classes `pointer-events-*`, não sobre o estilo computado.
  it("o cromo deixa o ponteiro atravessar; espinha, telemetria e trilho de tempo continuam capturando", () => {
    const { container } = render(<ControlRoom><div>modo</div></ControlRoom>);

    const chrome = container.querySelector('[style*="z-index: 30"]');
    expect(chrome).not.toBeNull();
    expect(chrome).toHaveClass("pointer-events-none");

    const nav = screen.getByRole("navigation", { name: /modos/i });
    const search = screen.getByRole("search");
    const slider = screen.getByRole("slider", { name: /passo/i });

    expect(nav.closest(".pointer-events-auto")).not.toBeNull();
    expect(search.closest(".pointer-events-auto")).not.toBeNull();
    expect(slider.closest(".pointer-events-auto")).not.toBeNull();

    // E os dois continuam dentro do invólucro de cromo (não vazaram pra
    // fora da árvore que o `ControlRoom` monta).
    expect(chrome).toContainElement(nav);
    expect(chrome).toContainElement(search);
    expect(chrome).toContainElement(slider);
  });
});
