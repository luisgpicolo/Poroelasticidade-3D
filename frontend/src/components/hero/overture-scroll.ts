"use client";

/**
 * A rolagem que sai da abertura e entra na plataforma.
 *
 * O pedido do dono: "quando rolar para baixo, aí sim entra de fato na
 * plataforma: uma transição que diminua o reservatório aos poucos conforme
 * rola, cinematográfica, e desemboca na página que hoje é o Hero — com as
 * barras do lado, o reservatório ainda no meio."
 *
 * Três coisas que este módulo resolve, e que sozinhas não são óbvias:
 *
 * 1. **A rolagem é a de um contêiner, não a da janela.** A raiz da sala de
 *    controle é `h-screen overflow-hidden`; quem rola é o `div` da rota `/`.
 *    Ouvir `window` aqui não recebe evento nenhum — a janela não rola.
 * 2. **A troca abertura↔plataforma tem histerese.** Com um limiar único, parar
 *    a rolagem em cima dele faz o cromo piscar: cada micro-oscilação de um
 *    pixel (trackpad, elástico do fim do curso, barra de rolagem) atravessa o
 *    limiar de novo. Entrar na plataforma pede 45 % do percurso; voltar para a
 *    abertura pede cair abaixo de 25 %.
 * 3. **O encolhimento não passa por estado do React.** O progresso é escrito
 *    numa `ref` que o `useFrame` da cena lê; um `setState` por evento de
 *    rolagem reconciliaria a árvore inteira do herói 60 vezes por segundo. O
 *    único estado que muda é o eixo `overture` da store, e ele muda duas vezes
 *    por travessia, não por quadro.
 */

import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { StageOverture } from "@/lib/stores/stage";

/* ═══════════════════════════════════════════════════════════════════════════
   Números do percurso
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Percurso da transição, em frações da altura da caixa do herói.
 *
 * O destino que o dono descreveu é um QUADRO, não um fim de rolagem: "desemboca
 * na página que hoje é o Hero — com as barras do lado, o reservatório ainda no
 * meio". Esse quadro só existe enquanto o campo ainda está enquadrado, e o
 * campo sobe junto com a rolagem.
 *
 * Medido a 1440×900 (caixa do herói de 832 px, campo entre y=241 e y=783 do
 * canvas): a 0,60 o percurso terminava em 499 px de rolagem, e nesse ponto o
 * campo já tinha saído quase inteiro pela borda de cima — o estado final que o
 * dono pediu não chegava a ser visto. A 0,30 o percurso fecha em 250 px, com o
 * centro do campo ainda a ~300 px do topo da janela e o cromo inteiro de volta.
 */
export const OVERTURE_SCROLL_SPAN = 0.3;

/** Progresso que faz o cromo entrar. */
export const PLATFORM_ENTER = 0.45;
/** Progresso abaixo do qual a abertura volta. Menor que o de entrada: histerese. */
export const PLATFORM_EXIT = 0.25;

/**
 * Escala do campo no fim do percurso.
 *
 * 0,62 é o valor que devolve o campo ao tamanho que ele tinha ANTES desta
 * rodada (0,62 × 60 % ≈ 37 %, e a medição anterior deu 33-38 %): a plataforma
 * continua sendo "a página que hoje é o Hero", e quem cresceu foi a abertura.
 */
export const PLATFORM_FIELD_SCALE = 0.62;

/** Constante de tempo do encolhimento, em segundos. Suaviza degraus da roda. */
export const FIELD_SCALE_TAU = 0.12;

/* ═══════════════════════════════════════════════════════════════════════════
   Aritmética pura
   ═══════════════════════════════════════════════════════════════════════════ */

const clamp01 = (v: number): number =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

/** Progresso da transição em `[0, 1]`. */
export function overtureProgress(
  scrollTop: number,
  heroHeight: number,
  span = OVERTURE_SCROLL_SPAN,
): number {
  const percurso = heroHeight * span;
  // Altura zero acontece de verdade: antes do primeiro layout, e em jsdom.
  // Dividir por ela devolveria `Infinity` e a abertura terminaria no quadro 0.
  if (!(percurso > 0)) return 0;
  return clamp01(scrollTop / percurso);
}

/**
 * Próximo estado de abertura, com histerese.
 *
 * Recebe o estado corrente de propósito: sem ele não há como haver banda
 * morta, e é a banda morta que impede o cromo de piscar.
 */
export function nextOverture(
  current: StageOverture,
  progress: number,
): StageOverture {
  if (current === "opening") return progress >= PLATFORM_ENTER ? "platform" : "opening";
  return progress <= PLATFORM_EXIT ? "opening" : "platform";
}

/** Suavização cúbica clássica — derivada nula nas duas pontas. */
export function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Escala do campo para um progresso. 1 na abertura, `PLATFORM_FIELD_SCALE` no fim. */
export function fieldScale(
  progress: number,
  platformScale = PLATFORM_FIELD_SCALE,
): number {
  return 1 + (platformScale - 1) * smoothstep(progress);
}

/* ═══════════════════════════════════════════════════════════════════════════
   O ouvinte
   ═══════════════════════════════════════════════════════════════════════════ */

export interface OvertureScrollOptions {
  /** Contêiner que rola — o `overflow-y-auto` da rota. */
  containerRef: RefObject<HTMLElement | null>;
  /** Onde o progresso é publicado para o `useFrame` da cena ler. */
  progressRef: RefObject<number>;
  /** Estado corrente, para a histerese. */
  overture: StageOverture;
  /** Troca o estado na store. */
  setOverture: (o: StageOverture) => void;
}

/**
 * Liga a rolagem do contêiner ao progresso da abertura.
 *
 * Estrangulado por `requestAnimationFrame`: o navegador dispara `scroll` mais
 * de uma vez por quadro em trackpad, e ler `clientHeight` dentro do manipulador
 * força layout síncrono a cada disparo. Aqui a leitura acontece uma vez por
 * quadro, e só se houve rolagem.
 */
export function useOvertureScroll({
  containerRef,
  progressRef,
  overture,
  setOverture,
}: OvertureScrollOptions): void {
  // O estado corrente entra por `ref` para que trocar de abertura para
  // plataforma NÃO reinstale o ouvinte — reinstalar cancelaria o quadro em voo
  // e reexecutaria a primeira medição no meio da transição.
  const overtureRef = useRef(overture);
  overtureRef.current = overture;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let pendente = 0;

    const medir = () => {
      pendente = 0;
      const progress = overtureProgress(
        container.scrollTop,
        container.clientHeight,
      );
      progressRef.current = progress;
      const proximo = nextOverture(overtureRef.current, progress);
      if (proximo !== overtureRef.current) {
        overtureRef.current = proximo;
        setOverture(proximo);
      }
    };

    const onScroll = () => {
      if (pendente !== 0) return;
      pendente = requestAnimationFrame(medir);
    };

    // Primeira medição: o navegador restaura a posição de rolagem ao voltar
    // para a rota, então "acabou de montar" não implica "está no topo".
    medir();
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", onScroll);
      if (pendente !== 0) cancelAnimationFrame(pendente);
    };
  }, [containerRef, progressRef, setOverture]);
}
