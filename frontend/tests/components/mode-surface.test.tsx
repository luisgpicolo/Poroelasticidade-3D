// frontend/tests/components/mode-surface.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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

  it("glass-full não ganha controles de dock — quem tem três tamanhos é o dock", () => {
    render(
      <ModeSurface surface="glass-full" specimen="none">
        <span>conteúdo</span>
      </ModeSurface>,
    );
    expect(screen.queryByRole("button", { name: /fechar o painel/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /expandir o painel/i })).toBeNull();
  });
});

/**
 * O dock desenha SOBRE o campo 3D permanente — isso é o desenho do produto
 * (DESIGN.md §1), não defeito. O defeito era não haver como sair de baixo dele
 * nem como lê-lo inteiro: sem fechar e sem expandir, a janela flutuante parece
 * quebrada. Estes testes prendem os três tamanhos e seus controles.
 */
describe("ModeSurface · dock com três tamanhos", () => {
  const dock = (conteudo = "conteúdo da bancada") => (
    <ModeSurface surface="glass-dock" specimen="current">
      <span>{conteudo}</span>
    </ModeSurface>
  );

  const btnFechar = () => screen.getByRole("button", { name: /fechar o painel/i });
  const btnExpandir = () => screen.getByRole("button", { name: /expandir o painel/i });
  const btnRestaurar = () => screen.getByRole("button", { name: /restaurar o painel/i });
  const puxador = () => screen.getByRole("button", { name: /mostrar o painel/i });

  it("os dois controles existem, são rotulados e têm alvo de 36px", () => {
    render(dock());
    for (const b of [btnFechar(), btnExpandir()]) {
      expect(b).toHaveAttribute("aria-label");
      expect(b).toHaveAttribute("aria-controls", "mode-surface-dock");
      // 36px = `h-9 w-9`; o CSS não é processado no vitest (css: false), então
      // a régua aqui é a classe que produz a medida.
      expect(b.className).toMatch(/\bh-9\b/);
      expect(b.className).toMatch(/\bw-9\b/);
    }
    expect(btnFechar()).toHaveAttribute("aria-expanded", "true");
    expect(btnExpandir()).toHaveAttribute("aria-pressed", "false");
  });

  it("fechar recolhe o painel e deixa uma alça — o painel não some sem volta", () => {
    render(dock());
    expect(screen.getByText("conteúdo da bancada")).toBeInTheDocument();

    fireEvent.click(btnFechar());

    expect(screen.queryByText("conteúdo da bancada")).toBeNull();
    expect(puxador()).toHaveAttribute("aria-expanded", "false");
    // Recolhido, o painel não está no DOM: `aria-controls` aqui seria uma
    // referência quebrada, então o puxador se anuncia só pelo `aria-expanded`.
    expect(puxador()).not.toHaveAttribute("aria-controls");
    expect(puxador().className).toMatch(/\bh-9\b/);

    fireEvent.click(puxador());
    expect(screen.getByText("conteúdo da bancada")).toBeInTheDocument();
  });

  it("expandir troca a ancoragem de rodapé por área inteira, sem animar altura", () => {
    render(dock());
    const painel = document.getElementById("mode-surface-dock");
    expect(painel).not.toBeNull();
    expect(painel?.className).toMatch(/max-h-\[72vh\]/);
    const involucroNormal = painel?.closest(".pointer-events-none");
    expect(involucroNormal?.className).toMatch(/bottom-0/);

    fireEvent.click(btnExpandir());

    const expandido = document.getElementById("mode-surface-dock");
    expect(expandido?.className).not.toMatch(/max-h-\[72vh\]/);
    expect(expandido?.className).toMatch(/flex-1/);
    expect(expandido?.closest(".pointer-events-none")?.className).toMatch(/inset-0/);
    expect(btnRestaurar()).toHaveAttribute("aria-pressed", "true");
    // Movimento só por opacity/transform (DESIGN.md §6.5): nada de height.
    expect(expandido?.className).toMatch(/animate-\[slide-up_/);
    expect(expandido?.className).not.toMatch(/transition-\[?(height|max-height)/);
  });

  it("Esc devolve o painel expandido ao tamanho normal", () => {
    render(dock());
    fireEvent.click(btnExpandir());
    expect(document.getElementById("mode-surface-dock")?.className).toMatch(/flex-1/);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(document.getElementById("mode-surface-dock")?.className).toMatch(/max-h-\[72vh\]/);
    expect(btnExpandir()).toHaveAttribute("aria-pressed", "false");
  });

  it("Esc no tamanho normal não recolhe nada — esse Esc é da rota", () => {
    render(dock());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByText("conteúdo da bancada")).toBeInTheDocument();
    expect(btnFechar()).toBeInTheDocument();
  });

  it("recolhido, o invólucro segue deixando o clique chegar ao palco", () => {
    render(dock());
    fireEvent.click(btnFechar());
    const alca = puxador();
    expect(alca.closest(".pointer-events-none")).not.toBeNull();
    expect(alca.className).toMatch(/pointer-events-auto/);
  });
});
