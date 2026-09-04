"use client";

import { useEffect } from "react";

/**
 * Liquid Glass — a lógica mínima do material único (o material em si vive no
 * `globals.css` §9).
 *
 * ## O que este arquivo faz, e o que ele deliberadamente NÃO faz
 *
 * Ele escreve **duas variáveis CSS de posição** — `--liquid-x` e `--liquid-y`,
 * em porcentagem da caixa do próprio elemento — no alvo sob o ponteiro. Só
 * isso. Nenhuma classe é alternada, nenhum estilo é decidido aqui, nenhum
 * `onMouseEnter`.
 *
 * O DESIGN.md §6.2 manda escrever hover/focus/active em CSS e proíbe
 * `onMouseEnter` para estilo. A regra continua valendo inteira: quem decide
 * **se** há realce, **quanto** ele acende e **se** o alvo sobe é `:hover`,
 * `:active` e `:focus-visible`, no `globals.css`. O que o CSS não tem é a
 * COORDENADA do ponteiro — e um realce especular que não segue o cursor não é
 * vidro, é só uma borda clara. As duas variáveis são a fronteira exata entre o
 * que o CSS sabe fazer e o que ele não sabe; nada além delas atravessa.
 *
 * Se você chegou aqui achando que isto é uma violação da regra: não é, e o
 * teste `tests/components/liquid-glass.test.tsx` fixa o contrato — o
 * componente não renderiza nada, não mexe em `className` e não escreve
 * nenhuma propriedade além dessas duas.
 *
 * ## Por que um ouvinte só, delegado no documento
 *
 * A alternativa seria um par de handlers por alvo clicável. Com dezenas de
 * alvos vivos ao mesmo tempo (espinha, telemetria, trilho, painel da rota),
 * isso são dezenas de assinaturas para manter e uma prop nova em cada
 * primitivo — e o material deixaria de ser "um atributo" para virar "um
 * atributo mais lembrar de ligar o fio". Delegado, `data-liquid` é tudo:
 * marcou, funciona, inclusive em markup que este arquivo nunca viu.
 *
 * Custo por evento: um `closest()` (falha em poucos nós quando o ponteiro está
 * sobre o campo 3D, que é o caminho quente) e, quando acerta, uma leitura de
 * retângulo por quadro — as escritas são agrupadas num `requestAnimationFrame`
 * e caem no elemento, não no `:root`, para que a invalidação de estilo fique
 * contida na subárvore dele.
 *
 * ## Aninhamento
 *
 * Um alvo dentro de outro (botão dentro de cartão clicável) acende os dois,
 * porque `:hover` sobe pela árvore. As porcentagens, porém, são medidas em
 * caixas diferentes — por isso a cadeia inteira é atualizada, e não só o alvo
 * mais interno: sem isso o cartão ficaria com o realce parado no ponto onde o
 * ponteiro entrou nele.
 *
 * ## Movimento reduzido
 *
 * Com `prefers-reduced-motion: reduce` o rastreamento é desligado aqui e o
 * `globals.css` zera o `transform` do realce: o material continua existindo —
 * vidro, borda, véu, brilho centrado — e para de perseguir o cursor.
 */

const SELECTOR = "[data-liquid]";
const VAR_X = "--liquid-x";
const VAR_Y = "--liquid-y";

/** Teto de aninhamento. Na prática a cadeia tem 1 ou 2 elos; o teto existe
 *  para que uma árvore patológica não vire um laço por evento. */
const MAX_DEPTH = 4;

/** Camadas do material (`globals.css` §9). */
export type LiquidTier = "target" | "surface";

/**
 * Props do material, para quem prefere espalhar a marcar o atributo à mão:
 * `<button {...liquid()}>` ou `<div {...liquid("surface")}>`.
 */
export function liquid(tier: LiquidTier = "target"): { "data-liquid": string } {
  return { "data-liquid": tier === "surface" ? "surface" : "" };
}

/**
 * Monta o rastreador uma única vez (fica no `ControlRoom`, que nunca desmonta).
 * Não renderiza nada.
 */
export function LiquidPointer(): null {
  useEffect(() => {
    const reduced =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const hoverCapable =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(hover: hover) and (pointer: fine)")
        : null;

    let chain: HTMLElement[] = [];
    let pointerX = 0;
    let pointerY = 0;
    let frame = 0;
    /* Porta do agrupamento por quadro, separada do id do `requestAnimationFrame`
       de propósito. Com uma variável só (`frame === 0 ? agendar : nada`) a
       ordem de escrita é traiçoeira: `frame = raf(flush)` só ATRIBUI depois que
       o callback retorna, então um `flush` que rode antes disso zera `frame` e
       leva a atribuição por cima — a porta fica trancada para sempre e o realce
       congela na primeira posição. Num navegador o rAF é assíncrono e isso
       nunca acontece; sob teste, com rAF síncrono, acontece na segunda
       movimentação. Bug latente que a bancada encontrou primeiro. */
    let pending = false;

    function release() {
      for (const el of chain) {
        el.style.removeProperty(VAR_X);
        el.style.removeProperty(VAR_Y);
      }
      chain = [];
    }

    function flush() {
      pending = false;
      for (const el of chain) {
        const rect = el.getBoundingClientRect();
        // Alvo colapsado (dentro de um painel recolhido, por exemplo): sem
        // caixa não há porcentagem, e dividir por zero escreveria `NaN%` —
        // que o CSS descarta como valor inválido e o realce salta para o
        // canto. Melhor não escrever nada e deixar o repouso valer.
        if (rect.width === 0 || rect.height === 0) continue;
        el.style.setProperty(
          VAR_X,
          `${((pointerX - rect.left) / rect.width) * 100}%`,
        );
        el.style.setProperty(
          VAR_Y,
          `${((pointerY - rect.top) / rect.height) * 100}%`,
        );
      }
    }

    function chainFor(node: EventTarget | null): HTMLElement[] {
      const found: HTMLElement[] = [];
      let el: Element | null =
        node instanceof Element ? node.closest(SELECTOR) : null;
      while (el !== null && found.length < MAX_DEPTH) {
        if (el instanceof HTMLElement) found.push(el);
        el = el.parentElement?.closest(SELECTOR) ?? null;
      }
      return found;
    }

    function samePath(a: HTMLElement[], b: HTMLElement[]): boolean {
      return a.length === b.length && a.every((el, i) => el === b[i]);
    }

    function onPointerMove(event: PointerEvent) {
      const next =
        reduced?.matches === true || hoverCapable?.matches === false
          ? []
          : chainFor(event.target);

      if (next.length === 0) {
        if (chain.length > 0) release();
        return;
      }
      if (!samePath(chain, next)) {
        release();
        chain = next;
      }
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!pending) {
        pending = true;
        frame = window.requestAnimationFrame(flush);
      }
    }

    document.addEventListener("pointermove", onPointerMove, { passive: true });
    // O ponteiro saindo do documento (ou a janela perdendo o foco) não gera
    // mais `pointermove`: sem estes dois, o último alvo tocado guardaria a
    // posição para sempre e reacenderia fora do lugar no próximo hover.
    document.addEventListener("pointerleave", release);
    window.addEventListener("blur", release);

    return () => {
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", release);
      window.removeEventListener("blur", release);
      if (pending) window.cancelAnimationFrame(frame);
      release();
    };
  }, []);

  return null;
}
