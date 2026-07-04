"use client";

import { useSimulations } from "@/hooks/use-simulation";
import { BarChart3, CheckCircle2, Clock } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { AnimatedValue } from "@/components/ui/animated-value";

interface MetricCard {
  label: string;
  value: number | null;
  format: (value: number) => string;
  icon: LucideIcon;
  accentColor: string;
}

export function DashboardCards() {
  const { data: simulations, isLoading } = useSimulations();

  const total = simulations?.length ?? 0;
  const completed =
    simulations?.filter((s) => s.status === "completed").length ?? 0;

  const avgMin = (() => {
    if (!simulations) return null;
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
      accentColor: "var(--accent-primary)",
    },
    {
      label: "Concluídas",
      value: completed,
      format: (v) => String(Math.round(v)),
      icon: CheckCircle2,
      accentColor: "var(--status-success)",
    },
    {
      label: "Tempo Médio",
      value: avgMin,
      format: (v) => (v < 1 ? "<1 min" : `${Math.round(v)} min`),
      icon: Clock,
      accentColor: "var(--status-warning)",
    },
  ];

  if (isLoading) {
    return (
      <div
        className="grid gap-4"
        style={{ gridTemplateColumns: "repeat(3, 1fr)" }}
      >
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="animate-pulse"
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              borderRadius: "var(--radius-lg)",
              padding: "20px",
            }}
          >
            <div
              style={{
                height: "10px",
                width: "96px",
                borderRadius: "var(--radius-sm)",
                backgroundColor: "var(--bg-hover)",
              }}
            />
            <div
              style={{
                height: "28px",
                width: "64px",
                borderRadius: "var(--radius-sm)",
                backgroundColor: "var(--bg-hover)",
                marginTop: "12px",
              }}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="grid gap-4"
      style={{ gridTemplateColumns: "repeat(3, 1fr)" }}
    >
      {cards.map((card, i) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="relative overflow-hidden"
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              borderRadius: "var(--radius-lg)",
              padding: "20px",
              cursor: "default",
              transition:
                "transform var(--transition-base), box-shadow var(--transition-base), border-color var(--transition-base)",
              animation: `slide-up 400ms ease ${i * 50}ms both`,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.transform = "translateY(-1px)";
              e.currentTarget.style.boxShadow = "var(--shadow-md)";
              e.currentTarget.style.borderColor = "var(--border-default)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow = "none";
              e.currentTarget.style.borderColor = "var(--border-subtle)";
            }}
          >
            {/* Left accent bar */}
            <div
              style={{
                position: "absolute",
                left: 0,
                top: "8px",
                bottom: "8px",
                width: "3px",
                borderRadius: "0 2px 2px 0",
                backgroundColor: card.accentColor,
              }}
            />

            {/* Icon top-right */}
            <div
              style={{
                position: "absolute",
                top: "16px",
                right: "16px",
              }}
            >
              <Icon
                size={16}
                style={{ color: "var(--text-tertiary)" }}
              />
            </div>

            {/* Label */}
            <p
              style={{
                fontSize: "11px",
                fontWeight: 500,
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                color: "var(--text-tertiary)",
              }}
            >
              {card.label}
            </p>

            {/* Value */}
            <p
              style={{
                fontSize: "28px",
                fontFamily: "var(--font-mono)",
                fontWeight: 600,
                color: "var(--text-primary)",
                fontVariantNumeric: "tabular-nums",
                marginTop: "8px",
                lineHeight: 1,
              }}
            >
              {card.value === null ? (
                "--"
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
