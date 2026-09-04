/**
 * O PRIMEIRO HTML do herói — o que o servidor manda, antes de hidratar.
 *
 * Defeito C4 da re-revisão: as sobreposições do herói eram escondidas com
 * `inert` + `aria-hidden`. Os dois fazem o serviço certo (tiram o CTA e a seta
 * do tab order e da árvore de acessibilidade enquanto a coreografia corre), mas
 * `inert` é ATRIBUTO: ele sai do servidor, vale até a hidratação, e atributo
 * nenhum obedece media query. Com `prefers-reduced-motion` o CTA entrava OPACO
 * — `motion-reduce:opacity-100` é CSS e vale desde o primeiro pixel — e mesmo
 * assim não recebia clique nem foco até o JavaScript assumir. Um botão que se
 * vê e não responde é pior que um botão que não se vê.
 *
 * `renderToStaticMarkup` é exatamente o que o servidor produz, sem efeito
 * nenhum: é a única forma de afirmar isso por teste (o mesmo argumento e o
 * mesmo instrumento de `control-room.test.tsx`).
 */

import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

/* Mock de react-three-fiber/drei — o padrão de referência do repositório. Sem
 * WebGL o herói renderiza as sobreposições em HTML, que é o que este arquivo
 * testa. */
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="three-canvas">{children}</div>
  ),
  useThree: () => ({ camera: { position: { set: vi.fn() }, lookAt: vi.fn() } }),
  useFrame: vi.fn(),
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: () => null,
  Environment: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Lightformer: () => null,
}));

import { ReservoirHero } from "@/components/hero/reservoir-hero";

describe("HTML de servidor do herói — o CTA com movimento reduzido", () => {
  const html = renderToStaticMarkup(<ReservoirHero />);

  it("o CTA existe, é um link focável, e nenhum ancestral dele é `inert`", () => {
    // `matchMedia` não existe no servidor, então este HTML é o mesmo para quem
    // pediu movimento reduzido e para quem não pediu. Quem diferencia os dois é
    // o CSS — e é por isso que o esconderijo tem de ser CSS.
    expect(html).toContain('href="/dashboard"');
    const cta = html.match(/<a[^>]*href="\/dashboard"[^>]*>/)?.[0];
    expect(cta).toBeDefined();
    // Âncora com `href` é focável por si; nada aqui a tira do tab order.
    expect(cta).not.toContain("tabindex");
    expect(cta).not.toContain("inert");

    // E o ponto do C4: `inert` não aparece em NENHUM ancestral, porque não
    // aparece em lugar nenhum da marcação do herói.
    expect(html).not.toMatch(/\binert\b/);

    // O involucro das sobreposições — o único ancestral do CTA que escondia
    // alguma coisa — também não carrega mais `aria-hidden`. O `aria-hidden` que
    // sobra no HTML é o do ícone decorativo dentro da seta, que é o certo.
    const involucro = html.match(
      /<div[^>]*data-testid="hero-overlays"[^>]*>/,
    )?.[0];
    expect(involucro).toBeDefined();
    expect(involucro).not.toContain("aria-hidden");
    expect(involucro).not.toMatch(/\binert\b/);
  });

  it("o esconderijo é `visibility`, e ele abre sozinho com movimento reduzido", () => {
    const sobreposicoes = html.match(
      /<div[^>]*data-testid="hero-overlays"[^>]*>/,
    )?.[0];
    expect(sobreposicoes).toBeDefined();
    // Escondido enquanto a coreografia corre...
    expect(sobreposicoes).toContain("invisible");
    // ...mas a media query reabre, sem depender de JavaScript nenhum.
    expect(sobreposicoes).toContain("motion-reduce:visible");
    // O par de opacidade continua onde estava.
    expect(sobreposicoes).toContain("opacity-0");
    expect(sobreposicoes).toContain("motion-reduce:opacity-100");
  });

  it("contraexemplo: `inert` teria vencido a media query, `visibility` não vence", () => {
    // A regressão que isto tranca é a volta do atributo. Se alguém reintroduzir
    // `inert={!finalizado}`, o primeiro `expect` acima cai — e este caso explica
    // por quê, sem depender de o leitor lembrar do C4.
    const comInert = renderToStaticMarkup(
      <div inert className="invisible motion-reduce:visible">
        <a href="/dashboard">Entrar na plataforma</a>
      </div>,
    );
    expect(comInert).toMatch(/\binert\b/);
    // A media query está na classe, mas o atributo continua ali do lado dela:
    // é essa convivência que produzia o botão visível e morto.
    expect(comInert).toContain("motion-reduce:visible");
  });
});
