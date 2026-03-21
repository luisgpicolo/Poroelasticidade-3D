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

  return (
    <div className="card">
      <h2 className="mb-4 text-lg font-semibold">System Status</h2>

      <div className="space-y-4">
        <StatusRow
          label="Backend API"
          status={isLoading ? "checking" : error ? "offline" : "online"}
        />
        <StatusRow
          label="Version"
          value={data?.version ?? "--"}
        />
        <StatusRow
          label="Status"
          value={data?.status ?? "--"}
        />
        {data?.uptime !== undefined && (
          <StatusRow
            label="Uptime"
            value={`${Math.floor(data.uptime / 3600)}h ${Math.floor((data.uptime % 3600) / 60)}m`}
          />
        )}
      </div>
    </div>
  );
}

function StatusRow({
  label,
  status,
  value,
}: {
  label: string;
  status?: "online" | "offline" | "checking";
  value?: string;
}) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-gray-500">{label}</span>
      {status && (
        <span className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              status === "online"
                ? "bg-green-500"
                : status === "offline"
                  ? "bg-red-500"
                  : "animate-pulse bg-yellow-500"
            }`}
          />
          <span className="capitalize">{status}</span>
        </span>
      )}
      {value && <span className="font-medium">{value}</span>}
    </div>
  );
}
