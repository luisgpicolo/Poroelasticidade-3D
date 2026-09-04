/**
 * O trilho de tempo mostrava `F 0/6 · 50 passos` para uma execução de 50
 * passos com 7 quadros: afirmava 50 e entregava 7, sem uma palavra sobre a
 * diferença. Estes testes prendem a leitura honesta.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import TimelineScrubber from "@/components/timeline-scrubber";

const noop = () => {};

function renderScrubber(
  props: Partial<React.ComponentProps<typeof TimelineScrubber>> = {},
) {
  return render(
    <TimelineScrubber
      timeSteps={[0, 1, 2, 3, 4, 5, 6]}
      currentStepIndex={0}
      isPlaying={false}
      playbackSpeed={1}
      solverSteps={50}
      totalTime={100}
      onStepChange={noop}
      onPlayPause={noop}
      onStepForward={noop}
      onStepBackward={noop}
      onSpeedChange={vi.fn()}
      {...props}
    />,
  );
}

describe("o sintoma na tela", () => {
  it("com 7 quadros para 50 passos, diz quantos existem contra quantos foram pedidos", () => {
    renderScrubber();

    const aviso = screen.getByTestId("frame-sampling");
    expect(aviso).toHaveTextContent("7/51 quadros");
    // O texto acessível carrega a frase inteira — número pedido, número real
    // e a causa.
    const frase = aviso.getAttribute("aria-label") ?? "";
    expect(frase).toContain("50 passos");
    expect(frase).toContain("7");
    expect(frase).toContain("51");
  });

  it("nunca mais o `· 50 passos` solto ao lado de 6 quadros", () => {
    renderScrubber();
    const leitura = screen.getByTestId("frame-readout");
    expect(leitura).toHaveTextContent("F 0/6");
    expect(leitura.textContent).not.toMatch(/50 passos/);
  });

  it("animação completa não desenha aviso nenhum", () => {
    renderScrubber({
      timeSteps: Array.from({ length: 51 }, (_, i) => i * 2),
      solverSteps: 50,
    });
    expect(screen.queryByTestId("frame-sampling")).toBeNull();
  });

  it("sem frase da página, não chuta a causa: diz que o motivo não foi registrado", () => {
    renderScrubber({ samplingNotice: undefined });
    const frase = screen.getByTestId("frame-sampling").getAttribute("aria-label") ?? "";
    expect(frase).toMatch(/não foi registrado/i);
    expect(frase).not.toMatch(/orçamento de amostras/i);
  });

  it("uma malha de um único quadro mostra `F 0/0` — medição legítima, não ausência", () => {
    renderScrubber({ timeSteps: [0], solverSteps: undefined });
    expect(screen.getByTestId("frame-readout")).toHaveTextContent("F 0/0");
  });

  it("usa a frase que a página passa, quando ela passa uma", () => {
    renderScrubber({ samplingNotice: "Execução interrompida no passo 7 de 50." });
    expect(screen.getByTestId("frame-sampling").getAttribute("aria-label")).toBe(
      "Execução interrompida no passo 7 de 50.",
    );
  });
});

describe("ausência é travessão, nunca zero", () => {
  it("sem quadros, a leitura de quadro é `F —/—`", () => {
    renderScrubber({ timeSteps: [] });
    const leitura = screen.getByTestId("frame-readout");
    expect(leitura).toHaveTextContent("F —/—");
    expect(leitura.textContent).not.toContain("--");
    expect(leitura.textContent).not.toMatch(/-1/);
  });

  it("sem quadros, o tempo também é travessão — não `t = 0.00e+0 s`", () => {
    renderScrubber({ timeSteps: [] });
    expect(screen.getByTestId("time-readout")).toHaveTextContent("t = — s");
  });

  it("sem quadros, os controles de transporte ficam desabilitados", () => {
    renderScrubber({ timeSteps: [] });
    expect(screen.getByLabelText("Reproduzir")).toBeDisabled();
    expect(screen.getByLabelText("Próximo quadro")).toBeDisabled();
  });
});
