// frontend/tests/components/mode-surface.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

import { ModeSurface } from "@/components/layout/mode-surface";

// `css: false` no vitest.config.ts não processa Tailwind — as asserções são
// sobre as classes `pointer-events-*`, não sobre o estilo computado.
describe("ModeSurface", () => {
  // Regressão (Task 8c): o invólucro de cromo do `ControlRoom` é
  // `pointer-events-none`, e `pointer-events` é herdado — então uma rota
  // `transparent` nascia inteira sem ponteiro. Com o palco ocioso não há nada
  // por baixo para alcançar, e a superfície devolve o ponteiro à rota.
  it("transparent com palco ocioso: a rota recebe o ponteiro sem precisar pedir", () => {
    render(
      <ModeSurface surface="transparent" specimen="none">
        <div className="h-full overflow-y-auto">
          <button type="button">ação</button>
        </div>
      </ModeSurface>,
    );
    const btn = screen.getByRole("button", { name: /ação/i });
    expect(btn.closest(".pointer-events-auto")).not.toBeNull();
  });

  it("transparent com palco ocioso: o invólucro não gera caixa (display: contents) — nada de layout novo", () => {
    render(
      <ModeSurface surface="transparent" specimen="none">
        <button type="button">ação</button>
      </ModeSurface>,
    );
    const wrapper = screen.getByTestId("mode-surface-pointer");
    // `contents` = nenhuma caixa gerada: não muda layout nem vira bloco de
    // contenção para os `absolute` da rota — só devolve o ponteiro.
    expect(wrapper).toHaveClass("contents");
    expect(wrapper).toHaveClass("pointer-events-auto");
    expect(wrapper.firstElementChild?.tagName).toBe("BUTTON");
  });

  it("transparent com corpo de prova: nenhum wrapper — as áreas vazias entregam o clique ao palco", () => {
    const { container } = render(
      <ModeSurface surface="transparent" specimen="current">
        <div className="relative h-full w-full">
          <div className="pointer-events-auto absolute top-4 left-4">
            <button type="button">painel flutuante</button>
          </div>
        </div>
      </ModeSurface>,
    );
    // `children` renderizado direto: a raiz cheia da rota NÃO recaptura o
    // ponteiro (senão o `<canvas>` do palco volta a ficar inalcançável).
    const routeRoot = container.firstElementChild;
    expect(routeRoot?.className).toBe("relative h-full w-full");
    expect(routeRoot?.closest(".pointer-events-auto")).toBeNull();
    // Só onde a rota desenha o ponteiro volta.
    const btn = screen.getByRole("button", { name: /painel flutuante/i });
    expect(btn.closest(".pointer-events-auto")).not.toBeNull();
  });

  it("glass-dock: o invólucro deixa o ponteiro atravessar, só o painel de vidro captura", () => {
    render(
      <ModeSurface surface="glass-dock" specimen="current">
        <button type="button">ação do dock</button>
      </ModeSurface>,
    );
    const btn = screen.getByRole("button", { name: /ação do dock/i });
    // container[data-testid] não existe aqui; sobe até achar o wrapper com
    // `pointer-events-none` (o invólucro `absolute inset-x-0 bottom-0`).
    const wrapper = btn.closest(".pointer-events-none");
    expect(wrapper).not.toBeNull();
    expect(btn.closest(".pointer-events-auto")).not.toBeNull();
    // O painel de vidro (`pointer-events-auto`) tem que estar DENTRO do
    // invólucro (`pointer-events-none`) — não como irmão solto.
    expect(wrapper).toContainElement(btn.closest(".pointer-events-auto"));
  });

  it("glass-full: mesmo padrão do glass-dock — invólucro passa, painel de vidro captura", () => {
    render(
      <ModeSurface surface="glass-full" specimen="none">
        <button type="button">ação cheia</button>
      </ModeSurface>,
    );
    const btn = screen.getByRole("button", { name: /ação cheia/i });
    const wrapper = btn.closest(".pointer-events-none");
    expect(wrapper).not.toBeNull();
    expect(btn.closest(".pointer-events-auto")).not.toBeNull();
    expect(wrapper).toContainElement(btn.closest(".pointer-events-auto"));
  });
});
