"use client";

/**
 * A seta que troca o campo em cena — o único controle do herói.
 *
 * A primeira volta trouxe uma lista de cinco botões com rádio e mais dois de
 * zoom, encostada na borda direita. Era uma barra de navegação ao lado de um
 * objeto que já se apresenta sozinho: sete alvos disputando atenção com a
 * única coisa que a abertura tem para mostrar. Sobrou **uma seta**, no centro
 * vertical da borda direita, que avança ciclicamente pelos cinco campos reais.
 *
 * O que a seta não faz, de propósito:
 *
 * - **não numera nem lista.** Qual campo está em cena já está escrito em letra
 *   de display no `<h1>` ao lado, e as quatro leituras embaixo mudam junto. Um
 *   rótulo aqui repetiria isso a três centímetros de distância.
 * - **não anda para trás.** O ciclo fecha, então "anterior" são quatro cliques
 *   — e um segundo botão dobraria o cromo para economizar três cliques num
 *   gesto que ninguém faz numa abertura.
 *
 * Acessibilidade: é um `<button>` de verdade, então teclado e leitor de tela
 * vêm de graça. O nome acessível é fixo ("Próximo campo") porque o rótulo de um
 * controle não pode mudar de significado a cada clique; o que muda — o campo em
 * cena — é anunciado pelo `aria-live` do próprio nome do campo, não daqui.
 */

import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

/** Alvo mínimo de toque (DESIGN.md §6.6). */
const ALVO = "min-h-[60px] min-w-[60px]";

export interface NextFieldArrowProps {
  onClick: () => void;
  className?: string;
}

export function NextFieldArrow({ onClick, className }: NextFieldArrowProps) {
  return (
    <button
      type="button"
      data-testid="next-field-arrow"
      onClick={onClick}
      aria-label="Next reservoir field"
      title="Next reservoir field"
      // Material Liquid Glass (globals.css §9): o realce especular já é
      // alimentado pelo `LiquidPointer` que vive no `ControlRoom`, então basta
      // declarar o alvo.
      data-liquid=""
      className={cn(
        ALVO,
        // `pointer-events-auto`: o invólucro do cromo e as sobreposições do
        // herói são `pointer-events-none`, e sem isto a seta nasceria morta ao
        // mouse — foi assim que a rota inicial inteira já regrediu uma vez.
        "pointer-events-auto absolute top-1/2 right-3 sm:right-8 -translate-y-1/2",
        "flex cursor-pointer items-center justify-center rounded-full border border-[color:var(--accent-primary)]",
        "bg-elevated text-accent shadow-[0_0_0_1px_var(--accent-glow),0_0_28px_var(--accent-glow)]",
        "transition-[transform,color,border-color,box-shadow] duration-200 hover:scale-105 hover:border-[color:var(--text-primary)] hover:text-primary hover:shadow-[0_0_0_2px_var(--accent-glow),0_0_36px_var(--accent-glow)]",
        "focus-visible:text-accent focus-visible:outline-2 focus-visible:outline-offset-2",
        "focus-visible:outline-[color:var(--accent-primary)]",
        className,
      )}
    >
      <ChevronRight size={25} strokeWidth={2.4} aria-hidden="true" />
    </button>
  );
}
