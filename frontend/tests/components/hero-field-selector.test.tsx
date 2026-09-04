import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";

/* Mock de react-three-fiber/drei — o padrão de referência do repositório (ver
 * `field-stage.test.tsx`). Aqui ele serve a um propósito específico: sem WebGL
 * o herói renderiza o estado honesto sem cena, que não desenha a seta. Com o
 * `<Canvas>` reduzido a um `div` e o `useFrame` a um no-op, o resto do herói —
 * as sobreposições em HTML, que é o que este arquivo testa — renderiza de
 * verdade, com a geometria real sendo construída em `useMemo`. */
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children, onCreated }: { children: React.ReactNode; onCreated?: () => void }) => {
    onCreated?.();
    return <div data-testid="three-canvas">{children}</div>;
  },
  useThree: () => ({ camera: { position: { set: vi.fn() }, lookAt: vi.fn() } }),
  useFrame: vi.fn(),
}));
/* O `OrbitControls` REGISTRA as props que recebe, em vez de virar `() => null`.
 *
 * A re-revisão provou por que: com o dublê mudo, devolver `enableZoom={true}`
 * ao herói passava a suíte inteira (43/43 verdes). O teste que existia varria
 * `__reactProps$` do DOM procurando `onWheel` — mas a prop que de fato
 * implementa o ruling R2 nunca chega ao DOM: ela é consumida por um componente
 * mockado. O ruling que o dono mais frisou era o único sem rede. */
const { propsDoOrbit } = vi.hoisted(() => ({
  propsDoOrbit: [] as Array<Record<string, unknown>>,
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: (props: Record<string, unknown>) => {
    propsDoOrbit.push(props);
    return null;
  },
  Environment: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Lightformer: () => null,
}));

import { NextFieldArrow } from "@/components/hero/field-selector";
import { HERO_FIELDS, nextFieldId } from "@/components/hero/fields";
import { OVERTURE_STEPS } from "@/components/hero/overture-choreography";
import { ReservoirHero } from "@/components/hero/reservoir-hero";
import { useStageStore } from "@/lib/stores/stage";

const estadoInicial = useStageStore.getState();

/**
 * A seta que troca o campo — o único controle do herói depois da rodada de
 * conserto. O seletor de cinco botões e os dois de zoom saíram.
 */
/**
 * A régua do ruling R2, escrita uma vez e usada duas: contra o herói de verdade
 * e contra um caso sintético que a faz cair.
 *
 * Sem o segundo uso a régua não vale nada — foi a lição da re-revisão. A
 * mutação de verdade (trocar `enableZoom={false}` por `{true}` em
 * `reservoir-hero.tsx`) não pôde ser feita nesta rodada: o arquivo está sob
 * edição de outro agente e é proibido tocá-lo. O controle abaixo prova que a
 * asserção morde quando a prop chega errada, que é a metade que este arquivo
 * consegue provar sozinho.
 */
function exigeSemZoom(observadas: ReadonlyArray<Record<string, unknown>>): void {
  // Varredura vazia é falha, não sucesso: se o dublê deixar de ser montado, o
  // laço abaixo passaria por vacuidade.
  expect(observadas.length).toBeGreaterThan(0);
  for (const props of observadas) {
    expect(props.enableZoom).toBe(false);
    expect(props.onWheel).toBeUndefined();
    expect(props.onWheelCapture).toBeUndefined();
  }
}

describe("a régua do R2 morde", () => {
  it("`enableZoom` verdadeiro derruba a asserção", () => {
    expect(() => exigeSemZoom([{ enableZoom: true }])).toThrow();
  });

  it("`enableZoom` ausente derruba a asserção", () => {
    // O padrão do `OrbitControls` é `true`: omitir a prop é o mesmo que ligar
    // o zoom, então "ausente" não pode passar.
    expect(() => exigeSemZoom([{ enablePan: false }])).toThrow();
  });

  it("um tratador de roda derruba a asserção", () => {
    expect(() => exigeSemZoom([{ enableZoom: false, onWheel: () => {} }])).toThrow();
  });

  it("varredura vazia derruba a asserção", () => {
    expect(() => exigeSemZoom([])).toThrow();
  });

  it("e o caso correto passa", () => {
    expect(() => exigeSemZoom([{ enableZoom: false, enablePan: false }])).not.toThrow();
  });
});

describe("seta de próximo campo", () => {
  describe("o ciclo, sem tela", () => {
    it("passa pelos cinco campos e volta ao primeiro", () => {
      let id = HERO_FIELDS[0].id;
      const visitados = [id];
      for (let i = 0; i < HERO_FIELDS.length; i += 1) {
        id = nextFieldId(id);
        visitados.push(id);
      }
      // 5 passos a partir do primeiro: os cinco distintos, e o retorno.
      expect(visitados).toEqual([
        ...HERO_FIELDS.map((f) => f.id),
        HERO_FIELDS[0].id,
      ]);
      expect(new Set(visitados).size).toBe(HERO_FIELDS.length);
    });

    it("controle: identificador desconhecido cai no primeiro campo, não trava", () => {
      // Sem este caso, um `findIndex` devolvendo −1 faria a seta parar de
      // responder em silêncio se algum dia a seleção vier de fora.
      // @ts-expect-error — id inválido de propósito
      expect(nextFieldId("nao-existe")).toBe(HERO_FIELDS[0].id);
    });
  });

  describe("o botão", () => {
    it("tem nome acessível fixo, alvo de 44 px e o material Liquid Glass", () => {
      render(<NextFieldArrow onClick={() => {}} />);
      const seta = screen.getByRole("button", { name: "Next reservoir field" });
      expect(seta.className).toContain("min-h-[60px]");
      expect(seta.className).toContain("min-w-[60px]");
      expect(seta).toHaveAttribute("data-liquid");
      // O invólucro do cromo é `pointer-events-none`; sem isto a seta nasce
      // morta ao mouse, como a rota inteira já nasceu uma vez.
      expect(seta.className).toContain("pointer-events-auto");
    });

    it("fica no centro vertical da borda direita", () => {
      render(<NextFieldArrow onClick={() => {}} />);
      const seta = screen.getByRole("button", { name: "Next reservoir field" });
      for (const classe of ["absolute", "top-1/2", "right-3", "sm:right-8", "-translate-y-1/2"]) {
        expect(seta.className).toContain(classe);
      }
    });

    it("é um `<button>` de verdade — teclado e leitor de tela vêm de graça", () => {
      const aoClicar = vi.fn();
      render(<NextFieldArrow onClick={aoClicar} />);
      const seta = screen.getByRole("button", { name: "Next reservoir field" });
      expect(seta.tagName).toBe("BUTTON");
      expect(seta).toHaveAttribute("type", "button");

      seta.focus();
      expect(seta).toHaveFocus();
      // Enter e Espaço num `<button>` disparam `click` pelo navegador; em
      // jsdom o equivalente é o `click` do próprio elemento focado.
      act(() => (document.activeElement as HTMLElement).click());
      expect(aoClicar).toHaveBeenCalledTimes(1);
    });

    it("não há segundo controle: nem lista de campos, nem zoom", () => {
      const { container } = render(<NextFieldArrow onClick={() => {}} />);
      expect(container.querySelectorAll("button")).toHaveLength(1);
      expect(screen.queryByRole("radiogroup")).toBeNull();
      expect(screen.queryByRole("button", { name: /aproximar|afastar/i })).toBeNull();
    });
  });

  describe("no herói, com o campo em cena mudando", () => {
    beforeEach(() => {
      useStageStore.setState(estadoInicial, true);
      vi.useFakeTimers();
      // `useWebGLSupport` sonda um `<canvas>` de verdade; em jsdom ele devolve
      // `null` e o herói cairia no estado sem cena, que não desenha a seta.
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
        {} as unknown as RenderingContext,
      );
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    /** Passa a coreografia inteira e devolve o `<h1>` do campo em cena. */
    const nomeEmCena = () =>
      screen.getAllByRole("heading", { level: 1 }).at(-1)?.textContent;

    it("cada clique avança o campo, e o nome em cena muda junto", () => {
      render(<ReservoirHero />);
      // A abertura corre antes; o controle só entra em cena no fim dela.
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.done + 50));

      expect(nomeEmCena()).toBe(HERO_FIELDS[0].name);
      const seta = screen.getByRole("button", { name: "Next reservoir field" });

      for (let i = 1; i <= HERO_FIELDS.length; i += 1) {
        act(() => void fireEvent.click(seta));
        const esperado = HERO_FIELDS[i % HERO_FIELDS.length].name;
        expect(nomeEmCena(), `clique ${i}`).toBe(esperado);
      }

      // Ciclo fechado: cinco cliques e o campo é o primeiro de novo.
      expect(nomeEmCena()).toBe(HERO_FIELDS[0].name);
    });

    it("trocar de campo troca também o crédito — atribuição não pode ficar para trás", () => {
      render(<ReservoirHero />);
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.done + 50));

      const seta = screen.getByRole("button", { name: "Next reservoir field" });
      // Matcher por função, e não `RegExp`: os créditos trazem parênteses e
      // barras, que num literal de expressão regular deixariam de ser texto.
      const contem = (trecho: string) => (_: string, el: Element | null) =>
        (el?.textContent ?? "").includes(trecho);

      expect(
        screen.getAllByText(contem(HERO_FIELDS[0].grid.credit)).length,
      ).toBeGreaterThan(0);

      act(() => void fireEvent.click(seta));
      expect(nomeEmCena()).toBe(HERO_FIELDS[1].name);
      expect(
        screen.getAllByText(contem(HERO_FIELDS[1].grid.credit)).length,
      ).toBeGreaterThan(0);
      // E o crédito anterior saiu junto — atribuição errada é problema de
      // licença, não texto desatualizado.
      expect(screen.queryAllByText(contem(HERO_FIELDS[0].grid.credit))).toHaveLength(0);
    });

    it("R2: o controle de órbita recebe `enableZoom` FALSO e nenhum tratador de roda", () => {
      propsDoOrbit.length = 0;
      render(<ReservoirHero />);
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.done + 50));
      exigeSemZoom(propsDoOrbit);
    });

    it("o herói não instala manipulador de roda em lugar nenhum", () => {
      // R2: a roda é da página. Um `onWheel`/`onWheelCapture` no invólucro do
      // canvas foi exatamente o que esta rodada mandou remover, e ele não
      // aparece em `className` nem em teste de comportamento — só na árvore de
      // props do React, que é o que se inspeciona aqui.
      const { container } = render(<ReservoirHero />);
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.done + 50));

      const comFibra = [...container.querySelectorAll("*")].filter((el) =>
        Object.keys(el).some((k) => k.startsWith("__reactProps$")),
      );
      expect(comFibra.length).toBeGreaterThan(0); // controle da varredura
      for (const el of comFibra) {
        const chave = Object.keys(el).find((k) => k.startsWith("__reactProps$"))!;
        const props = (el as unknown as Record<string, Record<string, unknown>>)[chave];
        expect(props.onWheel, el.tagName).toBeUndefined();
        expect(props.onWheelCapture, el.tagName).toBeUndefined();
      }
    });
  });
});
