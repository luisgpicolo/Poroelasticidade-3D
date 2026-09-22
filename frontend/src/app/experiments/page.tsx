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
  Target,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { GlassPanel, MicroLabel } from "@/components/ui/hud";
import { ScrollableTable } from "@/components/analysis/scrollable-table";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { cn } from "@/lib/utils";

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

interface ComparisonData {
  experiments: ExperimentDetail[];
  metricKeys: string[];
  paramKeys: string[];
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

/** Fundo em alpha do próprio token (mesma técnica de --accent-subtle em globals.css); primeiro-plano sempre var(). */
const TAG_COLORS: Record<string, { bg: string; fg: string }> = {
  simulation: { bg: "rgba(45,212,191,0.15)", fg: "var(--accent-primary)" },
  surrogate_training: { bg: "rgba(34,211,238,0.15)", fg: "var(--status-running)" },
  sensitivity: { bg: "rgba(251,191,36,0.15)", fg: "var(--accent-warm)" },
  optimization: { bg: "rgba(52,211,153,0.15)", fg: "var(--status-success)" },
};

type SortKey = "id" | "name" | "tags" | "created_at" | "duration_s" | "status" | "key_metric";

/* ------------------------------------------------------------------ */
/*  Sub-components — instrumento (GlassPanel/MicroLabel)                */
/* ------------------------------------------------------------------ */

function SummaryTile({
  icon,
  label,
  value,
  toneClass = "text-primary",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  toneClass?: string;
}) {
  return (
    <GlassPanel className="flex flex-col gap-2 p-4">
      <div className="flex items-center gap-2">
        <span className={toneClass}>{icon}</span>
        <MicroLabel>{label}</MicroLabel>
      </div>
      <div className={cn("font-mono text-[22px] font-bold tabular-nums", toneClass)}>{value}</div>
    </GlassPanel>
  );
}

function Badge({
  children,
  bg,
  fg,
  className,
}: {
  children: React.ReactNode;
  bg?: string;
  fg?: string;
  className?: string;
}) {
  return (
    <span
      className={cn("inline-block rounded px-2 py-0.5 text-[11px] font-semibold capitalize", className)}
      style={bg || fg ? { background: bg, color: fg } : undefined}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function ExperimentsPage() {
  useStageIntent({ specimen: "current", hud: "minimal", surface: "glass-dock" });

  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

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
  const [comparisonData, setComparisonData] = useState<ComparisonData | null>(null);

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
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchExperiments();
  }, [fetchExperiments]);

  /* ── Sync (POST) ── */

  // O clique em "Sync Results" não devolvia nada: a rota responde 200 com
  // {status:"ok", message:"No experiments to sync — …"}, e essa mensagem era
  // descartada. Um botão que responde com silêncio é indistinguível de um
  // botão quebrado; agora o resultado da sincronização é sempre dito.
  const handleSync = async () => {
    setSyncing(true);
    setError(null);
    setSyncNotice(null);
    try {
      const res = await fetch("/api/v1/experiments", { method: "POST" });
      const data = await res.json();
      if (data.status === "ok") {
        await fetchExperiments();
        setSyncNotice(data.message || "Experiment index synced.");
      } else {
        setError(data.message || "Sync failed");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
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

  const thClass =
    "whitespace-nowrap border-b border-subtle text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-tertiary select-none";
  const tdClass = "whitespace-nowrap border-b border-subtle px-3.5 py-2 text-[13px] text-secondary";

  /* ── Render ── */

  if (loading) {
    return (
      <div className="flex h-[50vh] flex-col items-center justify-center gap-3 p-4">
        <Loader2 size={28} className="animate-spin text-accent" />
        <p className="text-secondary">Loading experiments...</p>
      </div>
    );
  }

  return (
    <ErrorBoundary name="Experiments">
      <div className="flex flex-col gap-5 p-4 sm:p-5">
        {/* ── Header ── */}
        <div data-guide="experiments-overview" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Database size={22} className="shrink-0 text-accent" />
            <div>
              <h1 className="hud m-0 text-[15px] font-semibold text-primary">Experiment Tracking</h1>
              <p className="m-0 mt-0.5 text-[12px] text-tertiary">
                MLOps — simulation, training, and optimization tracking
              </p>
            </div>
          </div>
          <Button variant="outline" onClick={handleSync} disabled={syncing}>
            {syncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            {syncing ? "Syncing..." : "Sync Results"}
          </Button>
        </div>

        {/* Educational explainer */}
        <Drilldown
          expanded={explainerOpen}
          onToggle={() => setExplainerOpen(!explainerOpen)}
          accentColor="var(--accent-primary)"
          detail={
            <>
              <DrilldownSection title="The concept">
                <p className="m-0 text-[13px] leading-[1.6] text-secondary">
                  Each experiment records an attempt to train an ML model. MLflow automatically tracks the hyperparameters used, metrics achieved, and generated artifacts (trained models and scalers). This allows any result to be reproduced and approaches to be compared.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Hyperparameters vs Metrics">
                <p className="m-0 text-[13px] leading-[1.6] text-secondary">
                  Hyperparameters are model settings (for example, number of layers and learning rate). You set them before training. Metrics are results (for example, R² and MAE) measured afterward. The goal is to find hyperparameters that maximize the metrics.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Comparison">
                <p className="m-0 text-[13px] leading-[1.6] text-secondary">
                  Select two or more experiments to compare them side by side. Check which achieved the best R², trained faster, or uses fewer parameters. A simpler model with comparable metrics is generally preferable.
                </p>
              </DrilldownSection>
            </>
          }
        >
          <p className="m-0 text-[13px] text-secondary">
              What experiments are and how to compare models
          </p>
        </Drilldown>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-[color:var(--status-error)]/30 bg-[rgba(248,113,113,0.1)] px-4 py-2.5 text-[13px] text-[color:var(--status-error)]">
            <AlertCircle size={16} className="shrink-0" />
            {error}
          </div>
        )}

        {syncNotice && (
          <p role="status" className="rounded-lg border border-subtle bg-surface px-4 py-2.5 text-[13px] text-secondary">
            {syncNotice}
          </p>
        )}

        {/* ── Summary tiles ── */}
        {summary && (
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <SummaryTile
              icon={<FlaskConical size={18} />}
              label="Total Experiments"
              value={summary.total_experiments.toString()}
              toneClass="text-accent"
            />
            <SummaryTile
              icon={<Clock size={18} />}
              label="Total Computation Time"
              value={formatDuration(summary.total_compute_time_s)}
              toneClass="text-[color:var(--status-running)]"
            />
            <SummaryTile
              icon={<Award size={18} />}
              label="Best R²"
              value={summary.best_r2 != null ? summary.best_r2.toFixed(4) : "—"}
              toneClass="text-[color:var(--accent-warm)]"
            />
            <SummaryTile
              icon={<Target size={18} />}
              label="Best Optimization"
              value={summary.best_optimization != null ? summary.best_optimization.toFixed(4) : "—"}
              toneClass="text-success"
            />
          </div>
        )}

        {/* ── Comparison controls ── */}
        {selectedIds.size >= 2 && (
          <div data-guide="experiments-compare" className="flex items-center gap-3 rounded-lg border border-accent-glow bg-accent-subtle px-4 py-2.5">
            <span className="text-[13px] text-secondary">
              {selectedIds.size} selected experiments
            </span>
            <Button variant="outline" size="sm" onClick={handleCompare} disabled={comparing}>
              {comparing ? <Loader2 size={14} className="animate-spin" /> : <BarChart3 size={14} />}
              Compare
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSelectedIds(new Set());
                setComparisonData(null);
              }}
            >
              Clear
            </Button>
          </div>
        )}

        {/* ── Comparison View ── */}
        {comparisonData && <ComparisonView data={comparisonData} />}

        {/* ── Experiment table ── */}
        <GlassPanel data-guide="experiments-list" className="overflow-hidden p-0">
          <ScrollableTable label="Tracked experiments" tone="elevated">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={cn(thClass, "px-3.5 py-2.5")}>
                  <span className="sr-only">Selection</span>
                </th>
                {(
                  [
                    ["id", "ID"],
                    ["name", "Name"],
                    ["tags", "Type"],
                    ["created_at", "Date"],
                    ["duration_s", "Duration"],
                    ["status", "Status"],
                    ["key_metric", "Metric"],
                  ] as [SortKey, string][]
                ).map(([key, label]) => (
                  <th key={key} className={cn(thClass, "p-0")}>
                    <button
                      type="button"
                      onClick={() => handleSort(key)}
                      aria-label={`Sort by ${label}`}
                      data-liquid=""
                      className="flex h-9 w-full items-center gap-1 whitespace-nowrap px-3.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-tertiary outline-none hover:text-primary focus-visible:text-primary focus-visible:shadow-[inset_0_0_0_2px_var(--accent-glow)]"
                    >
                      {label}
                      {sortKey === key ? (
                        sortAsc ? <ChevronUp size={12} /> : <ChevronDown size={12} />
                      ) : (
                        <ArrowUpDown size={10} className="opacity-30" />
                      )}
                    </button>
                  </th>
                ))}
                <th className={cn(thClass, "px-3.5 py-2.5")}>
                  <span className="sr-only">Expand</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 && (
                <tr>
                  <td colSpan={9} className="border-none p-5">
                    <OfflineInstrument
                      resource="Experiment Tracking (MLflow)"
                      message="No experiments in the index. Experiment tracking (MLflow) requires the Python backend; local results appear here once indexed."
                      alternative="sync local results with the button above"
                    />
                  </td>
                </tr>
              )}
              {sorted.map((exp) => {
                const isSelected = selectedIds.has(exp.id);
                const isExpanded = expandedExp === exp.id;
                return (
                  <React.Fragment key={exp.id}>
                    <tr
                      onClick={() => handleExpand(exp.id)}
                      className={cn(
                        "cursor-pointer border-l-2 transition-colors duration-150",
                        isSelected ? "border-l-accent bg-accent-subtle" : isExpanded ? "border-l-accent" : "border-l-transparent",
                        !isSelected && "hover:bg-hover",
                      )}
                    >
                      {/* Checkbox */}
                      <td className={tdClass} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(exp.id);
                          }}
                          aria-pressed={isSelected}
                          aria-label={isSelected ? `Remove ${exp.name} from selection` : `Add ${exp.name} to selection`}
                          data-liquid=""
                          className="flex h-9 w-9 items-center justify-center rounded-md text-tertiary outline-none hover:bg-hover focus-visible:bg-hover"
                        >
                          {isSelected ? (
                            <CheckSquare size={16} className="text-accent" />
                          ) : (
                            <Square size={16} />
                          )}
                        </button>
                      </td>
                      {/* ID */}
                      <td className={cn(tdClass, "font-mono text-[11px]")}>
                        {exp.id.slice(0, 20)}...
                      </td>
                      {/* Name */}
                      <td className={tdClass}>{exp.name}</td>
                      {/* Tags */}
                      <td className={tdClass}>
                        {(exp.tags ?? []).map((tag) => (
                          <Badge
                            key={tag}
                            bg={TAG_COLORS[tag]?.bg ?? "var(--bg-elevated)"}
                            fg={TAG_COLORS[tag]?.fg ?? "var(--text-secondary)"}
                          >
                            {tag.replace("_", " ")}
                          </Badge>
                        ))}
                      </td>
                      {/* Date */}
                      <td className={cn(tdClass, "text-[12px]")}>
                        {new Date(exp.created_at).toLocaleDateString("en-US")}{" "}
                        <span className="text-tertiary">
                          {new Date(exp.created_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </td>
                      {/* Duration */}
                      <td className={cn(tdClass, "font-mono text-[12px] tabular-nums")}>
                        {exp.duration_s != null ? formatDuration(exp.duration_s) : "—"}
                      </td>
                      {/* Status */}
                      <td className={tdClass}>
                        <Badge
                          bg={exp.status === "completed" ? "rgba(52,211,153,0.15)" : "rgba(248,113,113,0.15)"}
                          fg={exp.status === "completed" ? "var(--status-success)" : "var(--status-error)"}
                        >
                          {exp.status}
                        </Badge>
                      </td>
                      {/* Key metric */}
                      <td className={cn(tdClass, "font-mono text-[12px] tabular-nums")}>
                        {formatKeyMetric(exp.key_metric)}
                      </td>
                      {/* Expand indicator */}
                      <td className={tdClass}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleExpand(exp.id);
                          }}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `Collapse details for ${exp.name}` : `Expand details for ${exp.name}`}
                          data-liquid=""
                          className="flex h-9 w-9 items-center justify-center rounded-md text-tertiary outline-none hover:bg-hover focus-visible:bg-hover"
                        >
                          {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={9} className="border-b border-subtle p-0">
                          <div className="animate-[drilldown-in_200ms_ease_both] border-l border-accent-glow py-2 pb-3 pl-4 pr-4">
                            <DrilldownSection title="Hyperparameters">
                              {expandedDetail ? (
                                Object.keys(expandedDetail.params || {}).length > 0 ? (
                                  <div className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">
                                    {Object.entries(expandedDetail.params || {}).map(([k, v]) => (
                                      <div key={k} className="flex justify-between border-b border-subtle py-1">
                                        <span className="text-tertiary">{k}</span>
                                        <span className="font-mono text-[12px] text-primary">{JSON.stringify(v)}</span>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-[12px] text-tertiary">No parameters recorded</span>
                                )
                              ) : (
                                <div className="flex items-center text-[13px] text-tertiary">
                                  <Loader2 size={14} className="mr-2 animate-spin" />
                                  Loading...
                                </div>
                              )}
                            </DrilldownSection>

                            <DrilldownSection title="Metrics (R², MAE, RMSE, training_time)">
                              {expandedDetail ? (
                                Object.keys(expandedDetail.metrics || {}).length > 0 ? (
                                  <div className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">
                                    {Object.entries(expandedDetail.metrics || {}).map(([k, v]) => (
                                      <div key={k} className="flex justify-between border-b border-subtle py-1">
                                        <span className="text-tertiary">{k}</span>
                                        <span className="font-mono text-[12px] tabular-nums text-primary">
                                          {typeof v === "number" ? v.toFixed(6) : JSON.stringify(v)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-[12px] text-tertiary">No metrics recorded</span>
                                )
                              ) : (
                                <div className="flex items-center text-[13px] text-tertiary">
                                  <Loader2 size={14} className="mr-2 animate-spin" />
                                  Loading...
                                </div>
                              )}
                            </DrilldownSection>

                            {expandedDetail && (expandedDetail.artifacts ?? []).length > 0 && (
                              <DrilldownSection title="Artifacts">
                                {(expandedDetail.artifacts ?? []).map((a, i) => (
                                  <div key={i} className="py-0.5 font-mono text-[11px] text-secondary">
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
                );
              })}
            </tbody>
          </table>
          </ScrollableTable>
        </GlassPanel>
      </div>
    </ErrorBoundary>
  );
}

/* ------------------------------------------------------------------ */
/*  Comparison view                                                    */
/* ------------------------------------------------------------------ */

function ComparisonView({ data }: { data: ComparisonData }) {
  const { experiments, metricKeys, paramKeys } = data;
  const thClass =
    "whitespace-nowrap border-b border-subtle px-3.5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-tertiary select-none";
  const tdClass = "whitespace-nowrap border-b border-subtle px-3.5 py-2 text-[13px] text-secondary";

  return (
    <GlassPanel className="overflow-hidden p-0">
      <h3 className="m-0 border-b border-subtle px-4 py-3 text-[14px] font-semibold text-primary">
        Experiment Comparison
      </h3>

      {/* Parameter diff */}
      {paramKeys.length > 0 && (
        <>
          <div className="bg-black/10 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-tertiary">
            Parameters
          </div>
          <ScrollableTable label="Parameter comparison" tone="elevated">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={thClass}>Parameter</th>
                {experiments.map((e) => (
                  <th key={e.id} className={thClass}>
                    {e.name.slice(0, 30)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paramKeys.map((pk) => {
                const vals = experiments.map((e) => JSON.stringify(e.params?.[pk] ?? "—"));
                const allSame = vals.every((v) => v === vals[0]);
                return (
                  <tr key={pk}>
                    <td className={cn(tdClass, "font-medium")}>{pk}</td>
                    {experiments.map((e, i) => (
                      <td
                        key={e.id}
                        className={cn(
                          tdClass,
                          "font-mono text-[12px]",
                          allSame ? "text-tertiary" : "text-[color:var(--accent-warm)]",
                        )}
                      >
                        {vals[i]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
          </ScrollableTable>
        </>
      )}

      {/* Metrics comparison */}
      {metricKeys.length > 0 && (
        <>
          <div className="bg-black/10 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-tertiary">
            Metrics
          </div>
          <ScrollableTable label="Metric comparison" tone="elevated">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={thClass}>Metric</th>
                {experiments.map((e) => (
                  <th key={e.id} className={thClass}>
                    {e.name.slice(0, 30)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {metricKeys.map((mk) => {
                const numVals = experiments.map((e) => {
                  const v = e.metrics?.[mk];
                  return typeof v === "number" ? v : null;
                });
                const best = numVals.filter((v) => v != null);
                const maxVal = best.length > 0 ? Math.max(...(best as number[])) : null;
                return (
                  <tr key={mk}>
                    <td className={cn(tdClass, "font-medium")}>{mk}</td>
                    {experiments.map((e, i) => {
                      const v = e.metrics?.[mk];
                      const isBest = typeof v === "number" && v === maxVal && best.length > 1;
                      return (
                        <td
                          key={e.id}
                          className={cn(
                            tdClass,
                            "font-mono text-[12px] tabular-nums",
                            isBest ? "font-bold text-success" : "text-primary",
                          )}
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
          </ScrollableTable>
        </>
      )}
    </GlassPanel>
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
