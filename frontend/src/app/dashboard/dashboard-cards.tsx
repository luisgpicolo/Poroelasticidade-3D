"use client";

import { useSimulations } from "@/hooks/use-simulation";
import { BarChart3, CheckCircle2, Clock } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AnimatedValue } from "@/components/ui/animated-value";
import { MicroLabel } from "@/components/ui/hud";
import { cn } from "@/lib/utils";

interface MetricCard {
  label: string;
  value: number | null;
  format: (value: number) => string;
  icon: LucideIcon;
  /** Classe Tailwind do token de cor — nunca hex cru. */
  accentClass: string;
}

/** Delay de entrada por índice, como classes literais (Tailwind não resolve
 *  valores arbitrários calculados em runtime — só o que aparece literal no
 *  código-fonte). Só até 3 itens: são 3 cards fixos. */
const ENTRANCE_DELAY = [
  "[animation-delay:0ms]",
  "[animation-delay:50ms]",
  "[animation-delay:100ms]",
] as const;

export function DashboardCards() {
  const { data: simulations, isLoading, error } = useSimulations();

  // Erro é ausência de dado, não zero: "0 simulações" afirma que o
  // reservatório está vazio, quando a verdade é que a API não respondeu.
  const total = simulations && !error ? simulations.length : null;
  const completed =
    simulations && !error
      ? simulations.filter((s) => s.status === "completed").length
      : null;

  const avgMin = (() => {
    if (!simulations || error) return null;
    const completedSims = simulations.filter(
      (s) => s.status === "completed" && s.started_at && s.completed_at
    );
    if (completedSims.length === 0) return null;
    const totalMs = completedSims.reduce((acc, s) => {
      const start = new Date(s.started_at!).getTime();
      const end = new Date(s.completed_at!).getTime();
      return acc + (end - start);
    }, 0);
    return totalMs / completedSims.length / 60000;
  })();

  const cards: MetricCard[] = [
    {
      label: "Total de Simulações",
      value: total,
      format: (v) => String(Math.round(v)),
      icon: BarChart3,
      accentClass: "bg-accent",
    },
    {
      label: "Concluídas",
      value: completed,
      format: (v) => String(Math.round(v)),
      icon: CheckCircle2,
      accentClass: "bg-success",
    },
    {
      label: "Tempo Médio",
      value: avgMin,
      format: (v) => (v < 1 ? "<1 min" : `${Math.round(v)} min`),
      icon: Clock,
      accentClass: "bg-warning",
    },
  ];

  if (isLoading) {
    return (
      <div
        className="grid grid-cols-1 gap-4 sm:grid-cols-3"
        role="status"
        aria-label="Carregando métricas do dashboard"
      >
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="animate-pulse rounded-lg border border-subtle bg-surface p-5"
          >
            <div className="h-2.5 w-24 rounded-sm bg-hover" />
            <div className="mt-3 h-7 w-16 rounded-sm bg-hover" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      {cards.map((card, i) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className={cn(
              "relative overflow-hidden rounded-lg border border-subtle bg-surface p-5",
              "animate-[slide-up_400ms_ease_both]",
              ENTRANCE_DELAY[i]
            )}
          >
            {/* Barra de acento à esquerda */}
            <div
              aria-hidden="true"
              className={cn(
                "absolute inset-y-2 left-0 w-[3px] rounded-r-sm",
                card.accentClass
              )}
            />

            <div className="flex items-start justify-between gap-2">
              <MicroLabel>{card.label}</MicroLabel>
              <Icon size={16} className="shrink-0 text-tertiary" />
            </div>

            <p className="mt-2 font-mono text-2xl font-semibold leading-none tabular-nums text-primary">
              {card.value === null ? (
                "—"
              ) : (
                <AnimatedValue value={card.value} format={card.format} />
              )}
            </p>
          </div>
        );
      })}
    </div>
  );
}
