import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import React from "react";

import {
  OVERTURE_ORDER,
  OVERTURE_STEPS,
  phaseAt,
  reached,
  useOvertureChoreography,
  type OverturePhase,
} from "@/components/hero/overture-choreography";
import { OvertureCurtain } from "@/components/hero/overture-curtain";

/**
 * A coreografia da abertura — (a) ícone, (b) nome, (c) o ícone dissolve e o
 * campo emerge, (d) campo completo.
 *
 * Os tempos são testados pelo relógio falso do vitest, não por `waitFor`: uma
 * coreografia medida por espera real vira teste instável na primeira máquina
 * carregada, e o que interessa aqui é a ORDEM e os instantes, não a latência da
 * máquina de teste.
 */

/** Sonda mínima: expõe a etapa e o botão de pular. */
function Sonda({
  reducedMotion = false,
  skip = false,
}: {
  reducedMotion?: boolean;
  skip?: boolean;
}) {
  const { phase, skipToEnd } = useOvertureChoreography({ reducedMotion, skip });
  return (
    <div>
      <span data-testid="fase">{phase}</span>
      <button type="button" onClick={skipToEnd}>
        pular
      </button>
    </div>
  );
}

describe("coreografia da abertura", () => {
  describe("aritmética das etapas", () => {
    it("as quatro etapas estão em ordem estritamente crescente", () => {
      for (let i = 1; i < OVERTURE_ORDER.length; i += 1) {
        expect(OVERTURE_STEPS[OVERTURE_ORDER[i]]).toBeGreaterThan(
          OVERTURE_STEPS[OVERTURE_ORDER[i - 1]],
        );
      }
      expect(OVERTURE_STEPS.mark).toBe(0);
    });

    it("a abertura inteira dura menos de 4 s", () => {
      // Acima disso ela deixa de ser abertura e vira obstáculo.
      expect(OVERTURE_STEPS.done).toBeLessThanOrEqual(4000);
    });

    it("`phaseAt` devolve a etapa certa em cada instante", () => {
      expect(phaseAt(0)).toBe("mark");
      expect(phaseAt(OVERTURE_STEPS.name - 1)).toBe("mark");
      expect(phaseAt(OVERTURE_STEPS.name)).toBe("name");
      expect(phaseAt(OVERTURE_STEPS.emerge)).toBe("emerge");
      expect(phaseAt(OVERTURE_STEPS.done)).toBe("done");
      expect(phaseAt(999999)).toBe("done");
      // Controle: tempo negativo não pode adiantar a coreografia.
      expect(phaseAt(-500)).toBe("mark");
    });

    it("`reached` compara pela ordem, não por igualdade", () => {
      expect(reached("done", "mark")).toBe(true);
      expect(reached("emerge", "emerge")).toBe(true);
      expect(reached("name", "emerge")).toBe(false);
    });
  });

  describe("o relógio", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("passa por marca → nome → emergência → fim, nos instantes declarados", () => {
      render(<Sonda />);
      const fase = () => screen.getByTestId("fase").textContent;

      expect(fase()).toBe("mark");
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.name - 1));
      expect(fase()).toBe("mark");
      act(() => void vi.advanceTimersByTime(1));
      expect(fase()).toBe("name");
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.emerge - OVERTURE_STEPS.name));
      expect(fase()).toBe("emerge");
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.done - OVERTURE_STEPS.emerge));
      expect(fase()).toBe("done");
    });

    it("`prefers-reduced-motion`: começa e fica no estado final", () => {
      render(<Sonda reducedMotion />);
      expect(screen.getByTestId("fase")).toHaveTextContent("done");
      act(() => void vi.advanceTimersByTime(10000));
      expect(screen.getByTestId("fase")).toHaveTextContent("done");
    });

    it("palco fora da abertura: nem começa", () => {
      // O usuário que chega com a página já rolada, ou volta para `/` de outra
      // rota já na plataforma, não pode receber o filme de novo.
      render(<Sonda skip />);
      expect(screen.getByTestId("fase")).toHaveTextContent("done");
    });

    it("pular salta para o fim e nenhum relógio velho puxa de volta", () => {
      render(<Sonda />);
      act(() => void vi.advanceTimersByTime(OVERTURE_STEPS.name));
      expect(screen.getByTestId("fase")).toHaveTextContent("name");

      act(() => screen.getByRole("button", { name: "pular" }).click());
      expect(screen.getByTestId("fase")).toHaveTextContent("done");

      // O caso que quase passou despercebido: os relógios agendados na etapa
      // anterior continuavam vivos e reescreviam a etapa depois do salto.
      act(() => void vi.advanceTimersByTime(10000));
      expect(screen.getByTestId("fase")).toHaveTextContent("done");
    });
  });

  describe("a cortina", () => {
    const renderizar = (phase: OverturePhase) =>
      render(<OvertureCurtain phase={phase} />);

    it("na etapa (a) o nome ainda não entrou — a marca sólida tem o palco só para ela", () => {
      renderizar("mark");
      expect(screen.getByTestId("overture-name").className).toContain("opacity-0");
    });

    it("na etapa (b) o nome entra", () => {
      renderizar("name");
      expect(screen.getByTestId("overture-name").className).toContain("opacity-100");
    });

    it("na etapa (c) o nome sai, para o campo ficar sozinho", () => {
      renderizar("emerge");
      expect(screen.getByTestId("overture-name").className).toContain("opacity-0");
    });

    it("a cortina NÃO desenha ícone nenhum — a marca é sólido no palco", () => {
      // A regressão que este caso pega: alguém devolver o `<Mark>` SVG para a
      // cortina. O ícone da abertura é geometria dentro do `<Canvas>`
      // (`mark-solid.ts`); um SVG crescendo por cima do canvas lê como um
      // adesivo esmaecendo sobre um objeto que aparece por baixo, que foi
      // exatamente a crítica desta rodada.
      for (const fase of OVERTURE_ORDER) {
        const { container, unmount } = renderizar(fase);
        expect(container.querySelector("svg"), fase).toBeNull();
        expect(container.querySelector('[data-testid="mark"]'), fase).toBeNull();
        unmount();
      }
    });

    it("o nome fica na metade de baixo, longe do centro onde a marca sólida gira", () => {
      const { container } = renderizar("name");
      const raiz = container.firstElementChild as HTMLElement;
      expect(raiz.className).toContain("justify-end");
      expect(raiz.style.paddingBottom).toBe("12vh");
    });

    it("o nome da abertura é o único `<h1>` DA CORTINA (o documento tem dois)", () => {
      // O escopo do "único" é a cortina, e é literal: enquanto ela está no ar,
      // o documento tem dois `<h1>` — este e o nome do campo nas
      // sobreposições do herói. Quem impede o defeito de acessibilidade é o
      // `aria-hidden` que o herói põe nas sobreposições, não a montagem.
      renderizar("name");
      const titulos = screen.getAllByRole("heading", { level: 1 });
      expect(titulos).toHaveLength(1);
      expect(titulos[0]).toHaveTextContent("Poro3D");
    });

    it("com movimento reduzido a cortina não pinta um pixel sequer", () => {
      // `useOvertureChoreography` já a pula — mas só DEPOIS da hidratação:
      // `matchMedia` não existe no servidor, então o primeiro HTML sempre sai
      // com a cortina. Medido no navegador: em desenvolvimento ela ficava
      // visível por vários segundos com `prefers-reduced-motion: reduce`. A
      // media query do Tailwind é o que faz a regra valer no primeiro pixel.
      const { container } = renderizar("mark");
      expect(container.firstElementChild?.className).toContain("motion-reduce:hidden");
    });

    it("a cortina não captura o ponteiro — o arrasto que gira o campo passa por ela", () => {
      const { container } = renderizar("mark");
      expect(container.firstElementChild?.className).toContain("pointer-events-none");
    });

    it("movimento: só `opacity`, `transform`, `translate` e `scale`", () => {
      // Regra 5 do DESIGN.md. `height`, `width` e `clip-path` fora.
      for (const fase of OVERTURE_ORDER) {
        const { container, unmount } = renderizar(fase);
        const classes = container.innerHTML;
        for (const proibida of ["transition-[height", "transition-all", "clip-path"]) {
          expect(classes, fase).not.toContain(proibida);
        }
        unmount();
      }
    });
  });
});
