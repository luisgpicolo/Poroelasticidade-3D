// frontend/tests/components/control-room.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

// A rota entra por um sinalizador para que um caso possa trocá-la: o véu do
// cromo no primeiro HTML depende dela, e sem controle o teste não distingue
// "velado porque é a abertura" de "velado sempre".
const { rotaAtual } = vi.hoisted(() => ({ rotaAtual: { value: "/" } }));
vi.mock("next/navigation", () => ({
  usePathname: () => rotaAtual.value,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
// O palco é sondado, não montado (three.js de verdade não pertence a um teste
// de shell). O sinalizador deixa o mesmo mock lançar sob demanda — é assim que
// se prova a contenção da fronteira de erro do palco.
const { palcoLanca } = vi.hoisted(() => ({ palcoLanca: { value: false } }));
vi.mock("@/components/stage/field-stage", () => ({
  FieldStage: () => {
    if (palcoLanca.value) throw new Error("malha malformada");
    return <div data-testid="field-stage" />;
  },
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

import { renderToStaticMarkup } from "react-dom/server";
import { useStageStore } from "@/lib/stores/stage";
import { ControlRoom } from "@/components/layout/control-room";

const estadoInicial = useStageStore.getState();

describe("ControlRoom", () => {
  beforeEach(() => {
    useStageStore.setState(estadoInicial, true);
    palcoLanca.value = false;
  });

  it("monta o palco, a espinha e a barra de comando", () => {
    render(<ControlRoom><div>modo</div></ControlRoom>);
    expect(screen.getByTestId("field-stage")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /modes/i })).toBeInTheDocument();
    expect(screen.getByRole("search")).toBeInTheDocument();
  });

  it("a espinha tem a largura do token", () => {
    render(<ControlRoom><div>modo</div></ControlRoom>);
    const nav = screen.getByRole("navigation", { name: /modes/i });
    expect(nav.style.width).toBe("var(--spine-width)");
  });

  it("o trilho de tempo é um slider acessível", () => {
    useStageStore.getState().setTotalSteps(100);
    useStageStore.getState().setTimestep(50);
    render(<ControlRoom><div>modo</div></ControlRoom>);
    const slider = screen.getByRole("slider", { name: /simulation frame/i });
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

    const nav = screen.getByRole("navigation", { name: /modes/i });
    const search = screen.getByRole("search");
    const slider = screen.getByRole("slider", { name: /simulation frame/i });

    expect(nav.closest(".pointer-events-auto")).not.toBeNull();
    expect(search.closest(".pointer-events-auto")).not.toBeNull();
    expect(slider.closest(".pointer-events-auto")).not.toBeNull();

    // E os dois continuam dentro do invólucro de cromo (não vazaram pra
    // fora da árvore que o `ControlRoom` monta).
    expect(chrome).toContainElement(nav);
    expect(chrome).toContainElement(search);
    expect(chrome).toContainElement(slider);
  });

  /* ── Contrato da superfície `transparent` (Task 8c) ──────────────────
   * `pointer-events` é herdado, e o invólucro de cromo é `pointer-events-none`
   * de propósito. Só DUAS rotas declaram `surface: "transparent"` e elas
   * querem coisas opostas do ponteiro; os dois testes abaixo travam as duas.
   * Nada fazia cumprir esse contrato — foi assim que a rota inicial regrediu
   * de funcional para inteiramente morta ao mouse sem o gate piscar. */

  it("transparente sem corpo de prova (a rota inicial `/`): todo o conteúdo da rota recebe o ponteiro", () => {
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "transparent",
    });
    render(
      <ControlRoom>
        {/* mesma forma da rota `/`: um contêiner de rolagem com o herói 3D
            dentro e os controles do guia abaixo da dobra */}
        <div className="h-full overflow-y-auto bg-base">
          <div data-testid="heroi-canvas" />
          <a href="/dashboard">Entrar na plataforma</a>
          <button type="button">Como funciona</button>
        </div>
      </ControlRoom>,
    );

    // O defeito foi provado exatamente assim: `closest(".pointer-events-auto")`
    // devolvia `null` para todo alvo da rota.
    expect(screen.getByTestId("heroi-canvas").closest(".pointer-events-auto")).not.toBeNull();
    expect(
      screen.getByRole("link", { name: /entrar na plataforma/i }).closest(".pointer-events-auto"),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: /como funciona/i }).closest(".pointer-events-auto"),
    ).not.toBeNull();
  });

  it("transparente com corpo de prova (`/simulations/[id]`): áreas vazias continuam entregando o clique ao palco", () => {
    useStageStore.getState().applyIntent({
      specimen: "current", hud: "full", surface: "transparent",
    });
    render(
      <ControlRoom>
        {/* mesma forma da rota do viewer: raiz cheia e transparente, com
            painéis flutuantes que recapturam o ponteiro um a um */}
        <div data-testid="raiz-da-rota" className="relative h-full w-full">
          <div className="pointer-events-auto absolute top-4 left-4">
            <button type="button">Árvore</button>
          </div>
        </div>
      </ControlRoom>,
    );

    // A raiz cheia NÃO pode recapturar: é ela que deixa o giro do
    // `OrbitControls` chegar ao `<canvas>` nos vãos entre os painéis.
    expect(
      screen.getByTestId("raiz-da-rota").closest(".pointer-events-auto"),
    ).toBeNull();
    // E o painel que a rota desenha continua clicável.
    expect(
      screen.getByRole("button", { name: /árvore/i }).closest(".pointer-events-auto"),
    ).not.toBeNull();
  });

  /* ── Abertura cinematográfica ───────────────────────────────────────
   * O dono pediu: "nessa abertura NÃO deve aparecer a barra lateral com as
   * páginas, nem em cima o analítico/latência, nem a busca". `opacity: 0`
   * sozinho não cumpre isso — esconde do olho e deixa tudo tabulável. */

  it("na abertura, espinha, telemetria e trilho de tempo saem de cena e ficam `inert`", () => {
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "transparent", overture: "opening",
    });
    render(<ControlRoom><div>abertura</div></ControlRoom>);

    for (const saida of ["left", "up", "down"]) {
      const veu = screen.getByTestId(`chrome-veil-${saida}`);
      expect(veu).toHaveAttribute("inert");
      expect(veu).toHaveAttribute("aria-hidden", "true");
      expect(veu).toHaveClass("opacity-0");
    }

    // A prova mais forte vem de graça: a consulta por papel do
    // testing-library ignora subárvores `aria-hidden`, então busca, navegação
    // e slider deixam de ser encontráveis pelo mesmo caminho que um leitor de
    // tela percorre. Antes desta mudança as três estavam lá.
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.queryByRole("navigation", { name: /modes/i })).toBeNull();
    expect(screen.queryByRole("slider", { name: /simulation frame/i })).toBeNull();

    // E continuam no DOM, dentro de um invólucro `inert` — não foram
    // desmontadas (o que remontaria a espinha a cada entrada na plataforma).
    for (const [papel, nome] of [
      ["search", undefined],
      ["navigation", /modes/i],
      ["slider", /simulation frame/i],
    ] as const) {
      const alvo = screen.getByRole(papel, { hidden: true, name: nome });
      expect(alvo.closest("[inert]")).not.toBeNull();
    }
  });

  it("controle: na plataforma o mesmo cromo está visível e alcançável", () => {
    // Sem este caso, um `ChromeVeil` que escondesse SEMPRE passaria no teste
    // acima e ninguém veria o cromo em rota nenhuma.
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "transparent",
    });
    render(<ControlRoom><div>plataforma</div></ControlRoom>);

    for (const saida of ["left", "up", "down"]) {
      const veu = screen.getByTestId(`chrome-veil-${saida}`);
      expect(veu).not.toHaveAttribute("inert");
      expect(veu).not.toHaveAttribute("aria-hidden");
      expect(veu).toHaveClass("opacity-100");
    }
    expect(screen.getByRole("search").closest("[inert]")).toBeNull();
    expect(
      screen.getByRole("navigation", { name: /modes/i }).closest("[inert]"),
    ).toBeNull();
  });

  it("o cromo escondido continua ocupando o lugar dele (só `opacity`/`transform`)", () => {
    // Se a abertura colapsasse o cromo, a caixa do herói mudaria de largura na
    // entrada e o campo 3D saltaria de tamanho no meio da transição. As classes
    // permitidas são as de movimento; `hidden`, `w-0` e `h-0` não são.
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "transparent", overture: "opening",
    });
    render(<ControlRoom><div>abertura</div></ControlRoom>);

    const veu = screen.getByTestId("chrome-veil-left");
    const classes = veu.className.split(/\s+/);
    for (const proibida of ["hidden", "w-0", "h-0", "max-h-0", "max-w-0"]) {
      expect(classes).not.toContain(proibida);
    }
    expect(classes).toContain("-translate-x-full");
  });

  it("a transição do véu inclui `translate`, e não só `transform`", () => {
    // Medido no navegador: o Tailwind v4 compila `-translate-x-full` para a
    // propriedade CSS **`translate`**. Com `transition-[opacity,transform]`, o
    // `getComputedStyle` do véu reporta `transform: none` e a peça de cromo
    // SALTA para fora da tela em vez de deslizar — a opacidade transiciona, a
    // posição não. O teste é sobre a classe porque o vitest roda com
    // `css: false` e não há estilo computado para inspecionar.
    render(<ControlRoom><div>modo</div></ControlRoom>);
    const veu = screen.getByTestId("chrome-veil-left");
    expect(veu.className).toContain("transition-[opacity,translate,transform]");
  });

  it("o cromo continua capturando o ponteiro quando visível", () => {
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "transparent",
    });
    render(<ControlRoom><div>plataforma</div></ControlRoom>);
    // Regressão possível ao trocar os invólucros por `ChromeVeil`: perder o
    // `pointer-events-auto` que devolvia o ponteiro a cada peça.
    for (const saida of ["left", "up", "down"]) {
      expect(screen.getByTestId(`chrome-veil-${saida}`)).toHaveClass(
        "pointer-events-auto",
      );
    }
  });

  /* ── O primeiro HTML, antes de hidratar ──────────────────────────────
   *
   * A intenção da rota só chega à store num efeito de LAYOUT, que por
   * definição roda depois do HTML do servidor. Antes desta rodada o primeiro
   * HTML de `/` saía com espinha, telemetria e busca visíveis, e elas sumiam
   * quando o JavaScript assumia — medido em desenvolvimento, o piscar durava
   * segundos. `renderToStaticMarkup` é exatamente o que o servidor produz,
   * sem efeito nenhum: é a única forma de afirmar isso por teste. */

  it("o HTML de servidor da rota `/` já sai com o cromo velado", () => {
    // Store no estado inicial de propósito: `overture` vale `"platform"`, que
    // é o valor de fábrica dela e NÃO um fato sobre o usuário. Se o véu
    // dependesse só da store, este caso falharia — e era esse o defeito.
    useStageStore.setState(estadoInicial, true);
    expect(useStageStore.getState().overture).toBe("platform");

    const html = renderToStaticMarkup(
      <ControlRoom>
        <div>abertura</div>
      </ControlRoom>,
    );

    // O véu da espinha está fechado já na marcação: opaco a zero, deslocado
    // para fora e inerte.
    const veu = html.match(/<div[^>]*data-testid="chrome-veil-left"[^>]*>/)?.[0];
    expect(veu).toBeDefined();
    expect(veu).toContain("opacity-0");
    expect(veu).toContain("-translate-x-full");
    expect(veu).toContain("inert");
    expect(veu).toContain('aria-hidden="true"');

    // E os três, não só a espinha: a busca mora na telemetria e o dono pediu
    // que ela também não aparecesse.
    for (const saida of ["up", "down"]) {
      const outro = html.match(
        new RegExp(`<div[^>]*data-testid="chrome-veil-${saida}"[^>]*>`),
      )?.[0];
      expect(outro, saida).toContain("opacity-0");
      expect(outro, saida).toContain("inert");
    }
  });

  it("controle: numa rota que não é a abertura, o HTML de servidor traz o cromo à vista", () => {
    // Sem este caso, um véu preso em "fechado" passaria no teste acima e o
    // cromo sumiria do produto inteiro. O mock de `next/navigation` no topo
    // deste arquivo devolve `/`; aqui ele é trocado por uma rota comum.
    useStageStore.setState(estadoInicial, true);
    rotaAtual.value = "/dashboard";
    try {
      const html = renderToStaticMarkup(
        <ControlRoom>
          <div>plataforma</div>
        </ControlRoom>,
      );
      const veu = html.match(/<div[^>]*data-testid="chrome-veil-left"[^>]*>/)?.[0];
      expect(veu).toBeDefined();
      expect(veu).toContain("opacity-100");
      expect(veu).not.toContain("inert");
    } finally {
      rotaAtual.value = "/";
    }
  });

  it("depois de hidratar, quem manda é a store — a rota só decide o primeiro quadro", () => {
    // A tabela de rotas não pode virar uma segunda fonte de verdade: rolar
    // para dentro da plataforma continua em `/`, e o cromo TEM de voltar.
    useStageStore.getState().applyIntent({
      specimen: "none", hud: "none", surface: "transparent", overture: "platform",
    });
    render(<ControlRoom><div>plataforma</div></ControlRoom>);
    expect(screen.getByTestId("chrome-veil-left")).not.toHaveAttribute("inert");
    expect(screen.getByRole("navigation", { name: /modes/i })).toBeInTheDocument();
  });

  /* ── Fronteira de erro do palco (Task 8c) ───────────────────────────
   * Uma malha malformada lançava dentro do `<Canvas>` do layout raiz; a
   * fronteira mais próxima era a do app inteiro, então espinha e trilho de
   * tempo sumiam junto e não havia como navegar para fora. */
  it("falha do palco degrada o palco, não o app: o cromo continua de pé", () => {
    const erroSilenciado = vi.spyOn(console, "error").mockImplementation(() => {});
    palcoLanca.value = true;
    render(<ControlRoom><div>modo</div></ControlRoom>);

    expect(screen.queryByTestId("field-stage")).not.toBeInTheDocument();
    expect(screen.getByTestId("stage-fallback")).toBeInTheDocument();
    // Fallback honesto: diz que a malha falhou, não finge palco vazio.
    expect(screen.getByText(/could not be rendered/i)).toBeInTheDocument();
    expect(screen.getByText(/malha malformada/i)).toBeInTheDocument();

    // O cromo inteiro sobrevive — inclusive a saída para outra rota.
    expect(screen.getByRole("navigation", { name: /modes/i })).toBeInTheDocument();
    expect(screen.getByRole("search")).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: /simulation frame/i })).toBeInTheDocument();
    expect(screen.getByText("modo")).toBeInTheDocument();

    erroSilenciado.mockRestore();
  });
});
