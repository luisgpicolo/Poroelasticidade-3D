import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { LiquidPointer, liquid } from "@/components/ui/liquid-glass";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/** jsdom não faz layout: sem isto todo retângulo é 0×0 e o rastreador,
 *  corretamente, não escreve nada. */
function stubRect(el: HTMLElement, left: number, top: number, w: number, h: number) {
  el.getBoundingClientRect = () =>
    ({
      left,
      top,
      right: left + w,
      bottom: top + h,
      width: w,
      height: h,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function movePointer(target: Element, clientX: number, clientY: number) {
  // `MouseEvent` basta: o rastreador só lê `target`, `clientX` e `clientY`, e o
  // jsdom não traz o construtor de `PointerEvent`.
  target.dispatchEvent(
    new MouseEvent("pointermove", { clientX, clientY, bubbles: true }),
  );
}

describe("LiquidPointer — o rastreador do material", () => {
  let raf: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // rAF síncrono: o agrupamento por quadro é detalhe de desempenho, não de
    // contrato, e esperar quadro real de jsdom tornaria o teste temporal.
    raf = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
  });

  afterEach(() => {
    raf.mockRestore();
    document.body.innerHTML = "";
  });

  it("não renderiza nada", () => {
    const { container } = render(<LiquidPointer />);
    expect(container).toBeEmptyDOMElement();
  });

  it("escreve a posição do ponteiro como porcentagem da caixa do alvo", () => {
    render(<LiquidPointer />);
    const alvo = document.createElement("button");
    alvo.setAttribute("data-liquid", "");
    document.body.appendChild(alvo);
    stubRect(alvo, 100, 200, 200, 50);

    movePointer(alvo, 150, 225); // centro exato
    expect(alvo.style.getPropertyValue("--liquid-x")).toBe("25%");
    expect(alvo.style.getPropertyValue("--liquid-y")).toBe("50%");

    movePointer(alvo, 300, 200); // canto direito no topo
    expect(alvo.style.getPropertyValue("--liquid-x")).toBe("100%");
    expect(alvo.style.getPropertyValue("--liquid-y")).toBe("0%");
  });

  it("escreve APENAS as duas variáveis de posição — nenhum estilo, nenhuma classe", () => {
    render(<LiquidPointer />);
    const alvo = document.createElement("button");
    alvo.setAttribute("data-liquid", "");
    alvo.className = "rounded-md";
    document.body.appendChild(alvo);
    stubRect(alvo, 0, 0, 100, 40);

    movePointer(alvo, 30, 10);

    // É este teste que sustenta a afirmação do DESIGN.md §6.2: o estado de
    // hover continua inteiramente em CSS; o JS só entrega coordenada.
    const escritas = Array.from(alvo.style);
    expect(escritas.sort()).toEqual(["--liquid-x", "--liquid-y"]);
    expect(alvo.className).toBe("rounded-md");
  });

  it("atualiza a cadeia inteira quando um alvo está dentro de outro", () => {
    render(<LiquidPointer />);
    const cartao = document.createElement("div");
    cartao.setAttribute("data-liquid", "surface");
    const botao = document.createElement("button");
    botao.setAttribute("data-liquid", "");
    const icone = document.createElement("span");
    botao.appendChild(icone);
    cartao.appendChild(botao);
    document.body.appendChild(cartao);
    stubRect(cartao, 0, 0, 400, 200);
    stubRect(botao, 100, 100, 100, 40);

    movePointer(icone, 150, 120);

    // Caixas diferentes, porcentagens diferentes — e o cartão não fica com o
    // realce parado onde o ponteiro entrou nele.
    expect(botao.style.getPropertyValue("--liquid-x")).toBe("50%");
    expect(botao.style.getPropertyValue("--liquid-y")).toBe("50%");
    expect(cartao.style.getPropertyValue("--liquid-x")).toBe("37.5%");
    expect(cartao.style.getPropertyValue("--liquid-y")).toBe("60%");
  });

  it("devolve o realce ao repouso ao sair do alvo e ao desmontar", () => {
    const { unmount } = render(<LiquidPointer />);
    const alvo = document.createElement("button");
    alvo.setAttribute("data-liquid", "");
    const fora = document.createElement("div");
    document.body.append(alvo, fora);
    stubRect(alvo, 0, 0, 100, 40);

    movePointer(alvo, 30, 10);
    expect(alvo.style.getPropertyValue("--liquid-x")).toBe("30%");

    movePointer(fora, 500, 500);
    expect(alvo.style.getPropertyValue("--liquid-x")).toBe("");

    movePointer(alvo, 30, 10);
    expect(alvo.style.getPropertyValue("--liquid-x")).toBe("30%");
    unmount();
    expect(alvo.style.getPropertyValue("--liquid-x")).toBe("");
  });

  it("ignora alvo sem caixa em vez de escrever `NaN%`", () => {
    render(<LiquidPointer />);
    const alvo = document.createElement("button");
    alvo.setAttribute("data-liquid", "");
    document.body.appendChild(alvo);
    stubRect(alvo, 0, 0, 0, 0); // painel recolhido

    movePointer(alvo, 10, 10);
    expect(alvo.style.getPropertyValue("--liquid-x")).toBe("");
  });

  it("não usa `onMouseEnter` em lugar nenhum — a regra do DESIGN.md §6.2 segue de pé", () => {
    // Sem os comentários: o cabeçalho do arquivo EXPLICA por que a regra não
    // é violada, e um teste que punisse a prosa empurraria quem o lê a apagar
    // a explicação para baixar o número.
    const fonte = readFileSync(
      path.resolve(__dirname, "../../src/components/ui/liquid-glass.tsx"),
      "utf8",
    )
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(fonte).not.toMatch(/onMouseEnter|onMouseOver|classList|className/);
    // E o único acesso a estilo é a escrita/remoção das duas variáveis.
    const escritas = fonte.match(/style\.\w+/g) ?? [];
    expect([...new Set(escritas)].sort()).toEqual([
      "style.removeProperty",
      "style.setProperty",
    ]);
  });
});

describe("Primitivos compartilhados carregam o material", () => {
  it("`liquid()` devolve a camada pedida", () => {
    expect(liquid()).toEqual({ "data-liquid": "" });
    expect(liquid("surface")).toEqual({ "data-liquid": "surface" });
  });

  it("Button usa a camada leve (sem desfoque próprio)", () => {
    const { getByRole } = render(<Button>Rodar</Button>);
    expect(getByRole("button").getAttribute("data-liquid")).toBe("");
  });

  it("Card só recebe material quando é clicável, e aí é a camada forte", () => {
    const { container, rerender } = render(<Card>painel</Card>);
    expect(container.firstElementChild?.hasAttribute("data-liquid")).toBe(false);
    rerender(<Card interactive>painel</Card>);
    expect(container.firstElementChild?.getAttribute("data-liquid")).toBe("surface");
  });
});
