"use client";

import Link from "next/link";
import { useSimulations } from "@/hooks/use-simulation";

const STATUS_COLORS: Record<string, string> = {
  completed: "var(--status-success)",
  running: "var(--status-running)",
  failed: "var(--status-error)",
  queued: "var(--status-queued)",
  pending: "var(--status-queued)",
  created: "var(--text-tertiary)",
};

function relativeTime(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffSec < 60) return "agora mesmo";
  if (diffMin < 60) return `há ${diffMin}min`;
  if (diffHr < 24) return `há ${diffHr}h`;
  if (diffDay < 30) return `há ${diffDay}d`;
  const then2 = new Date(dateStr);
  const yyyy = then2.getFullYear();
  const mm = String(then2.getMonth() + 1).padStart(2, "0");
  const dd = String(then2.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function RecentSimulations() {
  const { data: simulations, isLoading, error } = useSimulations();

  const recent = simulations
    ?.slice()
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )
    .slice(0, 6);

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
        className="flex items-center justify-between"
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
          Simulações Recentes
        </h2>
        <Link
          href="/simulations"
          style={{
            fontSize: "12px",
            color: "var(--text-link)",
            textDecoration: "none",
            transition: "color var(--transition-base)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.textDecoration = "underline";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.textDecoration = "none";
          }}
        >
          Ver todas &rarr;
        </Link>
      </div>

      {/* Loading */}
      {isLoading && (
        <div style={{ padding: "0 20px 16px" }}>
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="animate-pulse"
              style={{
                height: "40px",
                backgroundColor: "var(--bg-hover)",
                borderRadius: "var(--radius-sm)",
                marginBottom: "2px",
              }}
            />
          ))}
        </div>
      )}

      {/* Error */}
      {error && (
        <p
          style={{
            fontSize: "13px",
            color: "var(--status-error)",
            padding: "16px 20px",
          }}
        >
          Falha ao carregar as simulações. O backend está em execução?
        </p>
      )}

      {/* Empty state */}
      {recent && recent.length === 0 && (
        <div
          style={{
            padding: "40px 20px",
            textAlign: "center",
          }}
        >
          <p
            style={{
              fontSize: "13px",
              color: "var(--text-tertiary)",
            }}
          >
            Nenhuma simulação ainda.{" "}
            <Link
              href="/simulations/new"
              style={{
                color: "var(--text-link)",
                textDecoration: "none",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.textDecoration = "underline";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.textDecoration = "none";
              }}
            >
              Crie a primeira
            </Link>
          </p>
        </div>
      )}

      {/* Dense list rows */}
      {recent && recent.length > 0 && (
        <div>
          {recent.map((sim, i) => (
            <Link
              key={sim.id}
              href={`/simulations/${sim.id}`}
              className="flex items-center"
              style={{
                padding: "10px 20px",
                textDecoration: "none",
                cursor: "pointer",
                transition: "background-color 150ms ease",
                borderTop: "1px solid var(--border-subtle)",
                animation: `slide-up 350ms ease ${i * 40}ms both`,
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.backgroundColor = "var(--bg-hover)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.backgroundColor = "transparent";
              }}
            >
              {/* Status dot */}
              <span
                style={{
                  width: "8px",
                  height: "8px",
                  borderRadius: "50%",
                  backgroundColor:
                    STATUS_COLORS[sim.status] || "var(--text-tertiary)",
                  flexShrink: 0,
                }}
              />

              {/* Name */}
              <span
                className="truncate"
                style={{
                  fontSize: "14px",
                  color: "var(--text-primary)",
                  marginLeft: "12px",
                  flex: 1,
                  minWidth: 0,
                }}
              >
                {sim.name}
              </span>

              {/* Geometry type */}
              <span
                style={{
                  fontSize: "13px",
                  color: "var(--text-tertiary)",
                  marginLeft: "16px",
                  flexShrink: 0,
                }}
              >
                {capitalize(sim.geometry_type)}
              </span>

              {/* Relative time */}
              <span
                style={{
                  fontSize: "11px",
                  fontFamily: "var(--font-mono)",
                  color: "var(--text-tertiary)",
                  marginLeft: "20px",
                  flexShrink: 0,
                  minWidth: "56px",
                  textAlign: "right",
                }}
              >
                {relativeTime(sim.created_at)}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
