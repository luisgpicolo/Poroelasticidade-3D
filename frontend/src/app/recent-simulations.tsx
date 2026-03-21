"use client";

import Link from "next/link";
import { useSimulations } from "@/hooks/use-simulation";
import { SimulationCard } from "@/components/simulation/simulation-card";

export function RecentSimulations() {
  const { data: simulations, isLoading, error } = useSimulations();

  const recent = simulations?.slice(0, 5);

  return (
    <div className="card">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Recent Simulations</h2>
        <Link
          href="/simulations"
          className="text-sm text-blue-600 hover:underline"
        >
          View all
        </Link>
      </div>

      {isLoading && (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-gray-100" />
          ))}
        </div>
      )}

      {error && (
        <p className="text-sm text-red-500">
          Failed to load simulations. Is the backend running?
        </p>
      )}

      {recent && recent.length === 0 && (
        <p className="py-8 text-center text-sm text-gray-400">
          No simulations yet.{" "}
          <Link href="/simulations/new" className="text-blue-600 hover:underline">
            Create your first one
          </Link>
        </p>
      )}

      <div className="space-y-3">
        {recent?.map((sim) => (
          <SimulationCard key={sim.id} simulation={sim} />
        ))}
      </div>
    </div>
  );
}
