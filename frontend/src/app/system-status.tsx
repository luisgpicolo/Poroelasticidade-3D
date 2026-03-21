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
    ? "Checking..."
    : isOnline
      ? "Online"
      : "Offline";

  return (
    <div
      className="rounded-lg p-5"
      style={{
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <h2
        className="text-sm font-semibold mb-4"
        style={{ color: "var(--text-primary)" }}
      >
        System Status
      </h2>

      <div className="space-y-3">
        {/* Backend API */}
        <div className="flex items-center justify-between text-sm">
          <span style={{ color: "var(--text-secondary)" }}>Backend API</span>
          <span className="flex items-center gap-2">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{
                backgroundColor: dotColor,
                animation: isChecking ? "pulse-dot 1.5s ease-in-out infinite" : undefined,
              }}
            />
            <span
              className="text-xs"
              style={{ color: "var(--text-primary)" }}
            >
              {statusLabel}
            </span>
          </span>
        </div>

        {/* Version */}
        <div className="flex items-center justify-between text-sm">
          <span style={{ color: "var(--text-secondary)" }}>Version</span>
          <span
            className="text-xs font-medium"
            style={{
              fontFamily: "var(--font-mono)",
              color: "var(--text-primary)",
            }}
          >
            {data?.version ?? "--"}
          </span>
        </div>

        {/* Status */}
        <div className="flex items-center justify-between text-sm">
          <span style={{ color: "var(--text-secondary)" }}>Status</span>
          <span
            className="text-xs font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            {data?.status ?? "--"}
          </span>
        </div>

        {/* Uptime */}
        {data?.uptime !== undefined && (
          <div className="flex items-center justify-between text-sm">
            <span style={{ color: "var(--text-secondary)" }}>Uptime</span>
            <span
              className="text-xs font-medium"
              style={{
                fontFamily: "var(--font-mono)",
                color: "var(--text-primary)",
              }}
            >
              {`${Math.floor(data.uptime / 3600)}h ${Math.floor((data.uptime % 3600) / 60)}m`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
