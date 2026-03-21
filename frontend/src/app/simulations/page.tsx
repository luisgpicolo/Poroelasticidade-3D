"use client";

import Link from "next/link";
import { useState } from "react";
import { useSimulations } from "@/hooks/use-simulation";
import { SimulationCard } from "@/components/simulation/simulation-card";
import { Button } from "@/components/ui/button";
import type { SimulationStatus } from "@/types/simulation";

type ViewMode = "grid" | "table";

export default function SimulationsPage() {
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [statusFilter, setStatusFilter] = useState<SimulationStatus | "all">("all");
  const { data: simulations, isLoading, error } = useSimulations();

  const filtered =
    statusFilter === "all"
      ? simulations
      : simulations?.filter((s) => s.status === statusFilter);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Simulations</h1>
          <p className="mt-1 text-sm text-gray-500">
            Manage and monitor your poroelastic simulations
          </p>
        </div>
        <Link href="/simulations/new">
          <Button>New Simulation</Button>
        </Link>
      </div>

      {/* Filters & View Toggle */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as SimulationStatus | "all")}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="pending">Pending</option>
          <option value="running">Running</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
        </select>

        <div className="ml-auto flex rounded-lg border border-gray-300">
          <button
            onClick={() => setViewMode("grid")}
            className={`px-3 py-2 text-sm ${viewMode === "grid" ? "bg-gray-100 font-medium" : ""}`}
          >
            Grid
          </button>
          <button
            onClick={() => setViewMode("table")}
            className={`px-3 py-2 text-sm ${viewMode === "table" ? "bg-gray-100 font-medium" : ""}`}
          >
            Table
          </button>
        </div>
      </div>

      {/* Loading State */}
      {isLoading && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="card animate-pulse">
              <div className="h-5 w-40 rounded bg-gray-200" />
              <div className="mt-3 h-4 w-24 rounded bg-gray-200" />
              <div className="mt-4 h-2 w-full rounded bg-gray-200" />
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="card border-red-200 bg-red-50 text-red-700">
          Failed to load simulations. Please check that the backend is running.
        </div>
      )}

      {/* Grid View */}
      {viewMode === "grid" && filtered && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((sim) => (
            <SimulationCard key={sim.id} simulation={sim} />
          ))}
          {filtered.length === 0 && (
            <p className="col-span-full py-12 text-center text-gray-400">
              No simulations match the current filter.
            </p>
          )}
        </div>
      )}

      {/* Table View */}
      {viewMode === "table" && filtered && (
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {filtered.map((sim) => (
                <tr key={sim.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium">{sim.name}</td>
                  <td className="px-4 py-3">
                    <span className={`badge-${sim.status}`}>{sim.status}</span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-24 overflow-hidden rounded-full bg-gray-200">
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all"
                          style={{ width: `${sim.progress ?? 0}%` }}
                        />
                      </div>
                      <span className="text-xs text-gray-500">
                        {sim.progress ?? 0}%
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-500">
                    {new Date(sim.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/simulations/${sim.id}`}
                      className="text-blue-600 hover:underline"
                    >
                      View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
