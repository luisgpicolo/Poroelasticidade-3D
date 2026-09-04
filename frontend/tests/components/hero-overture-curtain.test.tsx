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

    it("na etapa (a) a marca está visível e o nome ainda não", () => {
      renderizar("mark");
      expect(screen.getByTestId("mark")).toBeInTheDocument();
      expect(screen.getByTestId("overture-mark").className).toContain("opacity-100");
      expect(screen.getByTestId("overture-name").className).toContain("opacity-0");
    });

    it("na etapa (b) os dois estão visíveis", () => {
      renderizar("name");
      expect(screen.getByTestId("overture-mark").className).toContain("opacity-100");
      expect(screen.getByTestId("overture-name").className).toContain("opacity-100");
    });

    it("na etapa (c) a marca dissolve CRESCENDO — a câmera atravessa, ela não encolhe", () => {
      renderizar("emerge");
      const marca = screen.getByTestId("overture-mark");
      expect(marca.className).toContain("opacity-0");
      expect(marca.className).toContain("scale-[1.45]");
      expect(screen.getByTestId("overture-name").className).toContain("opacity-0");
    });

    it("o nome da abertura é o único `<h1>` da cortina", () => {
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

    it("nada é animado dentro do `<Mark>`: só o contêiner", () => {
      // Contrato do D1 (`d1-report.md`): anime o contêiner, nunca os `path`.
      renderizar("mark");
      const svg = screen.getByTestId("mark");
      expect(svg.className.baseVal ?? svg.getAttribute("class") ?? "").not.toContain(
        "transition",
      );
      expect(screen.getByTestId("overture-mark").className).toContain("transition-");
    });

    it("a marca continua decorativa (a11y): `aria-hidden`, sem nome próprio", () => {
      renderizar("mark");
      expect(screen.getByTestId("mark")).toHaveAttribute("aria-hidden", "true");
      expect(screen.getByTestId("mark")).toHaveAttribute("focusable", "false");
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
