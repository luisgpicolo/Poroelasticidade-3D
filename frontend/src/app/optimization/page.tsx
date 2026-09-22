"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import {
  Scatter,
  LineChart,
  Line,
  ComposedChart,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ZAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceDot,
  Cell,
} from "recharts";
import { interpolateTurbo } from "d3-scale-chromatic";
import {
  Target,
  Play,
  Loader2,
  AlertCircle,
  TrendingDown,
  Shield,
  BarChart3,
  Hash,
  Clock,
} from "lucide-react";
import { InstrumentTooltip } from "@/components/charts/instrument-tooltip";
import { gridProps, axisProps, barCursor, crosshairCursor, seriesColor } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { MicroLabel } from "@/components/ui/hud";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { ScrollableTable } from "@/components/analysis/scrollable-table";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface TrialRecord {
  number: number;
  params: Record<string, number>;
  displacement: number | null;
  consolidation_time: number | null;
  state: string;
}

interface ParetoPoint {
  params: Record<string, number>;
  displacement: number;
  consolidation_time: number;
}

interface BestSolution {
  params: Record<string, number>;
  value: number;
  trial_number: number;
}

interface OptimizationResults {
  n_trials: number;
  elapsed_seconds: number;
  pareto_front: ParetoPoint[];
  best_min_displacement: BestSolution;
  best_max_consolidation: BestSolution;
  all_trials: TrialRecord[];
  optimization_history: { trial: number; best_displacement: number | null }[];
  parameter_importance: {
    displacement: Record<string, number>;
    consolidation_time: Record<string, number>;
  };
}

interface StatusResponse {
  status: "idle" | "running" | "completed" | "error";
  progress: number;
  message?: string;
  phase?: string;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const mono = "var(--font-mono, monospace)";

const PARAM_LABELS: Record<string, string> = {
  permeability: "Permeability (k)",
  young_modulus: "Young’s modulus (E)",
  biot_coefficient: "Biot coefficient (alpha)",
  porosity: "Porosity (phi)",
  poisson_ratio: "Poisson’s ratio (nu)",
};

const PARAM_UNITS: Record<string, string> = {
  permeability: "m^2",
  young_modulus: "Pa",
  biot_coefficient: "",
  porosity: "",
  poisson_ratio: "",
};

/** Tom (borda/ícone/valor) por card de melhor solução — sempre um token semântico. */
const TONE_TEXT: Record<"success" | "accent", string> = {
  success: "text-success",
  accent: "text-accent",
};

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? "";

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${url}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(body || `Request failed: ${res.status}`);
  }
  return res.json();
}

function formatSci(v: number | null | undefined, digits = 4): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (Math.abs(v) < 0.01 || Math.abs(v) > 1e6) return v.toExponential(digits);
  return v.toFixed(digits);
}

function formatParam(name: string, value: number): string {
  if (name === "permeability" || name === "young_modulus") {
    return value.toExponential(3);
  }
  return value.toFixed(4);
}

/** Legenda-gradiente horizontal gerada do MESMO interpolador Turbo (Restrição 6: único colormap). */
function TurboLegend({ maxTrial }: { maxTrial: number }) {
  const stops = Array.from({ length: 24 }, (_, i) => {
    const t = i / 23;
    return `${interpolateTurbo(t)} ${(t * 100).toFixed(0)}%`;
  }).join(", ");
  return (
    <div className="mt-2 flex items-center gap-2">
      <span className="font-mono text-[10px] text-tertiary">trial 0</span>
      <div
        className="h-1.5 w-[120px] rounded-full"
        style={{ background: `linear-gradient(90deg, ${stops})` }}
      />
      <span className="font-mono text-[10px] text-tertiary">{maxTrial}</span>
    </div>
  );
}

interface DiamondProps {
  cx?: number;
  cy?: number;
}

/** Losango âmbar para os pontos Pareto-ótimos. */
function ParetoDiamond({ cx, cy }: DiamondProps) {
  if (cx == null || cy == null) return null;
  const s = 6;
  return (
    <path
      d={`M ${cx} ${cy - s} L ${cx + s} ${cy} L ${cx} ${cy + s} L ${cx - s} ${cy} Z`}
      fill="var(--accent-warm)"
      stroke="var(--accent-warm)"
      strokeWidth={1}
      className="drop-shadow-[0_0_4px_rgba(251,191,36,0.4)]"
    />
  );
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

function Card({ children, className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...props} className={cn("rounded-lg border border-subtle bg-surface p-5", className)}>
      {children}
    </div>
  );
}

function CardTitle({
  icon: Icon,
  children,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex items-center gap-2">
      <Icon size={15} className="text-accent" />
      <h2 className="text-[14px] font-semibold text-primary">{children}</h2>
    </div>
  );
}

function CardHint({ children }: { children: React.ReactNode }) {
  return <p className="mb-3 text-[11px] text-tertiary">{children}</p>;
}

function ProgressBar({ progress }: { progress: number }) {
  const pct = Math.min(100, Math.max(0, progress));
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative h-0.5 flex-1 overflow-hidden bg-default">
        <div
          className="absolute inset-y-0 left-0 w-full origin-left bg-running transition-transform duration-300 ease-out"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
      <span className="w-11 shrink-0 text-right font-mono text-[11px] text-secondary tabular-nums">
        {pct.toFixed(1)}%
      </span>
    </div>
  );
}

function BestSolutionCard({
  title,
  icon: Icon,
  tone,
  label,
  value,
  params,
}: {
  title: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tone: "success" | "accent";
  label: string;
  value: number;
  params: Record<string, number>;
}) {
  return (
    <Card>
      <div className="mb-3.5 flex items-center gap-2">
        <Icon size={16} className={TONE_TEXT[tone]} />
        <h3 className="text-[13px] font-semibold text-primary">{title}</h3>
      </div>
      <div className="mb-1">
        <MicroLabel>{label}</MicroLabel>
      </div>
      <div className={cn("mb-3.5 font-mono text-[22px] font-bold tabular-nums", TONE_TEXT[tone])}>
        {formatSci(value)}
      </div>
      <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {Object.entries(params != null && typeof params === "object" ? params : {}).map(([k, v]) => (
          <div key={k} className="font-mono text-[11px]">
            <span className="text-tertiary">
              {PARAM_LABELS[k]?.split(" (")[0] ?? k}:{" "}
            </span>
            <span className="text-secondary">
              {formatParam(k, typeof v === "number" ? v : 0)}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/*  Table style helpers                                                */
/* ------------------------------------------------------------------ */

const thClass =
  "whitespace-nowrap px-1.5 py-2 text-right text-[10px] font-semibold tracking-[0.05em] text-tertiary uppercase";
const tdClass =
  "whitespace-nowrap px-1.5 py-1.5 text-right text-secondary tabular-nums";
const tdStateClass = cn(tdClass, "text-left");

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function OptimizationPage() {
  useStageIntent({ specimen: "current", hud: "minimal", surface: "glass-dock" });

  const [status, setStatus] = useState<
    "idle" | "running" | "completed" | "error"
  >("idle");
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState("");
  const [results, setResults] = useState<OptimizationResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Page index for trial table pagination
  const [trialPage, setTrialPage] = useState(0);
  const trialsPerPage = 20;
  const [expandedTrial, setExpandedTrial] = useState<number | null>(null);
  const [expandedHelp, setExpandedHelp] = useState(false);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // Try to load existing results on mount
  useEffect(() => {
    fetchJson<OptimizationResults & { status: string }>("/api/v1/optimization")
      .then((data) => {
        if (data && data.status === "ok" && data.pareto_front?.length) {
          setResults(data);
          setStatus("completed");
        }
      })
      .catch(() => {});
  }, []);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const startPolling = useCallback(() => {
    stopPolling();
    pollRef.current = setInterval(async () => {
      try {
        const s = await fetchJson<StatusResponse>(
          "/api/v1/optimization/status"
        );
        setProgress(s.progress ?? 0);
        setStatusMsg(
          s.phase
            ? `${s.phase} - ${(s.progress ?? 0).toFixed(0)}%`
            : s.message ?? ""
        );

        if (s.status === "completed") {
          stopPolling();
          const data = await fetchJson<
            OptimizationResults & { status: string }
          >("/api/v1/optimization");
          if (data && typeof data === "object") {
            setResults(data);
          }
          setStatus("completed");
        } else if (s.status === "error") {
          stopPolling();
          setStatus("error");
          setError(s.message ?? "Optimization failed");
        }
      } catch {
        stopPolling();
        setStatus("error");
        setError("Failed to check optimization status");
      }
    }, 2000);
  }, [stopPolling]);

  const handleRun = async () => {
    setStatus("running");
    setProgress(0);
    setError(null);
    setStatusMsg("Starting optimization...");

    try {
      await fetchJson("/api/v1/optimization", { method: "POST" });
      startPolling();
    } catch (err) {
      setStatus("error");
      setError(
        err instanceof Error ? err.message : "Failed to start optimization"
      );
    }
  };

  /* derived data */
  const paretoSet = new Set(
    Array.isArray(results?.pareto_front)
      ? results.pareto_front
          .filter((p) => p != null)
          .map(
            (p) => `${(p.displacement ?? 0).toFixed(8)}_${(p.consolidation_time ?? 0).toFixed(8)}`
          )
      : []
  );

  const scatterData = Array.isArray(results?.all_trials)
    ? results.all_trials
        .filter(
          (t) =>
            t != null &&
            t.displacement != null &&
            t.consolidation_time != null &&
            t.state === "COMPLETE"
        )
        .map((t) => ({
          x: t.displacement!,
          y: t.consolidation_time!,
          trial: t.number,
          isPareto: paretoSet.has(
            `${t.displacement!.toFixed(8)}_${t.consolidation_time!.toFixed(8)}`
          ),
        }))
    : [];

  const maxTrial = results?.n_trials ?? 1;

  // Pontos não-Pareto (coloridos por recência) e Pareto (losango) separados
  const nonParetoData = scatterData.filter((d) => !d.isPareto);
  const paretoData = scatterData
    .filter((d) => d.isPareto)
    .sort((a, b) => a.x - b.x);

  const bestMinPoint = paretoData.length
    ? paretoData.reduce((m, d) => (d.x < m.x ? d : m), paretoData[0])
    : null;
  const bestMaxPoint = paretoData.length
    ? paretoData.reduce((m, d) => (d.y > m.y ? d : m), paretoData[0])
    : null;

  // Importance bar data. Um índice de Sobol vive em [0, 1]; o estimador de
  // Monte Carlo devolve pequenos negativos por ruído e, desenhados, empurravam
  // o eixo para "-0.0065" e faziam a barra sumir. O valor bruto continua no
  // tooltip via `raw`, e a nota sob o gráfico avisa do truncamento.
  const importanceData = (objective: "displacement" | "consolidation_time") => {
    const raw = results?.parameter_importance?.[objective];
    const imp = (raw != null && typeof raw === "object") ? raw : {};
    return Object.entries(imp)
      .map(([k, v]) => {
        const signed = typeof v === "number" && Number.isFinite(v) ? v : 0;
        return {
          name: PARAM_LABELS[k]?.split(" (")[0] ?? k,
          value: Math.max(0, signed),
          signed,
          key: k,
        };
      })
      .sort((a, b) => b.value - a.value);
  };

  const importanceHasNegative = (
    objective: "displacement" | "consolidation_time",
  ) => importanceData(objective).some((entry) => entry.signed < 0);

  // Best trial number for highlighting
  const bestTrialNumber = results?.best_min_displacement?.trial_number ?? null;

  // Paginated trials
  const allTrials = Array.isArray(results?.all_trials) ? results.all_trials : [];
  const totalPages = Math.max(1, Math.ceil(allTrials.length / trialsPerPage));
  const paginatedTrials = allTrials.slice(
    trialPage * trialsPerPage,
    (trialPage + 1) * trialsPerPage
  );

  return (
    <ErrorBoundary name="Optimization">
      <div className="flex flex-col gap-5 p-5">
        {/* Header */}
        <div data-guide="optimization-overview">
          <div className="flex items-center gap-2.5">
            <Target size={16} className="text-accent" />
            <h1 className="text-[14px] font-semibold text-primary">
              Multi-objective Optimization
            </h1>
          </div>
          <p className="mt-1.5 max-w-[620px] text-[12px] text-tertiary">
            Deterministic search (seeded quasi-random sampling) over the Terzaghi
            analytical solver, with non-dominated sorting for the Pareto front.
            Objective 1: minimize subsidence. Objective 2: maximize consolidation
            time. (Bayesian optimization/Optuna requires the Python backend.)
          </p>
        </div>

        {/* Educational explainer */}
        <Drilldown
          expanded={expandedHelp}
          onToggle={() => setExpandedHelp(!expandedHelp)}
          accentColor="var(--accent-primary, #2dd4bf)"
          detail={
            <div className="flex flex-col gap-3">
              <DrilldownSection title="The Concept" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  You want parameter combinations that minimize subsidence or maximize consolidation time. This deployment runs what it says in the header: a deterministic, seeded quasi-random sweep of 200 samples over the analytical Terzaghi solver, followed by non-dominated sorting. It does not learn from previous trials — adaptive Bayesian optimization (Optuna/BoTorch) needs the Python backend and is listed below as an unavailable channel.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Trials and Convergence" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  Each trial is one evaluation of the analytical solver with a different parameter set. The convergence chart is a running minimum: it can only step down, and a long flat stretch means the sweep found nothing better, not that it decided to stop exploring. Because sampling is seeded, re-running produces the same trials.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Pareto Front" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  With more than one objective (for example, minimizing displacement and time), there is no single perfect solution. Instead, there is a set of solutions where improving one objective worsens another. This is the Pareto front. Each point is optimal because no other solution is better in every objective.
                </p>
              </DrilldownSection>
            </div>
          }
        >
          <div
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-2.5 transition-colors",
              expandedHelp && "bg-accent/6"
            )}
          >
            <span className="text-[13px] text-secondary">
              How this deterministic search works and how to read the results
            </span>
            <span
              className={cn(
                "ml-auto text-[10px] text-tertiary transition-transform duration-200",
                expandedHelp && "rotate-180"
              )}
            >
              &#9660;
            </span>
          </div>
        </Drilldown>

        {/* Run Optimization */}
        <Card data-guide="optimization-run">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="mb-1 text-[14px] font-semibold text-primary">
                Run Optimization
              </div>
              <div className="text-[12px] text-tertiary">
                {status === "running"
                  ? statusMsg || `Progress: ${(progress ?? 0).toFixed(0)}%`
                  : status === "completed"
                    ? "Optimization completed. Click to run again."
                    : status === "error"
                      ? error ?? "Optimization error."
                      : "200 deterministic samples over the analytical solver. Click to run."}
              </div>
            </div>

            <Button
              variant="primary"
              onClick={handleRun}
              disabled={status === "running"}
            >
              {status === "running" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}
              {status === "running"
                ? "Running..."
                : "Run Optimization"}
            </Button>
          </div>

          {status === "running" && (
            <div className="mt-3">
              <ProgressBar progress={progress} />
            </div>
          )}

          {status === "error" && (
            <div className="mt-3 flex items-center gap-1.5 text-[12px] text-error">
              <AlertCircle size={14} />
              {error}
            </div>
          )}
        </Card>

        {/* Canais que requerem backend Python */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <OfflineInstrument
            resource="Bayesian Optimization (BoTorch)"
            message="Bayesian optimization (BoTorch) requires the Python backend and is unavailable in this deployment."
            alternative="deterministic search /api/v1/optimization"
          />
          <OfflineInstrument
            resource="Evolutionary Optimization (NSGA-II)"
            message="Evolutionary optimization (NSGA-II) requires the Python backend and is unavailable in this deployment."
            alternative="deterministic search /api/v1/optimization"
          />
        </div>

        {/* Idle state */}
        {status === "idle" && !results && (
          <div className="py-16 text-center text-[14px] text-tertiary">
            No results available. Run optimization to view the Pareto front.
          </div>
        )}

        {/* Results */}
        {results && (
          <>
            {/* Row 1: Pareto Front + Convergence */}
            <div data-guide="optimization-results" className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              {/* Pareto Front scatter */}
              <Card>
                <CardTitle icon={Target}>Pareto front</CardTitle>
                <CardHint>
                  Each point is a trial. Pareto-optimal points are drawn as larger amber diamonds.
                </CardHint>
                <div className="chart-reveal h-[320px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      margin={{ top: 10, right: 20, bottom: 24, left: 28 }}
                    >
                      <CartesianGrid {...gridProps} />
                      {/* Sem tickFormatter os ticks saíam como floats crus
                          ("0.00020966914149500498"). Deslocamentos aqui são da
                          ordem de 1e-4 m: notação científica é a leitura certa. */}
                      <XAxis
                        type="number"
                        dataKey="x"
                        name="Max. Displacement"
                        domain={["dataMin", "dataMax"]}
                        tickCount={5}
                        tickFormatter={(v: number) =>
                          Number.isFinite(v) ? v.toExponential(2) : ""
                        }
                        {...axisProps}
                        label={{
                          value: "Max. displacement (m)",
                          position: "insideBottom",
                          offset: -14,
                          style: {
                            fill: "var(--text-tertiary)",
                            fontSize: 11,
                            fontFamily: mono,
                          },
                        }}
                      />
                      <YAxis
                        type="number"
                        dataKey="y"
                        name="Consolidation Time"
                        width={68}
                        tickFormatter={(v: number) =>
                          Number.isFinite(v) ? v.toExponential(1) : ""
                        }
                        {...axisProps}
                        label={{
                          value: "t_consol (s)",
                          angle: -90,
                          position: "insideLeft",
                          offset: -14,
                          style: {
                            fill: "var(--text-tertiary)",
                            fontSize: 11,
                            fontFamily: mono,
                            textAnchor: "middle",
                          },
                        }}
                      />
                      <ZAxis range={[36, 36]} />
                      <Tooltip content={<InstrumentTooltip />} cursor={crosshairCursor} />
                      {/* Trials não-Pareto coloridos por recência (Turbo — único colormap) */}
                      <Scatter data={nonParetoData} name="Trials" isAnimationActive={false}>
                        {nonParetoData.map((entry, index) => (
                          <Cell
                            key={index}
                            fill={interpolateTurbo(entry.trial / maxTrial)}
                            fillOpacity={0.6}
                          />
                        ))}
                      </Scatter>
                      {/* Pareto front: pontos losango âmbar ligados por linha teal tracejada */}
                      <Scatter
                        data={paretoData}
                        name="Pareto"
                        shape={<ParetoDiamond />}
                        line={{ stroke: "var(--accent-primary)", strokeWidth: 1.5, strokeDasharray: "4 4" }}
                        lineType="joint"
                        isAnimationActive={false}
                      />
                      {bestMinPoint && (
                        <ReferenceDot
                          x={bestMinPoint.x}
                          y={bestMinPoint.y}
                          r={4}
                          fill="var(--status-success)"
                          stroke="var(--bg-base)"
                          strokeWidth={1}
                          label={{ value: "min displ.", position: "top", fill: "var(--text-tertiary)", fontSize: 9, fontFamily: mono }}
                        />
                      )}
                      {bestMaxPoint && (
                        <ReferenceDot
                          x={bestMaxPoint.x}
                          y={bestMaxPoint.y}
                          r={4}
                          fill="var(--accent-primary)"
                          stroke="var(--bg-base)"
                          strokeWidth={1}
                          label={{ value: "max consolidation", position: "bottom", fill: "var(--text-tertiary)", fontSize: 9, fontFamily: mono }}
                        />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
                <TurboLegend maxTrial={maxTrial} />
              </Card>

              {/* Optimization History (convergence) */}
              <Card>
                <CardTitle icon={TrendingDown}>
                  Convergence History
                </CardTitle>
                <CardHint>
                  Best displacement found across trials.
                </CardHint>
                <div className="chart-reveal h-[320px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={Array.isArray(results.optimization_history) ? results.optimization_history : []}
                      margin={{ top: 10, right: 20, bottom: 24, left: 28 }}
                    >
                      <CartesianGrid {...gridProps} />
                      <XAxis
                        dataKey="trial"
                        {...axisProps}
                        label={{
                          value: "Trial",
                          position: "insideBottom",
                          offset: -14,
                          style: {
                            fill: "var(--text-tertiary)",
                            fontSize: 11,
                            fontFamily: mono,
                          },
                        }}
                      />
                      <YAxis
                        width={68}
                        tickFormatter={(v: number) =>
                          Number.isFinite(v) ? v.toExponential(1) : ""
                        }
                        {...axisProps}
                        label={{
                          value: "best u_z (m)",
                          angle: -90,
                          position: "insideLeft",
                          offset: -14,
                          style: {
                            fill: "var(--text-tertiary)",
                            fontSize: 11,
                            fontFamily: mono,
                            textAnchor: "middle",
                          },
                        }}
                      />
                      <Tooltip content={<InstrumentTooltip />} cursor={crosshairCursor} />
                      <Line
                        type="stepAfter"
                        dataKey="best_displacement"
                        name="Best Displacement"
                        stroke="var(--accent-primary)"
                        strokeWidth={2}
                        dot={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>

            {/* Row 2: Best Solutions cards */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              {results.best_min_displacement && (
                <BestSolutionCard
                  title="Min. subsidence"
                  icon={TrendingDown}
                  tone="success"
                  label="Maximum Displacement"
                  value={results.best_min_displacement.value}
                  params={results.best_min_displacement.params ?? {}}
                />
              )}
              {results.best_max_consolidation && (
                <BestSolutionCard
                  title="Max. stability"
                  icon={Shield}
                  tone="accent"
                  label="Consolidation Time (s)"
                  value={results.best_max_consolidation.value}
                  params={results.best_max_consolidation.params ?? {}}
                />
              )}
            </div>

            {/* Row 3: Parameter Importance */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <Card>
                <CardTitle icon={BarChart3}>
                  Importance - Displacement
                </CardTitle>
                <div className="chart-reveal h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={importanceData("displacement")}
                      layout="vertical"
                      barCategoryGap="20%"
                    >
                      <CartesianGrid stroke={gridProps.stroke} horizontal={false} />
                      <XAxis type="number" domain={[0, 1]} allowDataOverflow ticks={[0, 0.25, 0.5, 0.75, 1]} tickFormatter={(v: number) => v.toFixed(2)} {...axisProps} label={{ value: "Sobol index (dimensionless)", position: "insideBottom", offset: -4, fill: "var(--text-tertiary)", fontSize: 10 }} />
                      <YAxis type="category" dataKey="name" width={110} {...axisProps} label={{ value: "Input parameter", angle: -90, position: "insideLeft", offset: 6, fill: "var(--text-tertiary)", fontSize: 10 }} />
                      <Tooltip content={<InstrumentTooltip />} cursor={barCursor} />
                      <Bar
                        dataKey="value"
                        name="Importance"
                        fill={seriesColor(0)}
                        radius={[0, 3, 3, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {importanceHasNegative("displacement") && (
                  <p className="mt-2 text-[11px] leading-[1.5] text-tertiary">
                    Bars are clipped at 0: the Monte-Carlo estimator returns small
                    negative indices as noise, not as a negative influence.
                  </p>
                )}
              </Card>

              <Card>
                <CardTitle icon={BarChart3}>
                  Importance - Consolidation Time
                </CardTitle>
                <div className="chart-reveal h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={importanceData("consolidation_time")}
                      layout="vertical"
                      barCategoryGap="20%"
                    >
                      <CartesianGrid stroke={gridProps.stroke} horizontal={false} />
                      <XAxis type="number" domain={[0, 1]} allowDataOverflow ticks={[0, 0.25, 0.5, 0.75, 1]} tickFormatter={(v: number) => v.toFixed(2)} {...axisProps} label={{ value: "Sobol index (dimensionless)", position: "insideBottom", offset: -4, fill: "var(--text-tertiary)", fontSize: 10 }} />
                      <YAxis type="category" dataKey="name" width={110} {...axisProps} label={{ value: "Input parameter", angle: -90, position: "insideLeft", offset: 6, fill: "var(--text-tertiary)", fontSize: 10 }} />
                      <Tooltip content={<InstrumentTooltip />} cursor={barCursor} />
                      <Bar
                        dataKey="value"
                        name="Importance"
                        fill={seriesColor(1)}
                        radius={[0, 3, 3, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {importanceHasNegative("consolidation_time") && (
                  <p className="mt-2 text-[11px] leading-[1.5] text-tertiary">
                    Bars are clipped at 0: the Monte-Carlo estimator returns small
                    negative indices as noise, not as a negative influence.
                  </p>
                )}
              </Card>
            </div>

            {/* Row 4: Summary metrics */}
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
              <Card>
                <div className="mb-1.5 flex items-center gap-1.5">
                  <Hash size={12} className="text-tertiary" />
                  <MicroLabel>Completed trials</MicroLabel>
                </div>
                <span className="font-mono text-[22px] font-semibold text-primary tabular-nums">
                  {results.n_trials ?? 0}
                </span>
              </Card>
              <Card>
                <div className="mb-1.5 flex items-center gap-1.5">
                  <Target size={12} className="text-tertiary" />
                  <MicroLabel>Pareto solutions</MicroLabel>
                </div>
                <span className="font-mono text-[22px] font-semibold text-primary tabular-nums">
                  {(results.pareto_front ?? []).length}
                </span>
              </Card>
              <Card>
                <div className="mb-1.5 flex items-center gap-1.5">
                  <Clock size={12} className="text-tertiary" />
                  <MicroLabel>Total Time</MicroLabel>
                </div>
                <span className="font-mono text-[22px] font-semibold text-primary tabular-nums">
                  {(results.elapsed_seconds ?? 0).toFixed(1)}s
                </span>
              </Card>
            </div>

            {/* Row 5: Trial History table */}
            <Card>
              <CardTitle icon={Hash}>Trial History</CardTitle>
              <ScrollableTable label="Trial history">
                <table className="w-full border-collapse font-mono text-[11px]">
                  <thead>
                    <tr className="border-b border-subtle">
                      <th className={thClass}>#</th>
                      <th className={thClass}>k (m^2)</th>
                      <th className={thClass}>E (Pa)</th>
                      <th className={thClass}>alpha</th>
                      <th className={thClass}>phi</th>
                      <th className={thClass}>nu</th>
                      <th className={thClass}>Displacement</th>
                      <th className={thClass}>T. Consol. (s)</th>
                      <th className={cn(thClass, "text-left")}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedTrials.map((t) => {
                      const isPareto = paretoSet.has(
                        `${(t.displacement ?? 0).toFixed(8)}_${(t.consolidation_time ?? 0).toFixed(8)}`
                      );
                      const isBest = t.number === bestTrialNumber;
                      const isExpanded = expandedTrial === t.number;
                      return (
                        <React.Fragment key={t.number}>
                          <tr
                            onClick={() =>
                              setExpandedTrial(isExpanded ? null : t.number)
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setExpandedTrial(isExpanded ? null : t.number);
                              }
                            }}
                            role="button"
                            tabIndex={0}
                            aria-expanded={isExpanded}
                            aria-label={`Trial ${t.number}, ${t.state === "COMPLETE" ? "completed" : "failed"}${isPareto ? ", Pareto-optimal" : ""}${isBest ? ", best trial" : ""} — expand details`}
                            className={cn(
                              "cursor-pointer border-l-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus",
                              isExpanded
                                ? "border-b-0 border-l-accent-warm"
                                : "border-b border-l-transparent border-b-subtle",
                              isPareto ? "bg-accent-subtle" : "bg-transparent"
                            )}
                          >
                            <td className={tdClass}>{t.number}</td>
                            <td className={tdClass}>
                              {formatParam("permeability", t.params?.permeability ?? 0)}
                            </td>
                            <td className={tdClass}>
                              {formatParam("young_modulus", t.params?.young_modulus ?? 0)}
                            </td>
                            <td className={tdClass}>
                              {t.params?.biot_coefficient?.toFixed(4) ?? "—"}
                            </td>
                            <td className={tdClass}>
                              {t.params?.porosity?.toFixed(4) ?? "—"}
                            </td>
                            <td className={tdClass}>
                              {t.params?.poisson_ratio?.toFixed(4) ?? "—"}
                            </td>
                            <td className={tdClass}>
                              {formatSci(t.displacement)}
                            </td>
                            <td className={tdClass}>
                              {formatSci(t.consolidation_time)}
                            </td>
                            <td className={tdStateClass}>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    "text-[10px]",
                                    t.state === "COMPLETE" ? "text-success" : "text-error"
                                  )}
                                >
                                  {t.state === "COMPLETE" ? "OK" : "FAIL"}
                                </span>
                                <span
                                  className={cn(
                                    "text-[10px] text-tertiary transition-transform duration-200",
                                    isExpanded && "rotate-180"
                                  )}
                                >
                                  &#9660;
                                </span>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr>
                              <td colSpan={9} className="border-b border-subtle p-0">
                                <div className="animate-[drilldown-in_200ms_ease_both] border-l border-l-accent-warm/20 py-2 pt-2 pb-3 pl-4 ml-0.5">
                                  <DrilldownSection title={`Trial #${t.number} - Details`} accentColor="var(--accent-warm)">
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                      {/* Left: Parameters */}
                                      <div>
                                        <div className="mb-2">
                                          <MicroLabel>Parameters</MicroLabel>
                                        </div>
                                        <div className="flex flex-col gap-1">
                                          {Object.entries(t.params ?? {}).map(([k, v]) => (
                                            <div key={k} className="flex justify-between font-mono text-[11px]">
                                              <span className="text-tertiary">{PARAM_LABELS[k] ?? k}</span>
                                              <span className="font-medium text-primary">
                                                {formatParam(k, typeof v === "number" ? v : 0)}
                                                {PARAM_UNITS[k] ? ` ${PARAM_UNITS[k]}` : ""}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>

                                      {/* Right: Objectives & Status */}
                                      <div>
                                        <div className="mb-2">
                                          <MicroLabel>Objectives</MicroLabel>
                                        </div>
                                        <div className="flex flex-col gap-1 font-mono text-[11px]">
                                          <div className="flex justify-between">
                                            <span className="text-tertiary">Max. Displacement</span>
                                            <span className="font-medium text-primary">{formatSci(t.displacement)}</span>
                                          </div>
                                          <div className="flex justify-between">
                                            <span className="text-tertiary">Consolidation Time</span>
                                            <span className="font-medium text-primary">{formatSci(t.consolidation_time)}</span>
                                          </div>
                                          <div className="flex justify-between">
                                            <span className="text-tertiary">Status</span>
                                            <span
                                              className={cn(
                                                "font-medium",
                                                t.state === "COMPLETE" ? "text-success" : "text-error"
                                              )}
                                            >
                                              {t.state}
                                            </span>
                                          </div>
                                        </div>

                                        {/* Best / Pareto badges */}
                                        <div className="mt-2.5 flex gap-1.5">
                                          {isBest && (
                                            <span className="inline-block rounded-sm border border-accent-warm/30 bg-accent-warm-subtle px-2 py-0.5 text-[10px] font-semibold text-accent-warm">
                                              BEST TRIAL
                                            </span>
                                          )}
                                          {isPareto && (
                                            <span className="inline-block rounded-sm border border-accent/30 bg-accent-subtle px-2 py-0.5 text-[10px] font-semibold text-accent">
                                              PARETO
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </DrilldownSection>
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

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="mt-3 flex items-center justify-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setTrialPage(Math.max(0, trialPage - 1))}
                    disabled={trialPage === 0}
                  >
                    Previous
                  </Button>
                  <span className="font-mono text-[11px] text-tertiary tabular-nums">
                    {trialPage + 1} / {totalPages}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setTrialPage(Math.min(totalPages - 1, trialPage + 1))
                    }
                    disabled={trialPage >= totalPages - 1}
                  >
                    Next
                  </Button>
                </div>
              )}
            </Card>
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}
