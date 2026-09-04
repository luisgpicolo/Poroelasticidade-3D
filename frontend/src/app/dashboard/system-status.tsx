"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { cn } from "@/lib/utils";

interface HealthStatus {
  status: string;
  version: string;
  uptime?: number;
}

type ConnState = "checking" | "online" | "offline";

/** Cor + animação do ponto por estado, sempre por token/keyframe existente
 *  (breathing-dot / pulse-dot já vêm de globals.css). `text-*` fixa o
 *  `currentColor` que o keyframe usa no glow. */
const STATE_DOT_CLASS: Record<ConnState, string> = {
  checking:
    "bg-warning text-warning animate-[pulse-dot_1.5s_ease-in-out_infinite]",
  online:
    "bg-success text-success animate-[breathing-dot_2s_ease-in-out_infinite]",
  offline: "bg-error text-error",
};

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

export function SystemStatus() {
  const { data, isLoading, error } = useQuery<HealthStatus>({
    queryKey: ["health"],
    queryFn: () => apiClient.getHealth(),
    refetchInterval: 30_000,
  });

  const isOnline = !isLoading && !error && !!data;
  const state: ConnState = isLoading ? "checking" : isOnline ? "online" : "offline";
  const statusLabel =
    state === "checking" ? "Verificando…" : state === "online" ? "Online" : "Offline";

  if (error) {
    return (
      <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
        <div className="px-5 pb-3 pt-4">
          <h2 className="text-[length:var(--text-base)] font-semibold text-primary">
            Status do Sistema
          </h2>
        </div>
        <div className="border-t border-subtle px-5 py-4">
          <OfflineInstrument
            resource="Status do Sistema (API)"
            message={
              error instanceof Error
                ? error.message
                : "Não foi possível verificar o status do backend."
            }
          />
        </div>
      </div>
    );
  }

  const rows: { label: string; value: ReactNode }[] = [
    {
      label: "Status da API",
      value: (
        <span className="flex items-center justify-end gap-2">
          <span
            aria-hidden="true"
            className={cn(
              "inline-block h-2 w-2 rounded-full",
              STATE_DOT_CLASS[state]
            )}
          />
          <span className="text-[length:var(--text-base)] text-primary">
            {statusLabel}
          </span>
        </span>
      ),
    },
    {
      label: "Versão",
      value: (
        <span className="font-mono text-[length:var(--text-base)] tabular-nums text-primary">
          {data?.version ?? "—"}
        </span>
      ),
    },
    ...(data?.uptime !== undefined
      ? [
          {
            label: "Tempo ativo",
            value: (
              <span className="font-mono text-[length:var(--text-base)] tabular-nums text-primary">
                {formatUptime(data.uptime)}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="overflow-hidden rounded-lg border border-subtle bg-surface">
      {/* Header */}
      <div className="px-5 pb-3 pt-4">
        <h2 className="text-[length:var(--text-base)] font-semibold text-primary">
          Status do Sistema
        </h2>
      </div>

      {/* Linhas */}
      <div role="status" aria-label={`Status do sistema: ${statusLabel}`}>
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between border-t border-subtle px-5 py-3"
          >
            <span className="text-[length:var(--text-base)] text-secondary">
              {row.label}
            </span>
            <span className="text-right">{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
