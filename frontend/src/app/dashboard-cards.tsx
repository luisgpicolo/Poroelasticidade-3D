"use client";

import { useSimulations } from "@/hooks/use-simulation";
import { BarChart3, CheckCircle2, Clock } from "lucide-react";
import type { LucideIcon } from "lucide-react";

interface MetricCard {
  label: string;
  value: string;
  icon: LucideIcon;
  accentColor: string;
}

export function DashboardCards() {
  const { data: simulations, isLoading } = useSimulations();

  const total = simulations?.length ?? 0;
  const completed =
    simulations?.filter((s) => s.status === "completed").length ?? 0;

  // Calculate average time in minutes for completed simulations
  const avgTime = (() => {
    if (!simulations) return "--";
    const completedSims = simulations.filter(
      (s) => s.status === "completed" && s.started_at && s.completed_at
    );
    if (completedSims.length === 0) return "--";
    const totalMs = completedSims.reduce((acc, s) => {
      const start = new Date(s.started_at!).getTime();
      const end = new Date(s.completed_at!).getTime();
      return acc + (end - start);
    }, 0);
    const avgMin = totalMs / completedSims.length / 60000;
    return avgMin < 1 ? "<1 min" : `${Math.round(avgMin)} min`;
  })();

  const cards: MetricCard[] = [
    {
      label: "Total Simulations",
      value: String(total),
      icon: BarChart3,
      accentColor: "var(--accent-primary)",
    },
    {
      label: "Completed",
      value: String(completed),
      icon: CheckCircle2,
      accentColor: "var(--status-success)",
    },
    {
      label: "Average Time",
      value: avgTime,
      icon: Clock,
      accentColor: "var(--status-warning)",
    },
  ];

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="rounded-lg p-4 animate-pulse"
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <div
              className="h-3 w-24 rounded"
              style={{ backgroundColor: "var(--bg-hover)" }}
            />
            <div
              className="mt-3 h-7 w-16 rounded"
              style={{ backgroundColor: "var(--bg-hover)" }}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className="rounded-lg p-4 relative overflow-hidden"
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              borderBottom: `2px solid ${card.accentColor}`,
            }}
          >
            <div className="flex items-center justify-between">
              <p
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: "var(--text-tertiary)" }}
              >
                {card.label}
              </p>
              <Icon
                size={14}
                style={{ color: "var(--text-tertiary)" }}
              />
            </div>
            <p
              className="mt-2 text-2xl font-semibold"
              style={{
                fontFamily: "var(--font-mono)",
                color: "var(--text-primary)",
              }}
            >
              {card.value}
            </p>
          </div>
        );
      })}
    </div>
  );
}
