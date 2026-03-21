"use client";

import { useSimulations } from "@/hooks/use-simulation";

interface StatCard {
  label: string;
  value: number;
  color: string;
}

export function DashboardCards() {
  const { data: simulations, isLoading } = useSimulations();

  const stats: StatCard[] = [
    {
      label: "Total Simulations",
      value: simulations?.length ?? 0,
      color: "bg-blue-500",
    },
    {
      label: "Running",
      value: simulations?.filter((s) => s.status === "running").length ?? 0,
      color: "bg-yellow-500",
    },
    {
      label: "Completed",
      value: simulations?.filter((s) => s.status === "completed").length ?? 0,
      color: "bg-green-500",
    },
    {
      label: "Failed",
      value: simulations?.filter((s) => s.status === "failed").length ?? 0,
      color: "bg-red-500",
    },
  ];

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card animate-pulse">
            <div className="h-4 w-24 rounded bg-gray-200" />
            <div className="mt-3 h-8 w-16 rounded bg-gray-200" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {stats.map((stat) => (
        <div key={stat.label} className="card">
          <div className="flex items-center gap-3">
            <div className={`h-3 w-3 rounded-full ${stat.color}`} />
            <p className="text-sm font-medium text-gray-500">{stat.label}</p>
          </div>
          <p className="mt-3 text-3xl font-semibold">{stat.value}</p>
        </div>
      ))}
    </div>
  );
}
