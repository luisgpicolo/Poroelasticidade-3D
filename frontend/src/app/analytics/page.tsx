"use client";

import React, { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ErrorBoundary } from "@/components/error-boundary";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
} from "recharts";
import { apiClient } from "@/lib/api-client";
import {
  BrainCircuit,
  Timer,
  Trophy,
  Layers,
  Sparkles,
} from "lucide-react";
import type { SurrogateModel, SensitivityResult } from "@/types/analytics";
import { InstrumentTooltip } from "@/components/charts/instrument-tooltip";
import { gridProps, axisProps, barCursor, seriesColor } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { MicroLabel } from "@/components/ui/hud";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { ScrollableTable } from "@/components/analysis/scrollable-table";
import { cn } from "@/lib/utils";

interface TrainResponse {
  status?: string;
  message?: string;
}

/**
 * Escopo da análise de sensibilidade desta página.
 *
 * A rota `/api/v1/surrogate-models/[modelId]/sensitivity` devolve exatamente os
 * mesmos índices de Sobol para qualquer `modelId`: eles são variância do
 * conjunto de treino FEM/Terzaghi, não de um surrogate em particular. Um
 * seletor de modelo aqui prometia uma diferença que não existe — então o escopo
 * é fixo e declarado na interface.
 */
const SENSITIVITY_SCOPE_ID = "fem-training-dataset";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function r2Color(score: number | null | undefined): string {
  if (score === undefined || score === null) return "var(--text-tertiary)";
  if (score >= 0.95) return "var(--status-success, #34d399)";
  if (score >= 0.9) return "var(--status-warning, #fbbf24)";
  return "var(--status-error, #f87171)";
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Compact speedup label, e.g. 7488491 -> "7.5M×", 88736 -> "89k×". */
function fmtSpeedup(v: number | undefined): string {
  if (!v || v <= 0) return "—";
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M×`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}k×`;
  return `${v}×`;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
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

function MiniStat({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-subtle bg-elevated px-4 py-3.5">
      <div className="flex items-center gap-1.5">
        <Icon size={12} className="text-tertiary" />
        <MicroLabel>{label}</MicroLabel>
      </div>
      <span className="font-mono text-[24px] font-semibold leading-none text-primary tabular-nums">
        {value}
      </span>
    </div>
  );
}

/** Célula "Nome/Tipo" (esquerda) e "R²/Amostras/Criado em" (direita), como no
 * resto do produto (ver Histórico de Trials em /optimization). */
const thClass =
  "whitespace-nowrap px-3 py-2 text-right text-[10px] font-medium tracking-[0.06em] text-tertiary uppercase";
const thLeftClass = cn(thClass, "text-left");
const tdClass =
  "whitespace-nowrap px-3 py-2 text-right font-mono text-[13px] text-secondary tabular-nums";
const tdLeftClass = cn(tdClass, "text-left");

/** Uma linha "rótulo → valor" dentro do detalhe expandido de um modelo. */
function MetricBox({
  label,
  value,
  valueClassName,
  span,
}: {
  label: string;
  value: React.ReactNode;
  valueClassName?: string;
  span?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-md border border-subtle bg-surface px-3 py-2.5",
        span && "sm:col-span-2 xl:col-span-3"
      )}
    >
      <div className="mb-1">
        <MicroLabel>{label}</MicroLabel>
      </div>
      <span className={cn("font-mono text-[16px] font-semibold text-primary", valueClassName)}>
        {value}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function AnalyticsPage() {
  useStageIntent({ specimen: "current", hud: "minimal", surface: "glass-dock" });

  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const [explainerOpen, setExplainerOpen] = useState(false);
  const [trainingNotice, setTrainingNotice] = useState<string | null>(null);

  const {
    data: models,
    isLoading: modelsLoading,
    isError: modelsIsError,
    error: modelsError,
  } = useQuery<SurrogateModel[]>({
    queryKey: ["surrogate-models"],
    queryFn: () => apiClient.getSurrogateModels(),
  });

  const {
    data: sensitivity,
    isError: sensitivityIsError,
    error: sensitivityError,
  } = useQuery<SensitivityResult>({
    queryKey: ["sensitivity", SENSITIVITY_SCOPE_ID],
    queryFn: () => apiClient.getSensitivityAnalysis(SENSITIVITY_SCOPE_ID),
  });

  const trainMutation = useMutation<TrainResponse, Error, {
      model_type: string;
      training_data_source: string;
    }>({
    mutationFn: async (config) =>
      (await apiClient.trainSurrogateModel(config)) as unknown as TrainResponse,
    onSuccess: (response) => {
      setTrainingNotice(
        response.message ??
          "The training request was accepted. Check the model list for the result."
      );
    },
    onError: (trainError) => {
      setTrainingNotice(errorMessage(trainError, "Could not start model training."));
    },
  });

  /* derived stats */
  const totalModels = models?.length ?? 0;
  const bestR2 = (models ?? []).reduce(
    (best, m) =>
      m?.r2_score !== undefined && m.r2_score > best ? m.r2_score : best,
    0
  );
  const bestSpeedup = (models ?? []).reduce(
    (best, m) =>
      m?.speedup_vs_fem !== undefined && m.speedup_vs_fem > best
        ? m.speedup_vs_fem
        : best,
    0
  );

  /* bar chart data for model performance */
  const perfData = (models ?? [])
    .filter((m) => m.r2_score !== undefined)
    .map((m) => ({ name: m.name, r2: m.r2_score! }));

  /* sensitivity data sorted */
  const sensData = sensitivity?.parameters
    ? [...(sensitivity.parameters ?? [])].sort(
        (a, b) => (b?.sensitivity_index ?? 0) - (a?.sensitivity_index ?? 0)
      )
    : [];

  /* Barras: um índice de Sobol vive em [0, 1]. Estimadores de Monte Carlo
     devolvem pequenos negativos por ruído; desenhá-los empurra o eixo para
     -0.0041 e some com a barra. O valor bruto continua visível nos cards
     abaixo, e a nota avisa que houve truncamento. */
  const sensChartData = sensData.map((p) => ({
    name: p.name,
    sensitivity_index: Math.max(0, p.sensitivity_index ?? 0),
    total_effect_index: Math.max(0, p.total_effect_index ?? 0),
  }));
  const sensHasNegative = sensData.some(
    (p) => (p.sensitivity_index ?? 0) < 0 || (p.total_effect_index ?? 0) < 0
  );

  return (
    <ErrorBoundary name="Analytics">
      <div className="flex flex-col gap-5 p-5">
        {/* Header */}
        <div data-guide="analytics-overview">
          <h1 className="text-[20px] font-semibold leading-tight text-primary">
            Machine Learning Models
          </h1>
          <p className="mt-1 text-[13px] text-tertiary">
            Review surrogate-model quality, prediction performance, and their
            parameter sensitivity. This page does not summarize simulation runs.
          </p>
        </div>

        {/* Educational explainer */}
        <Drilldown
          expanded={explainerOpen}
          onToggle={() => setExplainerOpen(!explainerOpen)}
          accentColor="var(--accent-primary)"
          detail={
            <>
              <DrilldownSection title="About this page">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  Analytics brings together all trained surrogate models, their performance, and summaries of sensitivity and optimization analyses. It is the command center for the data science pipeline: review model quality, identify influential parameters, and see whether optimization found feasible solutions.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Key Metrics">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  R² ranges from 0 to 1. The closer it is to 1, the better the model explains the data. Green (&gt;= 0.95) is excellent, yellow (&gt;= 0.90) is good, and red (&lt; 0.90) needs improvement. MAE (mean absolute error) and RMSE (root mean square error) measure error magnitude in the original units.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Speedup">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  Speedup compares surrogate-model inference time with FEM solver time. A 10,000× speedup means the model predicts in 0.1 ms what FEM takes one second to compute. This enables optimizations requiring thousands of evaluations.
                </p>
              </DrilldownSection>
            </>
          }
        >
          <p className="text-[13px] text-secondary">
            About these machine-learning models and metrics
          </p>
        </Drilldown>

        {/* Two-column layout: 60% / 40% above xl, stacked below */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[3fr_2fr]">
          {/* ============ LEFT COLUMN ============ */}
          <div className="flex flex-col gap-5">
            {/* Surrogate Models table card */}
            <Card data-guide="analytics-models">
              <CardTitle icon={BrainCircuit}>Surrogate Models</CardTitle>

              {modelsLoading && (
                <div className="flex flex-col gap-1.5" aria-hidden="true">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="h-9 animate-pulse rounded bg-elevated" />
                  ))}
                </div>
              )}

              {modelsIsError && (
                <OfflineInstrument
                  resource="Surrogate Models"
                  message={errorMessage(
                    modelsError,
                    "Could not load surrogate models."
                  )}
                />
              )}

              {!modelsIsError && models && models.length === 0 && (
                <p className="py-8 text-center text-[13px] text-tertiary">
                  No trained surrogate models yet.
                </p>
              )}

              {!modelsIsError && models && models.length > 0 && (
                <ScrollableTable
                  label="Surrogate models"
                  className="rounded-md border border-subtle"
                >
                  <table className="w-full min-w-[560px] border-collapse">
                    <thead>
                      <tr className="border-b border-subtle">
                        <th className={thLeftClass}>Name</th>
                        <th className={thLeftClass}>Type</th>
                        <th className={thClass}>R&#178;</th>
                        <th className={thClass}>Samples</th>
                        <th className={thClass}>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map((model) => {
                        const isExpanded = expandedCard === model.id;
                        const accent = r2Color(model.r2_score);
                        return (
                          <React.Fragment key={model.id}>
                            <tr
                              role="button"
                              tabIndex={0}
                              aria-expanded={isExpanded}
                              aria-label={`${model.name} — expand detailed metrics`}
                              onClick={() => {
                                setExpandedCard(isExpanded ? null : model.id);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setExpandedCard(isExpanded ? null : model.id);
                                }
                              }}
                              className={cn(
                                "cursor-pointer border-l-2 transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus",
                                isExpanded
                                  ? "border-b-0 border-l-accent"
                                  : "border-b border-l-transparent border-b-subtle"
                              )}
                            >
                              <td className={cn(tdLeftClass, "font-medium text-primary")}>
                                {model.name}
                              </td>
                              <td className={tdLeftClass}>{model.model_type}</td>
                              <td className={cn(tdClass, "relative")}>
                                {model.r2_score !== undefined && (
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-y-2 left-3 rounded-sm opacity-25"
                                    style={{
                                      width: `calc((100% - 24px) * ${Math.max(0, Math.min(1, model.r2_score))})`,
                                      backgroundColor: accent,
                                    }}
                                  />
                                )}
                                <span className="relative font-semibold" style={{ color: accent }}>
                                  {model.r2_score?.toFixed(4) ?? "—"}
                                </span>
                              </td>
                              <td className={tdClass}>
                                {model.training_samples?.toLocaleString() ?? "—"}
                              </td>
                              <td className={tdClass}>{formatDate(model.created_at)}</td>
                            </tr>
                            {isExpanded && (
                              <tr>
                                <td colSpan={5} className="border-b border-subtle p-0">
                                  <div className="animate-[drilldown-in_200ms_ease_both] border-l pl-4 pb-3 pt-2" style={{ borderColor: `${accent}33` }}>
                                    <DrilldownSection title="Detailed Metrics" accentColor={accent}>
                                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                                        <MetricBox
                                          label="R²"
                                          value={model.r2_score?.toFixed(4) ?? "—"}
                                          valueClassName="!text-[16px]"
                                        />
                                        <MetricBox label="MAE" value={model.mae?.toFixed(6) ?? "—"} />
                                        <MetricBox label="RMSE" value={model.rmse?.toFixed(6) ?? "—"} />
                                        <MetricBox
                                          label="Training Samples"
                                          value={model.training_samples?.toLocaleString() ?? "—"}
                                        />
                                        <MetricBox
                                          label="Inference"
                                          value={
                                            model.inference_time_ms !== undefined
                                              ? `${model.inference_time_ms} ms`
                                              : "—"
                                          }
                                        />
                                        <MetricBox
                                          label="Speedup vs FEM"
                                          value={fmtSpeedup(model.speedup_vs_fem)}
                                          valueClassName="text-accent"
                                        />
                                        <MetricBox
                                          label="Input Parameters"
                                          value={model.input_parameters?.join(", ") || "—"}
                                          valueClassName="!text-[12px] font-normal text-secondary"
                                        />
                                        <MetricBox
                                          label="Output Parameters"
                                          value={model.output_parameters?.join(", ") || "—"}
                                          valueClassName="!text-[12px] font-normal text-secondary"
                                        />
                                        {model.r2_per_target && Object.keys(model.r2_per_target).length > 0 && (
                                          <MetricBox
                                            span
                                            label="R² by target"
                                            value={
                                              <span className="flex flex-wrap gap-3">
                                                {Object.entries(model.r2_per_target).map(([k, v]) => (
                                                  <span key={k} className="text-[12px] font-normal text-secondary">
                                                    {k}:{" "}
                                                    <strong style={{ color: r2Color(v) }}>
                                                      {typeof v === "number" ? v.toFixed(3) : "—"}
                                                    </strong>
                                                  </span>
                                                ))}
                                              </span>
                                            }
                                          />
                                        )}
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
              )}

              {/* Train New Model button — separated from the table by a clear
                  divider + gap so it can never visually run into the last row,
                  regardless of row count or breakpoint. */}
              <div data-guide="analytics-train" className="mt-4 flex flex-col items-end gap-2 border-t border-subtle pt-4">
                <Button
                  variant="primary"
                  size="lg"
                  onClick={() =>
                    trainMutation.mutate({
                      model_type: "gaussian_process",
                      training_data_source: "completed_simulations",
                    })
                  }
                  disabled={trainMutation.isPending}
                >
                  <Sparkles size={13} />
                  {trainMutation.isPending ? "Training..." : "Train New Model"}
                </Button>
                {trainMutation.isError && (
                  <p className="text-[12px] text-error">
                    {errorMessage(trainMutation.error, "Failed to train the model.")}
                  </p>
                )}
                {trainingNotice && (
                  <p role="status" aria-live="polite" className="max-w-[420px] text-right text-[12px] text-secondary">
                    {trainingNotice}
                  </p>
                )}
              </div>
            </Card>

            {/* Performance bar chart card */}
            <Card data-guide="analytics-performance">
              <CardTitle icon={Trophy}>Performance</CardTitle>
              {perfData.length > 0 ? (
                <ErrorBoundary name="Performance Chart">
                  <div className="chart-reveal h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={perfData} barCategoryGap="30%">
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="name" {...axisProps} label={{ value: "Surrogate model", position: "insideBottom", offset: -4, fill: "var(--text-tertiary)", fontSize: 10 }} />
                        <YAxis domain={[0, 1]} {...axisProps} label={{ value: "R² (dimensionless)", angle: -90, position: "insideLeft", offset: 6, fill: "var(--text-tertiary)", fontSize: 10 }} />
                        <Tooltip
                          content={<InstrumentTooltip />}
                          cursor={barCursor}
                        />
                        {/* isAnimationActive=false: recharts' default mount
                            animation tweens height/y directly (not
                            opacity/transform, violating rule 10 on motion) —
                            and in this app, since `perfData` is recomputed as
                            a brand-new array on every render, an in-flight
                            entrance animation gets reset by the next render
                            before it can settle, so the bars visually never
                            appear (axes render fine, since they don't depend
                            on the animated tween). Confirmed against the real
                            `recharts` package: with the default animation,
                            `.recharts-bar-rectangle` stays completely empty
                            (no <path>); with it disabled, the bars render
                            immediately at full height. See
                            tests/app/analytics-page.test.tsx. */}
                        <Bar
                          dataKey="r2"
                          name={"R²"}
                          radius={[4, 4, 0, 0]}
                          isAnimationActive={false}
                        >
                          {perfData.map((entry, idx) => (
                            <Cell key={idx} fill={r2Color(entry.r2)} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </ErrorBoundary>
              ) : (
                <p className="py-6 text-center text-[13px] text-tertiary">
                  No performance data available yet.
                </p>
              )}
            </Card>
          </div>

          {/* ============ RIGHT COLUMN ============ */}
          <div className="flex flex-col gap-5">
            {/* Sensitivity Analysis card */}
            <Card data-guide="analytics-sensitivity">
              <Drilldown
                expanded={expandedCard === "sensitivity"}
                onToggle={() => setExpandedCard(expandedCard === "sensitivity" ? null : "sensitivity")}
                accentColor="var(--accent-primary)"
                detail={
                  <DrilldownSection title="Sensitivity Details" accentColor="var(--accent-primary)">
                    <p className="mb-4 text-[12px] leading-[1.6] text-secondary">
                      These Sobol indices describe the FEM/Terzaghi training
                      dataset the surrogates were fitted to, not one surrogate in
                      particular — every model in the table above shares them.
                      For a case-specific study, use the Sensitivity workspace.
                    </p>

                    {sensitivityIsError && (
                      <OfflineInstrument
                        resource="Sensitivity Analysis"
                        message={errorMessage(
                          sensitivityError,
                          "Could not load sensitivity analysis."
                        )}
                      />
                    )}

                    {/* Sensitivity bar chart */}
                    {!sensitivityIsError && sensData.length > 0 ? (
                      <div className="chart-reveal h-[260px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={sensChartData}
                            layout="vertical"
                            barCategoryGap="24%"
                          >
                            <CartesianGrid stroke={gridProps.stroke} horizontal={false} />
                            <XAxis type="number" domain={[0, 1]} allowDataOverflow ticks={[0, 0.25, 0.5, 0.75, 1]} tickFormatter={(v: number) => v.toFixed(2)} {...axisProps} label={{ value: "Sobol index (dimensionless)", position: "insideBottom", offset: -4, fill: "var(--text-tertiary)", fontSize: 10 }} />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={110}
                              {...axisProps}
                              label={{ value: "Input parameter", angle: -90, position: "insideLeft", offset: 6, fill: "var(--text-tertiary)", fontSize: 10 }}
                            />
                            <Tooltip
                              content={<InstrumentTooltip />}
                              cursor={barCursor}
                            />
                            <Bar
                              dataKey="total_effect_index"
                              name="Total effect"
                              fill={seriesColor(0)}
                              fillOpacity={0.25}
                              radius={[0, 4, 4, 0]}
                              isAnimationActive={false}
                            />
                            <Bar
                              dataKey="sensitivity_index"
                              name="Sobol Index"
                              fill={seriesColor(0)}
                              radius={[0, 4, 4, 0]}
                              isAnimationActive={false}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    ) : !sensitivityIsError ? (
                      <p className="py-8 text-center text-[13px] text-tertiary">
                        Loading sensitivity data...
                      </p>
                    ) : null}

                    {!sensitivityIsError && sensHasNegative && (
                      <p className="mt-2 text-[11px] leading-[1.5] text-tertiary">
                        Bars are clipped at 0: the Monte-Carlo estimator returns
                        small negative indices as noise. The signed values are
                        shown per parameter below.
                      </p>
                    )}

                    {/* Per-parameter details */}
                    {!sensitivityIsError && sensData.length > 0 && (
                      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {sensData.map((param) => (
                          <div
                            key={param.name}
                            className="rounded-md border border-subtle bg-surface px-3 py-2.5"
                          >
                            <div className="mb-1">
                              <MicroLabel>{param.name}</MicroLabel>
                            </div>
                            <div className="flex items-baseline justify-between">
                              <span className="font-mono text-[14px] font-semibold text-accent">
                                S={param.sensitivity_index?.toFixed(4) ?? "—"}
                              </span>
                              {typeof param.total_effect_index === "number" && (
                                <span className="font-mono text-[11px] text-tertiary">
                                  ST={param.total_effect_index.toFixed(4)}
                                </span>
                              )}
                            </div>
                            {param.confidence_interval && (
                              <div className="mt-1 font-mono text-[10px] text-tertiary">
                                CI: [{param.confidence_interval[0]?.toFixed(4) ?? "—"}, {param.confidence_interval[1]?.toFixed(4) ?? "—"}]
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </DrilldownSection>
                }
              >
                <CardTitle icon={Layers}>
                  Sensitivity of the training dataset
                </CardTitle>
                <p className="text-[12px] text-tertiary">
                  {sensData.length > 0
                    ? `Sobol indices over ${sensData.length} input parameters, shared by every surrogate. Click to expand.`
                    : "Loading Sobol indices for the FEM training dataset..."}
                </p>
              </Drilldown>
            </Card>

            {/* Quick Stats card */}
            <Card>
              <Drilldown
                expanded={expandedCard === "quickstats"}
                onToggle={() => setExpandedCard(expandedCard === "quickstats" ? null : "quickstats")}
                accentColor="var(--status-success, #34d399)"
                detail={
                  <DrilldownSection title="Details" accentColor="var(--status-success, #34d399)">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <MiniStat icon={Layers} label="Total Models" value={String(totalModels)} />
                      <MiniStat
                        icon={Trophy}
                        label={"Best R²"}
                        value={bestR2 !== undefined && bestR2 > 0 ? bestR2.toFixed(4) : "—"}
                      />
                      <MiniStat icon={Timer} label="Best speedup" value={fmtSpeedup(bestSpeedup)} />
                      <MiniStat
                        icon={BrainCircuit}
                        label="Model Types"
                        value={String(new Set((models ?? []).map((m) => m.model_type)).size)}
                      />
                    </div>
                  </DrilldownSection>
                }
              >
                <CardTitle icon={Timer}>{"Quick Statistics"}</CardTitle>
                <div className="flex flex-wrap gap-4 text-[13px] text-secondary">
                  <span><strong className="text-primary">{totalModels}</strong> models</span>
                  <span>
                    Best R&#178;:{" "}
                    <strong style={{ color: r2Color(bestR2) }}>
                      {bestR2 > 0 ? bestR2.toFixed(4) : "—"}
                    </strong>
                  </span>
                  <span>
                    Speedup: <strong className="text-accent">{fmtSpeedup(bestSpeedup)}</strong>
                  </span>
                </div>
              </Drilldown>
            </Card>
          </div>
        </div>
      </div>
    </ErrorBoundary>
  );
}
