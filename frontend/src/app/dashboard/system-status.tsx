"use client";

import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";

interface HealthStatus {
  status: string;
  version: string;
  uptime?: number;
}

export function SystemStatus() {
  const { data, isLoading, error } = useQuery<HealthStatus>({
    queryKey: ["health"],
    queryFn: () => apiClient.getHealth(),
    refetchInterval: 30_000,
  });

  const isOnline = !isLoading && !error && data;
  const isChecking = isLoading;

  const dotColor = isChecking
    ? "var(--status-warning)"
    : isOnline
      ? "var(--status-success)"
      : "var(--status-error)";

  const statusLabel = isChecking
    ? "Verificando…"
    : isOnline
      ? "Online"
      : "Offline";

  const formatUptime = (seconds: number): string => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return `${h}h ${m}m`;
  };

  const rows = [
    {
      label: "Status da API",
      value: (
        <span className="flex items-center gap-2">
          <span
            style={{
              display: "inline-block",
              width: "8px",
              height: "8px",
              borderRadius: "50%",
              backgroundColor: dotColor,
              animation: isOnline
                ? "breathing-dot 2s ease-in-out infinite"
                : isChecking
                  ? "pulse-dot 1.5s ease-in-out infinite"
                  : undefined,
              boxShadow: isOnline
                ? `0 0 6px ${dotColor}`
                : undefined,
            }}
          />
          <span
            style={{
              fontSize: "13px",
              color: "var(--text-primary)",
            }}
          >
            {statusLabel}
          </span>
        </span>
      ),
    },
    {
      label: "Versão",
      value: (
        <span
          style={{
            fontSize: "13px",
            fontFamily: "var(--font-mono)",
            color: "var(--text-primary)",
          }}
        >
          {data?.version ?? "--"}
        </span>
      ),
    },
    ...(data?.uptime !== undefined
      ? [
          {
            label: "Tempo ativo",
            value: (
              <span
                style={{
                  fontSize: "13px",
                  fontFamily: "var(--font-mono)",
                  color: "var(--text-primary)",
                }}
              >
                {formatUptime(data.uptime)}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div
      style={{
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "var(--radius-lg)",
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: "16px 20px 12px",
        }}
      >
        <h2
          style={{
            fontSize: "13px",
            fontWeight: 600,
            color: "var(--text-primary)",
          }}
        >
          Status do Sistema
        </h2>
      </div>

      {/* Rows */}
      <div>
        {rows.map((row, i) => (
          <div
            key={row.label}
            className="flex items-center justify-between"
            style={{
              padding: "12px 20px",
              borderTop: "1px solid var(--border-subtle)",
            }}
          >
            <span
              style={{
                fontSize: "13px",
                color: "var(--text-secondary)",
              }}
            >
              {row.label}
            </span>
            <span style={{ textAlign: "right" }}>{row.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
