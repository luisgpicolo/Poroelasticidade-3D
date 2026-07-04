"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import {
  Database,
  RefreshCw,
  Loader2,
  Clock,
  Award,
  FlaskConical,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  CheckSquare,
  Square,
  BarChart3,
  Zap,
  Target,
  BrainCircuit,
  AlertCircle,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface KeyMetric {
  r2?: number;
  mae?: number;
  speedup?: number;
  objective?: number;
  [key: string]: number | undefined;
}

interface Experiment {
  id: string;
  name: string;
  tags: string[];
  status: string;
  key_metric: KeyMetric;
  duration_s: number | null;
  created_at: string;
}

interface ExperimentDetail extends Experiment {
  params: Record<string, unknown>;
  metrics: Record<string, unknown>;
  artifacts: string[];
  updated_at: string;
}

interface Summary {
  total_experiments: number;
  total_compute_time_s: number;
  best_r2: number | null;
  best_optimization: number | null;
  by_type: Record<string, number>;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const TAG_COLORS: Record<string, { bg: string; fg: string }> = {
  simulation: { bg: "rgba(45,212,191,0.15)", fg: "#2dd4bf" },
  surrogate_training: { bg: "rgba(34,211,238,0.15)", fg: "#22d3ee" },
  sensitivity: { bg: "rgba(251,191,36,0.15)", fg: "#fbbf24" },
  optimization: { bg: "rgba(52,211,153,0.15)", fg: "#34d399" },
};

type SortKey = "id" | "name" | "tags" | "created_at" | "duration_s" | "status" | "key_metric";

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function ExperimentsPage() {
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sorting
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortAsc, setSortAsc] = useState(false);

  // Expansion
  const [expandedExp, setExpandedId] = useState<string | null>(null);
  const [expandedDetail, setExpandedDetail] = useState<ExperimentDetail | null>(null);

  // Educational explainer
  const [explainerOpen, setExplainerOpen] = useState(false);

  // Comparison selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [comparing, setComparing] = useState(false);
  const [comparisonData, setComparisonData] = useState<any>(null);

  /* ── Fetch ── */

  const fetchExperiments = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/experiments");
      const data = await res.json();
      if (data.status === "ok") {
        setExperiments(data.experiments || []);
        setSummary(data.summary || null);
        setError(null);
      } else {
        setError(data.message || "Failed to fetch experiments");
      }
    } catch (e: any) {
      setError(e.message || "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchExperiments();
  }, [fetchExperiments]);

  /* ── Sync (POST) ── */

  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/experiments", { method: "POST" });
      const data = await res.json();
      if (data.status === "ok") {
        await fetchExperiments();
      } else {
        setError(data.message || "Sync failed");
      }
    } catch (e: any) {
      setError(e.message || "Network error");
    } finally {
      setSyncing(false);
    }
  };

  /* ── Expand detail ── */

  const handleExpand = async (id: string) => {
    if (expandedExp === id) {
      setExpandedId(null);
      setExpandedDetail(null);
      return;
    }
    setExpandedId(id);
    setExpandedDetail(null);
    try {
      const res = await fetch(`/api/v1/experiments?id=${id}`);
      const data = await res.json();
      if (data.status === "ok") {
        setExpandedDetail(data.experiment);
      }
    } catch {
      /* ignore */
    }
  };

  /* ── Selection ── */

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /* ── Compare ── */

  const handleCompare = async () => {
    if (selectedIds.size < 2) return;
    setComparing(true);
    // Build comparison from loaded details
    const details: ExperimentDetail[] = [];
    for (const id of selectedIds) {
      try {
        const res = await fetch(`/api/v1/experiments?id=${id}`);
        const data = await res.json();
        if (data.status === "ok") details.push(data.experiment);
      } catch {
        /* skip */
      }
    }
    // Build comparison table
    const allMetrics = new Set<string>();
    const allParams = new Set<string>();
    for (const d of details) {
      Object.keys(d.metrics || {}).forEach((k) => allMetrics.add(k));
      Object.keys(d.params || {}).forEach((k) => allParams.add(k));
    }
    setComparisonData({
      experiments: details,
      metricKeys: Array.from(allMetrics).sort(),
      paramKeys: Array.from(allParams).sort(),
    });
    setComparing(false);
  };

  /* ── Sorting ── */

  const handleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(key === "name" || key === "id");
    }
  };

  const sorted = [...experiments].sort((a, b) => {
    const dir = sortAsc ? 1 : -1;
    switch (sortKey) {
      case "id":
        return dir * a.id.localeCompare(b.id);
      case "name":
        return dir * (a.name ?? "").localeCompare(b.name ?? "");
      case "tags":
        return dir * ((a.tags ?? [])[0] || "").localeCompare((b.tags ?? [])[0] || "");
      case "created_at":
        return dir * (new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      case "duration_s":
        return dir * ((a.duration_s || 0) - (b.duration_s || 0));
      case "status":
        return dir * (a.status ?? "").localeCompare(b.status ?? "");
      case "key_metric": {
        const va = Object.values(a.key_metric || {})[0] ?? 0;
        const vb = Object.values(b.key_metric || {})[0] ?? 0;
        return dir * ((va as number) - (vb as number));
      }
      default:
        return 0;
    }
  });

  /* ── Render ── */

  if (loading) {
    return (
      <div style={styles.center}>
        <Loader2 size={28} style={{ animation: "spin 1s linear infinite", color: "var(--accent-primary)" }} />
        <p style={{ color: "var(--text-secondary)", marginTop: 12 }}>Carregando experimentos...</p>
      </div>
    );
  }

  return (
    <ErrorBoundary name="Experiments">
    <div style={styles.page}>
      {/* ── Header ── */}
      <div style={styles.header}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Database size={24} style={{ color: "var(--accent-primary)" }} />
          <div>
            <h1 style={styles.title}>Rastreamento de Experimentos</h1>
            <p style={styles.subtitle}>MLOps — registro de simulações, treinamento e otimização</p>
          </div>
        </div>
        <button
          onClick={handleSync}
          disabled={syncing}
          style={{
            ...styles.btn,
            opacity: syncing ? 0.6 : 1,
          }}
        >
          {syncing ? (
            <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />
          ) : (
            <RefreshCw size={14} />
          )}
          {syncing ? "Sincronizando..." : "Sincronizar Resultados"}
        </button>
      </div>

      {/* Educational explainer */}
      <div style={{ marginBottom: 20 }}>
        <Drilldown
          expanded={explainerOpen}
          onToggle={() => setExplainerOpen(!explainerOpen)}
          accentColor="var(--accent-primary)"
          detail={
            <>
              <DrilldownSection title="O Conceito">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Cada experimento registra uma &apos;tentativa&apos; de treinar um modelo de ML. O MLflow rastreia automaticamente quais hiperparâmetros foram usados, quais métricas foram alcançadas, e quais artefatos (modelos treinados, scalers) foram gerados. Isso permite reproduzir qualquer resultado e comparar diferentes abordagens.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Hiperparâmetros vs Métricas">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Hiperparâmetros são as &apos;configurações&apos; do modelo (ex: número de camadas, taxa de aprendizado). Você os define ANTES do treinamento. Métricas são os &apos;resultados&apos; (ex: R², MAE). Você os mede DEPOIS. O objetivo é encontrar os hiperparâmetros que maximizam as métricas.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Comparação">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Ao selecionar dois ou mais experimentos, você pode compara-los lado a lado. Procure por: qual teve melhor R²? Qual treinou mais rápido? Qual usa menos parâmetros (mais simples)? Um modelo mais simples com métricas parecidas e geralmente preferivel.
                </p>
              </DrilldownSection>
            </>
          }
        >
          <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0 }}>
            O que são experimentos e como comparar modelos
          </p>
        </Drilldown>
      </div>

      {error && (
        <div style={styles.errorBanner}>
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      {/* ── Summary cards ── */}
      {summary && (
        <div style={styles.cardsRow}>
          <SummaryCard
            icon={<FlaskConical size={18} />}
            label="Total Experimentos"
            value={summary.total_experiments.toString()}
            color="var(--accent-primary)"
          />
          <SummaryCard
            icon={<Clock size={18} />}
            label="Tempo Total de Cálculo"
            value={formatDuration(summary.total_compute_time_s)}
            color="var(--status-running)"
          />
          <SummaryCard
            icon={<Award size={18} />}
            label="Melhor R²"
            value={summary.best_r2 != null ? summary.best_r2.toFixed(4) : "—"}
            color="var(--accent-warm)"
          />
          <SummaryCard
            icon={<Target size={18} />}
            label="Melhor Otimização"
            value={summary.best_optimization != null ? summary.best_optimization.toFixed(4) : "—"}
            color="var(--status-success)"
          />
        </div>
      )}

      {/* ── Comparison controls ── */}
      {selectedIds.size >= 2 && (
        <div style={styles.compareBar}>
          <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
            {selectedIds.size} experimentos selecionados
          </span>
          <button onClick={handleCompare} disabled={comparing} style={styles.btnCompare}>
            {comparing ? <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} /> : <BarChart3 size={14} />}
            Comparar
          </button>
          <button
            onClick={() => {
              setSelectedIds(new Set());
              setComparisonData(null);
            }}
            style={{ ...styles.btnCompare, background: "rgba(248,113,113,0.15)", color: "var(--status-error)" }}
          >
            Limpar
          </button>
        </div>
      )}

      {/* ── Comparison View ── */}
      {comparisonData && <ComparisonView data={comparisonData} />}

      {/* ── Experiment table ── */}
      <div style={styles.tableContainer}>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>
                <span style={{ width: 20 }} />
              </th>
              {(
                [
                  ["id", "ID"],
                  ["name", "Nome"],
                  ["tags", "Tipo"],
                  ["created_at", "Data"],
                  ["duration_s", "Duração"],
                  ["status", "Status"],
                  ["key_metric", "Métrica"],
                ] as [SortKey, string][]
              ).map(([key, label]) => (
                <th
                  key={key}
                  style={{ ...styles.th, cursor: "pointer" }}
                  onClick={() => handleSort(key)}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    {label}
                    {sortKey === key ? (
                      sortAsc ? (
                        <ChevronUp size={12} />
                      ) : (
                        <ChevronDown size={12} />
                      )
                    ) : (
                      <ArrowUpDown size={10} style={{ opacity: 0.3 }} />
                    )}
                  </span>
                </th>
              ))}
              <th style={styles.th} />
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr>
                <td colSpan={9} style={{ ...styles.td, textAlign: "center", padding: 32, color: "var(--text-tertiary)" }}>
                  Nenhum experimento encontrado. Clique em "Sincronizar Resultados" para indexar.
                </td>
              </tr>
            )}
            {sorted.map((exp) => (
              <React.Fragment key={exp.id}>
                <tr
                  className={selectedIds.has(exp.id) ? "exp-row exp-row-selected" : "exp-row"}
                  onClick={() => handleExpand(exp.id)}
                  style={{
                    background: selectedIds.has(exp.id) ? "var(--accent-subtle)" : undefined,
                    cursor: "pointer",
                    borderLeft: expandedExp === exp.id ? "2px solid var(--accent-primary)" : "2px solid transparent",
                    transition: "background 150ms, border-color 150ms",
                  }}
                >
                  {/* Checkbox */}
                  <td style={styles.td} onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={(e) => { e.stopPropagation(); toggleSelect(exp.id); }}
                      style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-tertiary)", padding: 0 }}
                    >
                      {selectedIds.has(exp.id) ? (
                        <CheckSquare size={16} style={{ color: "var(--accent-primary)" }} />
                      ) : (
                        <Square size={16} />
                      )}
                    </button>
                  </td>
                  {/* ID */}
                  <td style={{ ...styles.td, fontFamily: "var(--font-mono)", fontSize: 11 }}>
                    {exp.id.slice(0, 20)}...
                  </td>
                  {/* Name */}
                  <td style={styles.td}>{exp.name}</td>
                  {/* Tags */}
                  <td style={styles.td}>
                    {(exp.tags ?? []).map((tag) => (
                      <span
                        key={tag}
                        style={{
                          ...styles.badge,
                          background: TAG_COLORS[tag]?.bg ?? "var(--bg-elevated)",
                          color: TAG_COLORS[tag]?.fg ?? "var(--text-secondary)",
                        }}
                      >
                        {tag.replace("_", " ")}
                      </span>
                    ))}
                  </td>
                  {/* Date */}
                  <td style={{ ...styles.td, fontSize: 12 }}>
                    {new Date(exp.created_at).toLocaleDateString("pt-BR")}{" "}
                    <span style={{ color: "var(--text-tertiary)" }}>
                      {new Date(exp.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </td>
                  {/* Duration */}
                  <td style={{ ...styles.td, fontFamily: "var(--font-mono)", fontSize: 12 }}>
                    {exp.duration_s != null ? formatDuration(exp.duration_s) : "—"}
                  </td>
                  {/* Status */}
                  <td style={styles.td}>
                    <span
                      style={{
                        ...styles.badge,
                        background: exp.status === "completed" ? "rgba(52,211,153,0.15)" : "rgba(248,113,113,0.15)",
                        color: exp.status === "completed" ? "var(--status-success)" : "var(--status-error)",
                      }}
                    >
                      {exp.status}
                    </span>
                  </td>
                  {/* Key metric */}
                  <td style={{ ...styles.td, fontFamily: "var(--font-mono)", fontSize: 12 }}>
                    {formatKeyMetric(exp.key_metric)}
                  </td>
                  {/* Expand indicator */}
                  <td style={styles.td}>
                    {expandedExp === exp.id ? <ChevronUp size={16} style={{ color: "var(--text-tertiary)" }} /> : <ChevronDown size={16} style={{ color: "var(--text-tertiary)" }} />}
                  </td>
                </tr>
                {expandedExp === exp.id && (
                  <tr>
                    <td colSpan={9} style={{ padding: 0, borderBottom: "1px solid var(--border-subtle)" }}>
                      <div
                        style={{
                          borderLeft: "1px solid var(--accent-glow)",
                          marginLeft: 2,
                          paddingLeft: 16,
                          paddingRight: 16,
                          paddingTop: 8,
                          paddingBottom: 12,
                          animation: "drilldown-in 200ms ease both",
                        }}
                      >
                        <DrilldownSection title="Hiperparâmetros">
                          {expandedDetail ? (
                            Object.keys(expandedDetail.params || {}).length > 0 ? (
                              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 13 }}>
                                {Object.entries(expandedDetail.params || {}).map(([k, v]) => (
                                  <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                                    <span style={{ color: "var(--text-tertiary)" }}>{k}</span>
                                    <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: 12 }}>{JSON.stringify(v)}</span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>Nenhum parâmetro registrado</span>
                            )
                          ) : (
                            <div style={{ color: "var(--text-tertiary)", fontSize: 13 }}>
                              <Loader2 size={14} style={{ animation: "spin 1s linear infinite", display: "inline", marginRight: 8 }} />
                              Carregando...
                            </div>
                          )}
                        </DrilldownSection>

                        <DrilldownSection title="Métricas (R², MAE, RMSE, training_time)">
                          {expandedDetail ? (
                            Object.keys(expandedDetail.metrics || {}).length > 0 ? (
                              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 13 }}>
                                {Object.entries(expandedDetail.metrics || {}).map(([k, v]) => (
                                  <div key={k} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                                    <span style={{ color: "var(--text-tertiary)" }}>{k}</span>
                                    <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                                      {typeof v === "number" ? v.toFixed(6) : JSON.stringify(v)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>Nenhuma métrica registrada</span>
                            )
                          ) : (
                            <div style={{ color: "var(--text-tertiary)", fontSize: 13 }}>
                              <Loader2 size={14} style={{ animation: "spin 1s linear infinite", display: "inline", marginRight: 8 }} />
                              Carregando...
                            </div>
                          )}
                        </DrilldownSection>

                        {expandedDetail && (expandedDetail.artifacts ?? []).length > 0 && (
                          <DrilldownSection title="Artefatos">
                            {(expandedDetail.artifacts ?? []).map((a, i) => (
                              <div key={i} style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: "var(--text-secondary)", padding: "2px 0" }}>
                                {a}
                              </div>
                            ))}
                          </DrilldownSection>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <style>{`
        tr.exp-row:not(.exp-row-selected):hover{background:var(--bg-hover)}
      `}</style>
    </div>
    </ErrorBoundary>
  );
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

function SummaryCard({
  icon,
  label,
  value,
  color,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  color: string;
}) {
  return (
    <div style={styles.card}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span style={{ color }}>{icon}</span>
        <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{label}</span>
      </div>
      <div style={{ fontSize: 22, fontWeight: 700, color: "var(--text-primary)", fontFamily: "var(--font-mono)" }}>
        {value}
      </div>
    </div>
  );
}

function ExpandedDetail({ detail }: { detail: ExperimentDetail | null }) {
  if (!detail) {
    return (
      <div style={{ padding: "16px 24px", color: "var(--text-tertiary)", fontSize: 13 }}>
        <Loader2 size={14} style={{ animation: "spin 1s linear infinite", display: "inline", marginRight: 8 }} />
        Carregando detalhes...
      </div>
    );
  }

  return (
    <div style={{ padding: "16px 24px", background: "rgba(0,0,0,0.15)", borderTop: "1px solid var(--border-subtle)" }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
        {/* Parameters */}
        <div>
          <h4 style={{ fontSize: 12, fontWeight: 600, color: "var(--text-tertiary)", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Parâmetros
          </h4>
          <div style={styles.detailTable}>
            {Object.entries(detail.params || {}).map(([k, v]) => (
              <div key={k} style={styles.detailRow}>
                <span style={{ color: "var(--text-tertiary)" }}>{k}</span>
                <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                  {JSON.stringify(v)}
                </span>
              </div>
            ))}
            {Object.keys(detail.params || {}).length === 0 && (
              <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>Nenhum parâmetro registrado</span>
            )}
          </div>
        </div>

        {/* Metrics */}
        <div>
          <h4 style={{ fontSize: 12, fontWeight: 600, color: "var(--text-tertiary)", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Métricas
          </h4>
          <div style={styles.detailTable}>
            {Object.entries(detail.metrics || {}).map(([k, v]) => (
              <div key={k} style={styles.detailRow}>
                <span style={{ color: "var(--text-tertiary)" }}>{k}</span>
                <span style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono)", fontSize: 12 }}>
                  {typeof v === "number" ? v.toFixed(6) : JSON.stringify(v)}
                </span>
              </div>
            ))}
            {Object.keys(detail.metrics || {}).length === 0 && (
              <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>Nenhuma métrica registrada</span>
            )}
          </div>
        </div>
      </div>

      {/* Artifacts */}
      {(detail.artifacts ?? []).length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h4 style={{ fontSize: 12, fontWeight: 600, color: "var(--text-tertiary)", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Artefatos
          </h4>
          {(detail.artifacts ?? []).map((a, i) => (
            <div key={i} style={{ fontSize: 11, fontFamily: "var(--font-mono)", color: "var(--text-secondary)", padding: "2px 0" }}>
              {a}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ComparisonView({ data }: { data: any }) {
  const { experiments, metricKeys, paramKeys } = data as {
    experiments: ExperimentDetail[];
    metricKeys: string[];
    paramKeys: string[];
  };

  return (
    <div style={{ ...styles.tableContainer, marginBottom: 16 }}>
      <h3 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", padding: "12px 16px", margin: 0, borderBottom: "1px solid var(--border-subtle)" }}>
        Comparação de Experimentos
      </h3>

      {/* Parameter diff */}
      {paramKeys.length > 0 && (
        <>
          <div style={{ padding: "8px 16px", fontSize: 11, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.05em", background: "rgba(0,0,0,0.1)" }}>
            Parâmetros
          </div>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Parâmetro</th>
                {experiments.map((e) => (
                  <th key={e.id} style={styles.th}>
                    {e.name.slice(0, 30)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paramKeys.map((pk) => {
                const vals = experiments.map((e) => JSON.stringify((e.params as any)?.[pk] ?? "—"));
                const allSame = vals.every((v) => v === vals[0]);
                return (
                  <tr key={pk}>
                    <td style={{ ...styles.td, fontWeight: 500 }}>{pk}</td>
                    {experiments.map((e, i) => (
                      <td
                        key={e.id}
                        style={{
                          ...styles.td,
                          fontFamily: "var(--font-mono)",
                          fontSize: 12,
                          color: allSame ? "var(--text-tertiary)" : "#fbbf24",
                        }}
                      >
                        {vals[i]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      {/* Metrics comparison */}
      {metricKeys.length > 0 && (
        <>
          <div style={{ padding: "8px 16px", fontSize: 11, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.05em", background: "rgba(0,0,0,0.1)" }}>
            Métricas
          </div>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Métrica</th>
                {experiments.map((e) => (
                  <th key={e.id} style={styles.th}>
                    {e.name.slice(0, 30)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {metricKeys.map((mk) => {
                const numVals = experiments.map((e) => {
                  const v = (e.metrics as any)?.[mk];
                  return typeof v === "number" ? v : null;
                });
                const best = numVals.filter((v) => v != null);
                const maxVal = best.length > 0 ? Math.max(...(best as number[])) : null;
                return (
                  <tr key={mk}>
                    <td style={{ ...styles.td, fontWeight: 500 }}>{mk}</td>
                    {experiments.map((e, i) => {
                      const v = (e.metrics as any)?.[mk];
                      const isBest = typeof v === "number" && v === maxVal && best.length > 1;
                      return (
                        <td
                          key={e.id}
                          style={{
                            ...styles.td,
                            fontFamily: "var(--font-mono)",
                            fontSize: 12,
                            color: isBest ? "var(--status-success)" : "var(--text-primary)",
                            fontWeight: isBest ? 700 : 400,
                          }}
                        >
                          {typeof v === "number" ? v.toFixed(6) : JSON.stringify(v ?? "—")}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function formatDuration(seconds: number): string {
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function formatKeyMetric(km: KeyMetric | null | undefined): string {
  if (!km || Object.keys(km).length === 0) return "—";
  const parts: string[] = [];
  if (km.r2 != null) parts.push(`R²=${km.r2.toFixed(4)}`);
  if (km.mae != null) parts.push(`MAE=${km.mae.toFixed(4)}`);
  if (km.speedup != null) parts.push(`${km.speedup.toFixed(0)}x`);
  if (km.objective != null) parts.push(`obj=${km.objective.toFixed(4)}`);
  if (parts.length === 0) {
    const entries = Object.entries(km);
    if (entries.length === 0) return "—";
    const [k, v] = entries[0];
    return `${k}=${typeof v === "number" ? v.toFixed(4) : v}`;
  }
  return parts.join(" | ");
}

/* ------------------------------------------------------------------ */
/*  Styles                                                             */
/* ------------------------------------------------------------------ */

const styles: Record<string, React.CSSProperties> = {
  page: {
    padding: "24px 32px",
    maxWidth: 1400,
    margin: "0 auto",
  },
  center: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "60vh",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 24,
  },
  title: {
    fontSize: 22,
    fontWeight: 700,
    color: "var(--text-primary)",
    margin: 0,
  },
  subtitle: {
    fontSize: 13,
    color: "var(--text-tertiary)",
    margin: 0,
    marginTop: 2,
  },
  btn: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "8px 16px",
    borderRadius: 8,
    border: "1px solid var(--border-subtle)",
    background: "var(--bg-elevated)",
    color: "var(--text-primary)",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    transition: "background 150ms",
  },
  cardsRow: {
    display: "grid",
    gridTemplateColumns: "repeat(4, 1fr)",
    gap: 16,
    marginBottom: 24,
  },
  card: {
    padding: "16px 20px",
    borderRadius: 10,
    border: "1px solid var(--border-subtle)",
    background: "var(--bg-surface)",
  },
  errorBanner: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "10px 16px",
    marginBottom: 16,
    borderRadius: 8,
    background: "rgba(248,113,113,0.1)",
    border: "1px solid rgba(248,113,113,0.25)",
    color: "var(--status-error)",
    fontSize: 13,
  },
  compareBar: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "10px 16px",
    marginBottom: 16,
    borderRadius: 8,
    background: "var(--accent-subtle)",
    border: "1px solid var(--accent-glow)",
  },
  btnCompare: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "6px 14px",
    borderRadius: 6,
    border: "none",
    background: "var(--accent-subtle)",
    color: "var(--accent-primary)",
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
  },
  tableContainer: {
    borderRadius: 10,
    border: "1px solid var(--border-subtle)",
    background: "var(--bg-surface)",
    overflow: "auto",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: 13,
  },
  th: {
    padding: "10px 14px",
    textAlign: "left" as const,
    fontSize: 11,
    fontWeight: 600,
    color: "var(--text-tertiary)",
    textTransform: "uppercase" as const,
    letterSpacing: "0.04em",
    borderBottom: "1px solid var(--border-subtle)",
    whiteSpace: "nowrap" as const,
    userSelect: "none" as const,
  },
  td: {
    padding: "8px 14px",
    borderBottom: "1px solid var(--border-subtle)",
    color: "var(--text-secondary)",
    fontSize: 13,
    whiteSpace: "nowrap" as const,
  },
  badge: {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: 4,
    fontSize: 11,
    fontWeight: 600,
    textTransform: "capitalize" as const,
  },
  detailTable: {
    display: "flex",
    flexDirection: "column" as const,
    gap: 4,
  },
  detailRow: {
    display: "flex",
    justifyContent: "space-between",
    padding: "4px 0",
    borderBottom: "1px solid rgba(255,255,255,0.04)",
    fontSize: 13,
  },
};
