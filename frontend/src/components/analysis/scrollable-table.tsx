"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Contêiner de tabela larga com rolagem horizontal ANUNCIADA.
 *
 * Um `overflow-x-auto` silencioso é, em telas estreitas, indistinguível de uma
 * tabela truncada: a última coluna visível parece ser a última coluna que
 * existe. Aqui a rolagem é medida (não presumida) e só quando ela realmente
 * existe aparecem as bordas em gradiente, a legenda e o `role="region"`
 * focável — que é o que permite rolar pelo teclado.
 */

type Tone = "surface" | "elevated";

const FADE_LEFT: Record<Tone, string> = {
  surface: "bg-[linear-gradient(to_right,var(--bg-surface),transparent)]",
  elevated: "bg-[linear-gradient(to_right,var(--bg-elevated),transparent)]",
};

const FADE_RIGHT: Record<Tone, string> = {
  surface: "bg-[linear-gradient(to_left,var(--bg-surface),transparent)]",
  elevated: "bg-[linear-gradient(to_left,var(--bg-elevated),transparent)]",
};

export function ScrollableTable({
  children,
  label,
  tone = "surface",
  className,
  hint = "Scroll sideways to see the remaining columns.",
}: {
  children: React.ReactNode;
  /** Nome da região rolável, lido por leitores de tela. */
  label: string;
  tone?: Tone;
  className?: string;
  hint?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ overflowing: false, atStart: true, atEnd: true });

  const measure = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    const slack = node.scrollWidth - node.clientWidth;
    const overflowing = slack > 1;
    setEdges((previous) => {
      const next = {
        overflowing,
        atStart: !overflowing || node.scrollLeft <= 1,
        atEnd: !overflowing || node.scrollLeft >= slack - 1,
      };
      return previous.overflowing === next.overflowing &&
        previous.atStart === next.atStart &&
        previous.atEnd === next.atEnd
        ? previous
        : next;
    });
  }, []);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    measure();
    node.addEventListener("scroll", measure, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    if (node.firstElementChild) observer?.observe(node.firstElementChild);
    window.addEventListener("resize", measure);
    return () => {
      node.removeEventListener("scroll", measure);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  return (
    <div className="relative">
      <div
        ref={ref}
        className={cn("overflow-x-auto", className)}
        {...(edges.overflowing
          ? {
              role: "region",
              tabIndex: 0,
              "aria-label": `${label} — horizontally scrollable`,
            }
          : {})}
      >
        {children}
      </div>
      {edges.overflowing && !edges.atStart && (
        <span
          aria-hidden="true"
          data-testid="scroll-fade-left"
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 w-6 rounded-l-md",
            FADE_LEFT[tone],
          )}
        />
      )}
      {edges.overflowing && !edges.atEnd && (
        <span
          aria-hidden="true"
          data-testid="scroll-fade-right"
          className={cn(
            "pointer-events-none absolute inset-y-0 right-0 w-6 rounded-r-md",
            FADE_RIGHT[tone],
          )}
        />
      )}
      {edges.overflowing && (
        <p className="mt-1.5 font-mono text-[10px] tracking-[0.04em] text-tertiary">
          {hint}
        </p>
      )}
    </div>
  );
}
