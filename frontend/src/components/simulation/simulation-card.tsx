import Link from "next/link";
import type { Simulation } from "@/types/simulation";

interface SimulationCardProps {
  simulation: Simulation;
}

const statusBadge: Record<string, string> = {
  pending: "badge-pending",
  running: "badge-running",
  completed: "badge-completed",
  failed: "badge-failed",
};

export function SimulationCard({ simulation }: SimulationCardProps) {
  const createdDate = new Date(simulation.created_at).toLocaleDateString();
  const updatedDate = simulation.updated_at
    ? new Date(simulation.updated_at).toLocaleDateString()
    : null;

  return (
    <Link href={`/simulations/${simulation.id}`} className="block">
      <div className="rounded-lg border border-gray-200 p-4 transition-shadow hover:shadow-md">
        <div className="flex items-start justify-between">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-medium">{simulation.name}</h3>
            {simulation.description && (
              <p className="mt-0.5 truncate text-sm text-gray-500">
                {simulation.description}
              </p>
            )}
          </div>
          <span className={statusBadge[simulation.status] ?? "badge"}>
            {simulation.status}
          </span>
        </div>

        {/* Progress bar */}
        {(simulation.status === "running" || simulation.status === "completed") && (
          <div className="mt-3">
            <div className="h-1.5 overflow-hidden rounded-full bg-gray-200">
              <div
                className={`h-full rounded-full transition-all ${
                  simulation.status === "completed" ? "bg-green-500" : "bg-blue-500"
                }`}
                style={{ width: `${simulation.progress ?? 0}%` }}
              />
            </div>
          </div>
        )}

        {/* Timestamps */}
        <div className="mt-3 flex gap-4 text-xs text-gray-400">
          <span>Created {createdDate}</span>
          {updatedDate && <span>Updated {updatedDate}</span>}
        </div>
      </div>
    </Link>
  );
}
