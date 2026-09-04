import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";

import { FieldSelector } from "@/components/hero/field-selector";
import { HERO_FIELDS, type HeroFieldId } from "@/components/hero/fields";

/**
 * O seletor à direita da abertura.
 *
 * Ele é montado direto, sem o `<Canvas>`: three.js e R3F não sobem em jsdom, e
 * o que precisa ser garantido aqui é o contrato de teclado e de rótulo — não o
 * desenho da malha, que tem os testes dele em `hero-fields.test.ts`.
 */

function Palco({ inicial = "volve" as HeroFieldId }) {
  const [value, setValue] = useState<HeroFieldId>(inicial);
  return (
    <FieldSelector
      value={value}
      onChange={setValue}
      onZoomIn={() => {}}
      onZoomOut={() => {}}
      canZoomIn
      canZoomOut
    />
  );
}

describe("seletor de campo do herói", () => {
  it("é um grupo de rádio rotulado, com os cinco campos reais", () => {
    render(<Palco />);
    const grupo = screen.getByRole("radiogroup", { name: /campo em cena/i });
    const opcoes = screen.getAllByRole("radio");
    expect(opcoes).toHaveLength(HERO_FIELDS.length);
    for (const campo of HERO_FIELDS) {
      expect(screen.getByRole("radio", { name: campo.name })).toBeInTheDocument();
    }
    expect(grupo).toContainElement(opcoes[0]);
  });

  it("marca só o campo em cena", () => {
    render(<Palco />);
    const marcados = screen
      .getAllByRole("radio")
      .filter((b) => b.getAttribute("aria-checked") === "true");
    expect(marcados).toHaveLength(1);
    expect(marcados[0]).toHaveAccessibleName(HERO_FIELDS[0].name);
  });

  it("o grupo tem UMA parada de tabulação, e ela é a opção marcada", () => {
    // Cinco botões independentes poriam cinco paradas na ordem de tabulação
    // para escolher uma coisa só. A tabulação móvel é o padrão correto.
    render(<Palco />);
    const tabulaveis = screen
      .getAllByRole("radio")
      .filter((b) => b.getAttribute("tabindex") === "0");
    expect(tabulaveis).toHaveLength(1);
    expect(tabulaveis[0]).toHaveAttribute("aria-checked", "true");
  });

  it("clicar troca o campo", () => {
    render(<Palco />);
    fireEvent.click(screen.getByRole("radio", { name: HERO_FIELDS[2].name }));
    expect(screen.getByRole("radio", { name: HERO_FIELDS[2].name })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("radio", { name: HERO_FIELDS[0].name })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("as setas andam pela lista, dão a volta, e levam o foco junto", () => {
    render(<Palco />);
    const primeiro = screen.getByRole("radio", { name: HERO_FIELDS[0].name });
    primeiro.focus();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowDown" });
    const segundo = screen.getByRole("radio", { name: HERO_FIELDS[1].name });
    expect(segundo).toHaveAttribute("aria-checked", "true");
    // Mover a seleção sem mover o foco deixaria o leitor de tela anunciando a
    // opção antiga — por isso o foco é parte da asserção, não um detalhe.
    expect(segundo).toHaveFocus();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowUp" });
    const ultimo = screen.getByRole("radio", {
      name: HERO_FIELDS[HERO_FIELDS.length - 1].name,
    });
    expect(ultimo).toHaveAttribute("aria-checked", "true");
    expect(ultimo).toHaveFocus();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Home" });
    expect(screen.getByRole("radio", { name: HERO_FIELDS[0].name })).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "End" });
    expect(ultimo).toHaveFocus();
  });

  it("os botões de zoom têm rótulo e chamam os manipuladores", () => {
    const maisPerto = vi.fn();
    const maisLonge = vi.fn();
    render(
      <FieldSelector
        value="volve"
        onChange={() => {}}
        onZoomIn={maisPerto}
        onZoomOut={maisLonge}
        canZoomIn
        canZoomOut
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /aproximar/i }));
    fireEvent.click(screen.getByRole("button", { name: /afastar/i }));
    expect(maisPerto).toHaveBeenCalledTimes(1);
    expect(maisLonge).toHaveBeenCalledTimes(1);
  });

  it("nos extremos da dolly o botão fica desabilitado, não inerte-mentiroso", () => {
    const maisPerto = vi.fn();
    render(
      <FieldSelector
        value="volve"
        onChange={() => {}}
        onZoomIn={maisPerto}
        onZoomOut={() => {}}
        canZoomIn={false}
        canZoomOut
      />,
    );
    const botao = screen.getByRole("button", { name: /aproximar/i });
    expect(botao).toBeDisabled();
    fireEvent.click(botao);
    expect(maisPerto).not.toHaveBeenCalled();

    // Controle: o outro continua vivo — um `disabled` colado nos dois passaria
    // na asserção acima sem que os limites estivessem sendo respeitados.
    expect(screen.getByRole("button", { name: /afastar/i })).toBeEnabled();
  });

  it("todo alvo clicável tem pelo menos 44 px de altura", () => {
    // `css: false` no vitest: a asserção é sobre a classe do token de alvo,
    // que é a fonte do valor (DESIGN.md §6.6).
    render(<Palco />);
    for (const alvo of [...screen.getAllByRole("radio"), ...screen.getAllByRole("button")]) {
      expect(alvo.className).toContain("min-h-[44px]");
    }
  });

  it("o seletor recupera o ponteiro (a rota `/` é `transparent`)", () => {
    // O invólucro de cromo é `pointer-events-none`; sem `pointer-events-auto`
    // aqui o seletor nasceria morto ao mouse, como já aconteceu com a rota
    // inteira uma vez.
    const { container } = render(<Palco />);
    expect(container.querySelector(".pointer-events-auto")).not.toBeNull();
  });
});
