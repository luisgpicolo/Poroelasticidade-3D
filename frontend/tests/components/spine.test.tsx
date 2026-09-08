// frontend/tests/components/spine.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { Spine } from "@/components/layout/spine";

it("exposes the project report as a labelled Info destination", () => {
  render(<Spine />);
  const link = screen.getByRole("link", { name: "Info", exact: true });
  expect(link).toHaveAttribute("href", "/info");
  expect(link).toHaveTextContent("Info");
});

/**
 * Geometria medida da espinha, que é o que decide se o indicador do modo ativo
 * respeita o ícone (o CSS não é processado no vitest — `css: false` —, então a
 * régua destes testes é a classe que produz a medida):
 *
 * · `--spine-width` = 46px, menos 1px de `border-r` → 45px de conteúdo;
 * · ícone de 18px centrado → a caixa dele começa em x = (45 − 18) / 2 = 13,5px.
 *
 * A barra de modo ativo nasce em x = 0. Logo, largura + raio do brilho tem de
 * caber nesses 13,5px, senão o brilho pinta por cima do ícone — e pinta mesmo:
 * o indicador é `absolute` e o `<svg>` é estático, então ele fica POR CIMA na
 * ordem de pintura. Era o defeito: `w-0.5` (2px) + `0 0 10px` chegava a x = 12px.
 */
const ICONE_X = 13.5;

function medidasDoIndicador(cls: string): { largura: number; brilho: number } {
  const larguraArbitraria = /\bw-\[(\d+(?:\.\d+)?)px\]/.exec(cls);
  const larguraEscala = /\bw-(\d+(?:\.\d+)?)\b/.exec(cls);
  const largura = larguraArbitraria
    ? Number(larguraArbitraria[1])
    : larguraEscala
      ? Number(larguraEscala[1]) * 4
      : Number.NaN;
  const brilhoMatch = /shadow-\[0_0_(\d+(?:\.\d+)?)px/.exec(cls);
  return { largura, brilho: brilhoMatch ? Number(brilhoMatch[1]) : 0 };
}

describe("Spine — indicador do modo ativo", () => {
  it("marca o modo atual com aria-current e uma barra própria", () => {
    render(<Spine />);
    const ativo = screen.getByRole("link", { name: "Dashboard" });
    expect(ativo).toHaveAttribute("aria-current", "page");
    expect(ativo.querySelector("span[aria-hidden='true']")).not.toBeNull();
  });

  it("o brilho da barra não alcança a caixa do ícone (13,5px)", () => {
    render(<Spine />);
    const ativo = screen.getByRole("link", { name: "Dashboard" });
    const barra = ativo.querySelector("span[aria-hidden='true']");
    expect(barra).not.toBeNull();

    const { largura, brilho } = medidasDoIndicador(barra?.className ?? "");
    expect(Number.isNaN(largura)).toBe(false);
    // A caixa de pintura de um `box-shadow` vai até `largura + raio` a partir
    // do x=0 da barra. Ela tem de terminar antes do ícone, com folga.
    expect(largura + brilho).toBeLessThan(ICONE_X);
  });

  it("o item ativo continua óbvio sem depender do brilho", () => {
    render(<Spine />);
    const ativo = screen.getByRole("link", { name: "Dashboard" });
    // Slot aceso (pinta ATRÁS do ícone) + ícone em texto primário + a barra.
    expect(ativo.className).toMatch(/bg-accent-subtle/);
    expect(ativo.className).toMatch(/text-primary/);
    expect(ativo.querySelector("span[aria-hidden='true']")?.className).toMatch(/bg-accent/);
  });

  it("a marca do topo é a silhueta de Volve, em 18px", () => {
    // O hexágono de contorno saiu: era desenho genérico num produto onde nada
    // é desenhado sem dado por trás. A marca agora é a silhueta real do campo
    // (`components/ui/mark.tsx`), extrudada em três camadas, no mesmo 18px dos
    // ícones de modo — a coluna só lê como coluna se todos medirem igual.
    const { container } = render(<Spine />);
    const marca = container.querySelector('[data-testid="mark"]');
    expect(marca).not.toBeNull();
    expect(marca?.getAttribute("width")).toBe("18");
    expect(marca?.getAttribute("height")).toBe("18");
    expect(marca?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll('[data-testid="mark"] path')).toHaveLength(3);
  });

  it("os modos inativos não desenham barra nem acendem o slot", () => {
    render(<Spine />);
    const inativo = screen.getByRole("link", { name: "Sensitivity" });
    expect(inativo).not.toHaveAttribute("aria-current");
    expect(inativo.querySelector("span[aria-hidden='true']")).toBeNull();
    expect(inativo.className).not.toMatch(/bg-accent-subtle/);
  });

  it("o foco de teclado continua visível — inclusive no item já ativo", () => {
    render(<Spine />);
    for (const nome of ["Dashboard", "Sensitivity"]) {
      const link = screen.getByRole("link", { name: nome });
      // O ativo já é `text-primary`: um foco que só mudasse cor de texto seria
      // invisível nele. O anel de `outline` vale para os dois casos.
      expect(link.className).toMatch(/focus-visible:outline-\[color:var\(--accent-primary\)\]/);
      expect(link.className).toMatch(/focus-visible:outline-2/);
    }
  });
});
