"use client";

import Link from "next/link";
import { useSimulations } from "@/hooks/use-simulation";
import { StatusBadge } from "@/components/status-badge";

export function RecentSimulations() {
  const { data: simulations, isLoading, error } = useSimulations();

  const recent = simulations
    ?.slice()
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )
    .slice(0, 5);

  return (
    <div
      className="rounded-lg p-5"
      style={{
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <div className="mb-4 flex items-center justify-between">
        <h2
          className="text-sm font-semibold"
          style={{ color: "var(--text-primary)" }}
        >
          Recent Simulations
        </h2>
        <Link
          href="/simulations"
          className="text-xs transition-colors hover:underline"
          style={{ color: "var(--accent-primary)" }}
        >
          View all
        </Link>
      </div>

      {isLoading && (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-16 animate-pulse rounded-lg"
              style={{ backgroundColor: "var(--bg-hover)" }}
            />
          ))}
        </div>
      )}

      {error && (
        <p className="text-sm" style={{ color: "var(--status-error)" }}>
          Failed to load simulations. Is the backend running?
        </p>
      )}

      {recent && recent.length === 0 && (
        <p
          className="py-8 text-center text-sm"
          style={{ color: "var(--text-tertiary)" }}
        >
          No simulations yet.{" "}
          <Link
            href="/simulations/new"
            className="hover:underline"
            style={{ color: "var(--accent-primary)" }}
          >
            Create your first one
          </Link>
        </p>
      )}

      <div className="space-y-2">
        {recent?.map((sim) => (
          <Link
            key={sim.id}
            href={`/simulations/${sim.id}`}
            className="flex items-center justify-between rounded-lg px-4 py-3 transition-colors cursor-pointer"
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.backgroundColor = "var(--bg-hover)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.backgroundColor = "var(--bg-surface)";
            }}
          >
            <div className="flex-1 min-w-0 mr-3">
              <p
                className="text-sm font-medium truncate"
                style={{ color: "var(--text-primary)" }}
              >
                {sim.name}
              </p>
              {sim.description && (
                <p
                  className="text-[13px] truncate mt-0.5"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {sim.description}
                </p>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <StatusBadge status={sim.status} />
              <span
                className="text-[11px]"
                style={{
                  fontFamily: "var(--font-mono)",
                  color: "var(--text-tertiary)",
                }}
              >
                {new Date(sim.created_at).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
