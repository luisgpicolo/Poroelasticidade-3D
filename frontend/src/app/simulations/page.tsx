"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useState, useRef, useEffect, useCallback } from "react";
import { Plus, FlaskConical, Trash2 } from "lucide-react";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import { useSimulations, useDeleteSimulation } from "@/hooks/use-simulation";
import type { SimulationStatus } from "@/types/simulation";

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const STATUS_FILTERS = [
  { value: "all", label: "Todas" },
  { value: "completed", label: "Concluída" },
  { value: "running", label: "Executando" },
  { value: "pending", label: "Pendente" },
  { value: "failed", label: "Falhou" },
] as const;

const STATUS_LABELS: Record<SimulationStatus, string> = {
  completed: "Concluída",
  running: "Executando",
  pending: "Pendente",
  failed: "Falhou",
};

const STATUS_DOT_COLORS: Record<SimulationStatus, string> = {
  completed: "var(--status-success, #34d399)",
  running: "var(--status-running, #22d3ee)",
  pending: "var(--status-pending, #22d3ee)",
  failed: "var(--status-error, #f87171)",
};

const COLUMNS = [
  { label: "Nome", flex: "2.5" },
  { label: "Status", flex: "0.8" },
  { label: "Geometria", flex: "1.5" },
  { label: "Criada", flex: "1.2" },
  { label: "", flex: "0.4" },
] as const;

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function formatGeometry(
  type: string,
  params?: Record<string, number>,
): string {
  if (!params) return type;
  const dims = Object.values(params);
  if (dims.length === 3) {
    return `${type} ${dims[0]}×${dims[1]}×${dims[2]}m`;
  }
  return type;
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return "agora mesmo";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `há ${days} d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `há ${months} ${months === 1 ? "mês" : "meses"}`;
  const years = Math.floor(months / 12);
  return `há ${years} ${years === 1 ? "ano" : "anos"}`;
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function SimulationsPage() {
  const router = useRouter();
  const [activeFilter, setActiveFilter] = useState<SimulationStatus | "all">(
    "all",
  );
  const { data: simulations, isLoading, error } = useSimulations();
  const deleteSimulation = useDeleteSimulation();
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [expandedSim, setExpandedSim] = useState<string | null>(null);

  /* ---------- filter pill indicator refs ---------- */
  const pillContainerRef = useRef<HTMLDivElement>(null);
  const pillRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  const updateIndicator = useCallback(() => {
    const btn = pillRefs.current.get(activeFilter);
    const container = pillContainerRef.current;
    if (btn && container) {
      const cr = container.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      setIndicator({ left: br.left - cr.left, width: br.width });
    }
  }, [activeFilter]);

  useEffect(() => {
    updateIndicator();
    window.addEventListener("resize", updateIndicator);
    return () => window.removeEventListener("resize", updateIndicator);
  }, [updateIndicator]);

  /* ---------- data ---------- */
  const filtered =
    activeFilter === "all"
      ? simulations
      : simulations?.filter((s) => s.status === activeFilter);

  function handleDelete(e: React.MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    setDeleteTarget(id);
  }

  function confirmDelete() {
    if (deleteTarget) {
      deleteSimulation.mutate(deleteTarget);
      setDeleteTarget(null);
    }
  }

  /* ---------- render ---------- */
  return (
    <div style={{ padding: "32px 32px 48px" }}>
      {/* ---- Header ---- */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
        }}
      >
        <div>
          <h1
            style={{
              fontSize: 20,
              fontWeight: 600,
              color: "var(--text-primary)",
              margin: 0,
              lineHeight: 1.3,
            }}
          >
            Simulações
          </h1>
          <p
            style={{
              fontSize: 13,
              color: "var(--text-tertiary)",
              margin: "4px 0 0",
            }}
          >
            Gerencie e monitore suas simulações poroelásticas
          </p>
        </div>

        <Link
          href="/simulations/new"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "7px 14px",
            borderRadius: 6,
            backgroundColor: "var(--accent-primary)",
            color: "var(--bg-base, #000000)",
            fontSize: 13,
            fontWeight: 500,
            textDecoration: "none",
            whiteSpace: "nowrap",
            transition: "opacity 150ms",
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.opacity = "0.85";
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.opacity = "1";
          }}
        >
          <Plus size={15} strokeWidth={2.2} />
          Nova Simulação
        </Link>
      </div>

      {/* ---- Help drilldown ---- */}
      <div style={{ marginTop: 12, marginBottom: 4 }}>
        <Drilldown
          expanded={expandedSim === "__help"}
          onToggle={() => setExpandedSim(expandedSim === "__help" ? null : "__help")}
          accentColor="var(--accent-primary)"
          detail={
            <DrilldownSection>
              <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.6, margin: 0 }}>
                Cada simulação representa uma execução do solver poroelástico com parâmetros específicos. O status indica o progresso: <strong style={{ color: "var(--status-success)" }}>Concluída</strong> significa que o solver terminou com sucesso e os resultados estão disponíveis para visualização 3D. <strong style={{ color: "var(--status-running)" }}>Executando</strong> significa que o solver está processando — você pode acompanhar o progresso em tempo real. <strong style={{ color: "var(--status-error)" }}>Falhou</strong> indica um erro (parâmetros inválidos, timeout, etc). Clique em qualquer simulação para ver detalhes e expandir a configuração.
              </p>
            </DrilldownSection>
          }
        >
          <span style={{ fontSize: 12, color: "var(--text-tertiary)", cursor: "pointer" }}>Clique em uma simulação para explorar seus detalhes</span>
        </Drilldown>
      </div>

      {/* ---- Filter pills ---- */}
      <div
        ref={pillContainerRef}
        style={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: 2,
          marginTop: 24,
        }}
      >
        {/* sliding indicator */}
        <div
          aria-hidden
          style={{
            position: "absolute",
            top: 0,
            left: indicator.left,
            width: indicator.width,
            height: "100%",
            borderRadius: 6,
            backgroundColor: "var(--bg-active)",
            borderLeft: "2px solid var(--accent-primary)",
            transition: "left 200ms ease, width 200ms ease",
            pointerEvents: "none",
          }}
        />
        {STATUS_FILTERS.map((f) => {
          const isActive = activeFilter === f.value;
          return (
            <button
              key={f.value}
              ref={(el) => {
                if (el) pillRefs.current.set(f.value, el);
              }}
              onClick={() =>
                setActiveFilter(f.value as SimulationStatus | "all")
              }
              style={{
                position: "relative",
                zIndex: 1,
                padding: "6px 14px",
                borderRadius: 6,
                border: "none",
                background: "transparent",
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
                color: isActive
                  ? "var(--text-primary)"
                  : "var(--text-secondary)",
                transition: "color 150ms",
              }}
              onMouseEnter={(e) => {
                if (!isActive)
                  e.currentTarget.style.backgroundColor = "var(--bg-hover)";
              }}
              onMouseLeave={(e) => {
                if (!isActive)
                  e.currentTarget.style.backgroundColor = "transparent";
              }}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* ---- Loading skeleton ---- */}
      {isLoading && (
        <div style={{ marginTop: 20 }}>
          <div
            style={{
              display: "flex",
              padding: "0 16px",
              height: 32,
              alignItems: "center",
              gap: 8,
            }}
          >
            {COLUMNS.map((c, i) => (
              <div key={i} style={{ flex: c.flex }}>
                <div
                  style={{
                    width: 48,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: "var(--bg-hover)",
                  }}
                />
              </div>
            ))}
          </div>
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="animate-pulse"
              style={{
                display: "flex",
                alignItems: "center",
                padding: "0 16px",
                height: 44,
                gap: 8,
                borderBottom: "1px solid var(--border-subtle)",
              }}
            >
              <div style={{ flex: "2.5" }}>
                <div
                  style={{
                    width: `${60 + i * 12}px`,
                    height: 10,
                    borderRadius: 4,
                    backgroundColor: "var(--bg-hover)",
                  }}
                />
              </div>
              <div style={{ flex: "0.8" }}>
                <div
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    backgroundColor: "var(--bg-hover)",
                  }}
                />
              </div>
              <div style={{ flex: "1.5" }}>
                <div
                  style={{
                    width: 80,
                    height: 10,
                    borderRadius: 4,
                    backgroundColor: "var(--bg-hover)",
                  }}
                />
              </div>
              <div style={{ flex: "1.2" }}>
                <div
                  style={{
                    width: 44,
                    height: 10,
                    borderRadius: 4,
                    backgroundColor: "var(--bg-hover)",
                  }}
                />
              </div>
              <div style={{ flex: "0.4" }} />
            </div>
          ))}
        </div>
      )}

      {/* ---- Error state ---- */}
      {error && (
        <div
          style={{
            marginTop: 24,
            padding: "10px 14px",
            borderRadius: 6,
            fontSize: 13,
            backgroundColor:
              "color-mix(in srgb, var(--status-error) 8%, transparent)",
            border:
              "1px solid color-mix(in srgb, var(--status-error) 25%, transparent)",
            color: "var(--status-error)",
          }}
        >
          Falha ao carregar as simulações. Verifique se o backend está em execução.
        </div>
      )}

      {/* ---- Table ---- */}
      {filtered && filtered.length > 0 && (
        <div style={{ marginTop: 20 }}>
          {/* column headers */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "0 16px",
              height: 32,
              gap: 8,
            }}
          >
            {COLUMNS.map((c, i) => (
              <span
                key={i}
                style={{
                  flex: c.flex,
                  fontSize: 11,
                  fontWeight: 500,
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                  color: "var(--text-tertiary)",
                  userSelect: "none",
                }}
              >
                {c.label}
              </span>
            ))}
          </div>

          {/* rows */}
          {filtered.map((sim, idx) => {
            const statusAccent =
              sim.status === "completed" ? "var(--status-success, #34d399)" :
              sim.status === "running" ? "var(--status-running, #22d3ee)" :
              sim.status === "failed" ? "var(--status-error, #f87171)" :
              "var(--text-tertiary)";

            const geoParams = sim.geometry_parameters ?? {};
            const geoKeys = Object.keys(geoParams);
            const geoDims = geoKeys.length === 3
              ? `${Object.values(geoParams)[0]} × ${Object.values(geoParams)[1]} × ${Object.values(geoParams)[2]} m`
              : formatGeometry(sim.geometry_type, sim.geometry_parameters);

            return (
              <Drilldown
                key={sim.id}
                expanded={expandedSim === sim.id}
                onToggle={() => setExpandedSim(expandedSim === sim.id ? null : sim.id)}
                accentColor={statusAccent}
                detail={
                  <>
                    <DrilldownSection title="Configuração">
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 13 }}>
                        <div>
                          <span style={{ color: "var(--text-tertiary)" }}>Geometria: </span>
                          <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono, monospace)" }}>
                            {sim.geometry_type} ({geoDims})
                          </span>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 2, fontStyle: "italic" }}>
                            Dimensões do bloco de rocha simulado (comprimento × largura × altura)
                          </div>
                        </div>
                        <div>
                          <span style={{ color: "var(--text-tertiary)" }}>E (Young): </span>
                          <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono, monospace)" }}>
                            {sim.material_properties?.young_modulus?.toExponential(2) ?? "--"} Pa
                          </span>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 2, fontStyle: "italic" }}>
                            Rigidez da rocha — quanto maior, mais resistente à deformação
                          </div>
                        </div>
                        <div>
                          <span style={{ color: "var(--text-tertiary)" }}>ν (Poisson): </span>
                          <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono, monospace)" }}>
                            {sim.material_properties?.poisson_ratio ?? "--"}
                          </span>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 2, fontStyle: "italic" }}>
                            Expansão lateral quando comprimida (0 = nenhuma, 0.5 = incompressível)
                          </div>
                        </div>
                        <div>
                          <span style={{ color: "var(--text-tertiary)" }}>k (Permeabilidade): </span>
                          <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono, monospace)" }}>
                            {sim.material_properties?.permeability?.toExponential(2) ?? "--"} m/s
                          </span>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 2, fontStyle: "italic" }}>
                            Facilidade com que o fluido percola pela rocha
                          </div>
                        </div>
                        <div>
                          <span style={{ color: "var(--text-tertiary)" }}>Coef. de Biot: </span>
                          <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono, monospace)" }}>
                            {sim.material_properties?.biot_coefficient ?? "--"}
                          </span>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 2, fontStyle: "italic" }}>
                            Acoplamento entre pressão de poro e tensão mecânica (0 a 1)
                          </div>
                        </div>
                        <div>
                          <span style={{ color: "var(--text-tertiary)" }}>Porosidade: </span>
                          <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono, monospace)" }}>
                            {sim.material_properties?.porosity ?? "--"}
                          </span>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 2, fontStyle: "italic" }}>
                            Fração de vazios na rocha (0 = sólido puro, 1 = totalmente poroso)
                          </div>
                        </div>
                      </div>
                      <div style={{ marginTop: 10, padding: "8px 10px", borderRadius: 6, backgroundColor: "rgba(255,255,255,0.03)", border: "1px solid var(--border-subtle)" }}>
                        <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                          E = rigidez da rocha, ν = expansão lateral, k = permeabilidade
                        </span>
                      </div>
                    </DrilldownSection>

                    <DrilldownSection title="Status">
                      <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 13, marginBottom: 8 }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: "50%",
                            backgroundColor: STATUS_DOT_COLORS[sim.status],
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                          {STATUS_LABELS[sim.status]}
                        </span>
                        {sim.error_message && (
                          <span style={{ color: "var(--status-error, #f87171)", fontSize: 12 }}>
                            — {sim.error_message}
                          </span>
                        )}
                      </div>
                      {sim.status === "running" && (
                        <div style={{ marginTop: 4 }}>
                          <div style={{
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: "rgba(255,255,255,0.08)",
                            overflow: "hidden",
                          }}>
                            <div style={{
                              height: "100%",
                              width: `${(sim.progress ?? 0) * 100}%`,
                              backgroundColor: "var(--status-running, #22d3ee)",
                              borderRadius: 3,
                              transition: "width 300ms ease",
                            }} />
                          </div>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)", marginTop: 4, fontFamily: "var(--font-mono, monospace)" }}>
                            {sim.current_step ?? 0} / {sim.total_steps ?? "?"} passos ({((sim.progress ?? 0) * 100).toFixed(0)}%)
                          </div>
                        </div>
                      )}
                    </DrilldownSection>

                    <div style={{ marginTop: 12 }}>
                      <button
                        onClick={() => router.push(`/simulations/${sim.id}`)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "8px 16px",
                          borderRadius: 6,
                          border: "1px solid var(--border-subtle)",
                          background: "var(--bg-elevated)",
                          color: "var(--text-primary)",
                          fontSize: 13,
                          fontWeight: 500,
                          cursor: "pointer",
                          transition: "background 150ms",
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = "var(--bg-hover)"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = "var(--bg-elevated)"; }}
                      >
                        Abrir Detalhes Completos &rarr;
                      </button>
                    </div>
                  </>
                }
              >
                <div
                  className="group"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    padding: "0 16px",
                    height: 44,
                    gap: 8,
                    borderBottom: "1px solid var(--border-subtle)",
                    cursor: "pointer",
                    transition: "background-color 150ms",
                    animation: `sim-slide-up 300ms ${idx * 40}ms both`,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor = "var(--bg-hover)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = "transparent";
                  }}
                >
                  {/* Name */}
                  <span
                    style={{
                      flex: "2.5",
                      fontSize: 14,
                      fontWeight: 500,
                      color: "var(--text-primary)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {sim.name}
                  </span>

                  {/* Status dot */}
                  <span
                    style={{
                      flex: "0.8",
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        backgroundColor: STATUS_DOT_COLORS[sim.status],
                        flexShrink: 0,
                      }}
                    />
                  </span>

                  {/* Geometry */}
                  <span
                    style={{
                      flex: "1.5",
                      fontSize: 13,
                      color: "var(--text-tertiary)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {formatGeometry(sim.geometry_type, sim.geometry_parameters)}
                  </span>

                  {/* Created */}
                  <span
                    style={{
                      flex: "1.2",
                      fontSize: 13,
                      fontFamily: "var(--font-mono, monospace)",
                      color: "var(--text-tertiary)",
                    }}
                  >
                    {relativeTime(sim.created_at)}
                  </span>

                  {/* Delete */}
                  <span style={{ flex: "0.4", display: "flex", justifyContent: "flex-end" }}>
                    <button
                      onClick={(e) => handleDelete(e, sim.id)}
                      title="Excluir simulação"
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: 4,
                        border: "none",
                        borderRadius: 4,
                        background: "transparent",
                        color: "var(--text-tertiary)",
                        cursor: "pointer",
                        opacity: 0,
                        transition: "opacity 150ms, color 150ms",
                      }}
                      className="group-hover:!opacity-100"
                      onMouseEnter={(e) => {
                        e.currentTarget.style.color = "var(--status-error, #f87171)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.color = "var(--text-tertiary)";
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </span>
                </div>
              </Drilldown>
            );
          })}
        </div>
      )}

      {/* ---- Empty state ---- */}
      {filtered && filtered.length === 0 && !isLoading && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "80px 0",
            gap: 10,
            color: "var(--text-tertiary)",
          }}
        >
          <FlaskConical size={36} style={{ opacity: 0.35 }} />
          <p
            style={{
              fontSize: 14,
              fontWeight: 500,
              color: "var(--text-secondary)",
              margin: 0,
            }}
          >
            Nenhuma simulação ainda
          </p>
          <p style={{ fontSize: 13, margin: 0 }}>
            {activeFilter === "all"
              ? "Crie sua primeira simulação para começar."
              : `Nenhuma simulação com status “${STATUS_LABELS[activeFilter]}”.`}
          </p>
        </div>
      )}

      {deleteTarget && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 50,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "var(--bg-overlay, rgba(0, 0, 0, 0.92))",
          }}
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-default)",
              borderRadius: "var(--radius-lg, 8px)",
              padding: "24px",
              maxWidth: 400,
              width: "90%",
              boxShadow: "var(--shadow-lg, 0 8px 32px rgba(0, 0, 0, 0.8))",
            }}
          >
            <h3 style={{ fontSize: 16, fontWeight: 600, color: "var(--text-primary)", margin: "0 0 8px" }}>
              Excluir Simulação
            </h3>
            <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: "0 0 20px", lineHeight: 1.5 }}>
              Tem certeza de que deseja excluir a simulação{" "}
              <strong style={{ color: "var(--text-primary)" }}>
                {simulations?.find((s) => s.id === deleteTarget)?.name ?? deleteTarget}
              </strong>
              ? Esta ação não pode ser desfeita.
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                onClick={() => setDeleteTarget(null)}
                style={{
                  padding: "7px 14px",
                  borderRadius: 6,
                  border: "1px solid var(--border-default)",
                  background: "transparent",
                  color: "var(--text-secondary)",
                  fontSize: 13,
                  cursor: "pointer",
                }}
              >
                Cancelar
              </button>
              <button
                onClick={confirmDelete}
                style={{
                  padding: "7px 14px",
                  borderRadius: 6,
                  border: "none",
                  background: "var(--status-error, #f87171)",
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* keyframe for staggered row animation */}
      <style>{`
        @keyframes sim-slide-up {
          from {
            opacity: 0;
            transform: translateY(6px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  );
}
