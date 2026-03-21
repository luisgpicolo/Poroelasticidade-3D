"use client";

import Link from "next/link";
import React, { useState } from "react";
import { Plus, Box, Trash2, FlaskConical } from "lucide-react";
import { useSimulations, useDeleteSimulation } from "@/hooks/use-simulation";
import { StatusBadge } from "@/components/status-badge";
import type { SimulationStatus } from "@/types/simulation";

const STATUS_FILTERS = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "running", label: "Running" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
] as const;

function formatGeometry(type: string, params?: Record<string, number>): string {
  if (!params) return type;
  const dims = Object.values(params);
  if (dims.length === 3) {
    return `${type} ${dims[0]}×${dims[1]}×${dims[2]}m`;
  }
  return type;
}

export default function SimulationsPage() {
  const [statusFilter, setStatusFilter] = useState<SimulationStatus | "all">("all");
  const { data: simulations, isLoading, error } = useSimulations();
  const deleteSimulation = useDeleteSimulation();

  const filtered =
    statusFilter === "all"
      ? simulations
      : simulations?.filter((s) => s.status === statusFilter);

  function handleDelete(e: React.MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    deleteSimulation.mutate(id);
  }

  return (
    <div
      style={{ backgroundColor: "var(--bg-base)" }}
      className="min-h-screen px-6 py-8"
    >
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1
            className="font-semibold"
            style={{ fontSize: 20, color: "var(--text-primary)" }}
          >
            Simulations
          </h1>
          <p
            className="mt-1"
            style={{ fontSize: 13, color: "var(--text-secondary)" }}
          >
            Manage and monitor your poroelastic simulations
          </p>
        </div>

        <Link
          href="/simulations/new"
          className="inline-flex items-center gap-2 rounded-md px-4 py-2 font-medium transition-colors"
          style={{
            backgroundColor: "var(--accent-primary)",
            color: "var(--bg-base)",
            fontSize: 13,
          }}
        >
          <Plus size={16} />
          New Simulation
        </Link>
      </div>

      {/* Filter bar */}
      <div className="mt-6 flex flex-wrap items-center gap-1">
        {STATUS_FILTERS.map((f) => {
          const isActive = statusFilter === f.value;
          return (
            <button
              key={f.value}
              onClick={() => setStatusFilter(f.value as SimulationStatus | "all")}
              className="rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors duration-150"
              style={{
                backgroundColor: isActive ? "var(--bg-active)" : "transparent",
                color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                border: isActive ? "1px solid var(--accent-primary)" : "1px solid transparent",
              }}
              onMouseEnter={(e) => {
                if (!isActive) {
                  e.currentTarget.style.backgroundColor = "var(--bg-hover)";
                }
              }}
              onMouseLeave={(e) => {
                if (!isActive) {
                  e.currentTarget.style.backgroundColor = "transparent";
                }
              }}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* Loading State */}
      {isLoading && (
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="animate-pulse rounded-lg p-4"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div
                className="h-4 w-32 rounded"
                style={{ backgroundColor: "var(--bg-hover)" }}
              />
              <div
                className="mt-3 h-3 w-48 rounded"
                style={{ backgroundColor: "var(--bg-hover)" }}
              />
              <div
                className="mt-4 h-3 w-20 rounded"
                style={{ backgroundColor: "var(--bg-hover)" }}
              />
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div
          className="mt-6 rounded-lg p-4 text-[13px]"
          style={{
            backgroundColor: "color-mix(in srgb, var(--status-error) 10%, transparent)",
            border: "1px solid color-mix(in srgb, var(--status-error) 30%, transparent)",
            color: "var(--status-error)",
          }}
        >
          Failed to load simulations. Please check that the backend is running.
        </div>
      )}

      {/* Simulation Cards Grid */}
      {filtered && filtered.length > 0 && (
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((sim) => (
            <Link
              key={sim.id}
              href={`/simulations/${sim.id}`}
              className="group block rounded-lg p-4"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                transition: "border-color 200ms",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = "var(--border-default)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = "var(--border-subtle)";
              }}
            >
              {/* Top row: title + delete */}
              <div className="flex items-start justify-between gap-2">
                <h3
                  className="font-medium leading-snug"
                  style={{ fontSize: 14, color: "var(--text-primary)" }}
                >
                  {sim.name}
                </h3>
                <button
                  onClick={(e) => handleDelete(e, sim.id)}
                  className="flex-shrink-0 rounded p-1 transition-colors duration-150"
                  style={{ color: "var(--text-tertiary)" }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = "var(--status-error, #ff4060)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = "var(--text-tertiary)";
                  }}
                  title="Delete simulation"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {/* Description */}
              {sim.description && (
                <p
                  className="mt-1.5 line-clamp-2 leading-relaxed"
                  style={{ fontSize: 13, color: "var(--text-tertiary)" }}
                >
                  {sim.description}
                </p>
              )}

              {/* Status badge */}
              <div className="mt-3">
                <StatusBadge
                  status={sim.status}
                  detail={
                    sim.status === "running" && sim.progress != null
                      ? `${sim.progress}%`
                      : undefined
                  }
                  size="sm"
                />
              </div>

              {/* Properties mini-row */}
              <div
                className="mt-3 flex items-center gap-1.5 font-mono"
                style={{ fontSize: 11, color: "var(--text-tertiary)" }}
              >
                <Box size={12} style={{ opacity: 0.7 }} />
                <span>{formatGeometry(sim.geometry_type, sim.geometry_parameters)}</span>
              </div>

              {/* Date */}
              <p
                className="mt-2 font-mono"
                style={{ fontSize: 11, color: "var(--text-tertiary)" }}
              >
                {new Date(sim.created_at).toLocaleDateString("en-US", {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                })}
              </p>
            </Link>
          ))}
        </div>
      )}

      {/* Empty State */}
      {filtered && filtered.length === 0 && !isLoading && (
        <div
          className="mt-16 flex flex-col items-center justify-center gap-3 py-12"
          style={{ color: "var(--text-tertiary)" }}
        >
          <FlaskConical size={40} style={{ opacity: 0.4 }} />
          <p className="text-[14px] font-medium" style={{ color: "var(--text-secondary)" }}>
            No simulations found
          </p>
          <p className="text-[13px]">
            {statusFilter === "all"
              ? "Create your first simulation to get started."
              : `No simulations with status "${statusFilter}".`}
          </p>
        </div>
      )}
    </div>
  );
}
