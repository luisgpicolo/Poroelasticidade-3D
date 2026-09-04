// frontend/tests/components/mode-surface.test.tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

import { ModeSurface } from "@/components/layout/mode-surface";

// `css: false` no vitest.config.ts não processa Tailwind — as asserções são
// sobre as classes `pointer-events-*`, não sobre o estilo computado.
describe("ModeSurface", () => {
  it("transparent: não pinta wrapper — o conteúdo é dono do próprio espaço (e do próprio pointer-events)", () => {
    const { container } = render(
      <ModeSurface surface="transparent">
        <button type="button">ação</button>
      </ModeSurface>,
    );
    // Nenhum `<div>` extra: `children` é renderizado diretamente.
    expect(container.firstElementChild?.tagName).toBe("BUTTON");
  });

  it("glass-dock: o invólucro deixa o ponteiro atravessar, só o painel de vidro captura", () => {
    render(
      <ModeSurface surface="glass-dock">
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
      <ModeSurface surface="glass-full">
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
