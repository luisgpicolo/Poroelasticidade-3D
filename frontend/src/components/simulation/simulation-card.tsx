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
    <Link href={`/simulations/${simulation.id}`} className="group block">
      <div
        className="rounded-lg border p-4 transition-all duration-150"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = 'var(--bg-hover)';
          e.currentTarget.style.borderColor = 'var(--border-default)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = 'var(--bg-surface)';
          e.currentTarget.style.borderColor = 'var(--border-subtle)';
        }}
      >
        <div className="flex items-start justify-between">
          <div className="min-w-0 flex-1">
            <h3
              className="truncate font-medium"
              style={{ color: 'var(--text-primary)' }}
            >
              {simulation.name}
            </h3>
            {simulation.description && (
              <p
                className="mt-0.5 truncate text-sm"
                style={{ color: 'var(--text-tertiary)' }}
              >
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
            <div
              className="h-1.5 overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--bg-hover)' }}
            >
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${simulation.progress ?? 0}%`,
                  backgroundColor:
                    simulation.status === "completed"
                      ? 'var(--status-success)'
                      : 'var(--accent-primary)',
                }}
              />
            </div>
          </div>
        )}

        {/* Timestamps */}
        <div
          className="mt-3 flex gap-4 text-xs font-mono"
          style={{ color: 'var(--text-tertiary)' }}
        >
          <span>Created {createdDate}</span>
          {updatedDate && <span>Updated {updatedDate}</span>}
        </div>
      </div>
    </Link>
  );
}
