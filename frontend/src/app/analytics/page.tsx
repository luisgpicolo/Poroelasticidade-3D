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
  ChevronDown,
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
import { cn } from "@/lib/utils";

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
  return new Date(iso).toLocaleDateString("pt-BR", {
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

function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-lg border border-subtle bg-surface p-5", className)}>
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

  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const [explainerOpen, setExplainerOpen] = useState(false);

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
    queryKey: ["sensitivity", selectedModel],
    queryFn: () => apiClient.getSensitivityAnalysis(selectedModel!),
    enabled: !!selectedModel,
  });

  const trainMutation = useMutation({
    mutationFn: (config: {
      model_type: string;
      training_data_source: string;
    }) => apiClient.trainSurrogateModel(config),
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

  return (
    <ErrorBoundary name="Analytics">
      <div className="flex flex-col gap-5 p-5">
        {/* Header */}
        <div>
          <h1 className="text-[20px] font-semibold leading-tight text-primary">
            Analytics
          </h1>
          <p className="mt-1 text-[13px] text-tertiary">
            Treine modelos surrogate, inspecione o desempenho e execute análises
            de sensibilidade.
          </p>
        </div>

        {/* Educational explainer */}
        <Drilldown
          expanded={explainerOpen}
          onToggle={() => setExplainerOpen(!explainerOpen)}
          accentColor="var(--accent-primary)"
          detail={
            <>
              <DrilldownSection title="O que é esta página">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  O painel Analytics reúne todos os modelos surrogate treinados, seus desempenhos, e resumos das análises de sensibilidade e otimização. É o &apos;centro de comando&apos; do pipeline de Data Science — aqui você ve de uma vez se os modelos estão bons, quais parâmetros importam mais, e se a otimização encontrou soluções viáveis.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Métricas Principais">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  R² (R-quadrado): varia de 0 a 1. Quanto mais próximo de 1, melhor o modelo explica os dados. Verde (&gt;= 0.95) = excelente, amarelo (&gt;= 0.90) = bom, vermelho (&lt; 0.90) = precisa melhorar. MAE (erro absoluto médio) e RMSE (raiz do erro quadratico médio) medem a magnitude do erro em unidades originais.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Speedup">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  O speedup compara o tempo de inferencia do modelo surrogate com o tempo do solver FEM. Um speedup de 10.000x significa que o modelo preve em 0.1ms o que o FEM leva 1 segundo para calcular. Isso viabiliza otimizacoes que requerem milhares de avaliacoes.
                </p>
              </DrilldownSection>
            </>
          }
        >
          <p className="text-[13px] text-secondary">
            Visão geral dos modelos de Machine Learning e suas métricas
          </p>
        </Drilldown>

        {/* Two-column layout: 60% / 40% above xl, stacked below */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[3fr_2fr]">
          {/* ============ LEFT COLUMN ============ */}
          <div className="flex flex-col gap-5">
            {/* Surrogate Models table card */}
            <Card>
              <CardTitle icon={BrainCircuit}>Modelos Surrogate</CardTitle>

              {modelsLoading && (
                <div className="flex flex-col gap-1.5" aria-hidden="true">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="h-9 animate-pulse rounded bg-elevated" />
                  ))}
                </div>
              )}

              {modelsIsError && (
                <OfflineInstrument
                  resource="Modelos Surrogate"
                  message={errorMessage(
                    modelsError,
                    "Não foi possível carregar os modelos surrogate."
                  )}
                />
              )}

              {!modelsIsError && models && models.length === 0 && (
                <p className="py-8 text-center text-[13px] text-tertiary">
                  Nenhum modelo surrogate treinado ainda.
                </p>
              )}

              {!modelsIsError && models && models.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-subtle">
                  <table className="w-full min-w-[560px] border-collapse">
                    <thead>
                      <tr className="border-b border-subtle">
                        <th className={thLeftClass}>Nome</th>
                        <th className={thLeftClass}>Tipo</th>
                        <th className={thClass}>R&#178;</th>
                        <th className={thClass}>Amostras</th>
                        <th className={thClass}>Criado em</th>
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
                              aria-label={`${model.name} — expandir métricas detalhadas`}
                              onClick={() => {
                                setExpandedCard(isExpanded ? null : model.id);
                                setSelectedModel(model.id);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setExpandedCard(isExpanded ? null : model.id);
                                  setSelectedModel(model.id);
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
                                    <DrilldownSection title="Métricas Detalhadas" accentColor={accent}>
                                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                                        <MetricBox
                                          label="R²"
                                          value={model.r2_score?.toFixed(4) ?? "—"}
                                          valueClassName="!text-[16px]"
                                        />
                                        <MetricBox label="MAE" value={model.mae?.toFixed(6) ?? "—"} />
                                        <MetricBox label="RMSE" value={model.rmse?.toFixed(6) ?? "—"} />
                                        <MetricBox
                                          label="Amostras de Treino"
                                          value={model.training_samples?.toLocaleString() ?? "—"}
                                        />
                                        <MetricBox
                                          label="Inferência"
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
                                          label="Parâmetros de Entrada"
                                          value={model.input_parameters?.join(", ") || "—"}
                                          valueClassName="!text-[12px] font-normal text-secondary"
                                        />
                                        <MetricBox
                                          label="Parâmetros de Saída"
                                          value={model.output_parameters?.join(", ") || "—"}
                                          valueClassName="!text-[12px] font-normal text-secondary"
                                        />
                                        {model.r2_per_target && Object.keys(model.r2_per_target).length > 0 && (
                                          <MetricBox
                                            span
                                            label="R² por alvo"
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
                </div>
              )}

              {/* Train New Model button — separated from the table by a clear
                  divider + gap so it can never visually run into the last row,
                  regardless of row count or breakpoint. */}
              <div className="mt-4 flex flex-col items-end gap-2 border-t border-subtle pt-4">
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
                  {trainMutation.isPending ? "Treinando..." : "Treinar Novo Modelo"}
                </Button>
                {trainMutation.isError && (
                  <p className="text-[12px] text-error">
                    {errorMessage(trainMutation.error, "Falha ao treinar o modelo.")}
                  </p>
                )}
              </div>
            </Card>

            {/* Performance bar chart card */}
            <Card>
              <CardTitle icon={Trophy}>Desempenho</CardTitle>
              {perfData.length > 0 ? (
                <ErrorBoundary name="Performance Chart">
                  <div className="chart-reveal h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={perfData} barCategoryGap="30%">
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="name" {...axisProps} />
                        <YAxis domain={[0, 1]} {...axisProps} />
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
                  Nenhum dado de desempenho disponível ainda.
                </p>
              )}
            </Card>
          </div>

          {/* ============ RIGHT COLUMN ============ */}
          <div className="flex flex-col gap-5">
            {/* Sensitivity Analysis card */}
            <Card>
              <Drilldown
                expanded={expandedCard === "sensitivity"}
                onToggle={() => setExpandedCard(expandedCard === "sensitivity" ? null : "sensitivity")}
                accentColor="var(--accent-primary)"
                detail={
                  <DrilldownSection title="Detalhes de Sensibilidade" accentColor="var(--accent-primary)">
                    {/* Model selector */}
                    <div className="relative mb-4" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={selectedModel ?? ""}
                        onChange={(e) => setSelectedModel(e.target.value || null)}
                        aria-label="Selecione um modelo para análise de sensibilidade"
                        className="w-full cursor-pointer appearance-none rounded-md border border-subtle bg-elevated py-1.5 pl-2.5 pr-8 text-[13px] text-secondary outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
                      >
                        <option value="">Selecione um modelo...</option>
                        {(models ?? []).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        size={14}
                        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-tertiary"
                      />
                    </div>

                    {sensitivityIsError && (
                      <OfflineInstrument
                        resource="Análise de Sensibilidade"
                        message={errorMessage(
                          sensitivityError,
                          "Não foi possível carregar a análise de sensibilidade."
                        )}
                      />
                    )}

                    {/* Sensitivity bar chart */}
                    {!sensitivityIsError && sensData.length > 0 ? (
                      <div className="chart-reveal h-[260px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={sensData}
                            layout="vertical"
                            barCategoryGap="24%"
                          >
                            <CartesianGrid stroke={gridProps.stroke} horizontal={false} />
                            <XAxis type="number" domain={[0, 1]} {...axisProps} />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={110}
                              {...axisProps}
                            />
                            <Tooltip
                              content={<InstrumentTooltip />}
                              cursor={barCursor}
                            />
                            <Bar
                              dataKey="total_effect_index"
                              name="Efeito Total"
                              fill={seriesColor(0)}
                              fillOpacity={0.25}
                              radius={[0, 4, 4, 0]}
                              isAnimationActive={false}
                            />
                            <Bar
                              dataKey="sensitivity_index"
                              name="Índice de Sobol"
                              fill={seriesColor(0)}
                              radius={[0, 4, 4, 0]}
                              isAnimationActive={false}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    ) : !sensitivityIsError ? (
                      <p className="py-8 text-center text-[13px] text-tertiary">
                        {selectedModel
                          ? "Carregando dados de sensibilidade..."
                          : "Selecione um modelo para ver os índices de sensibilidade."}
                      </p>
                    ) : null}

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
                <CardTitle icon={Layers}>Análise de Sensibilidade</CardTitle>
                <p className="text-[12px] text-tertiary">
                  {sensData.length > 0
                    ? `${sensData.length} parâmetros analisados. Clique para expandir.`
                    : "Clique para selecionar um modelo e ver os índices de sensibilidade."}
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
                  <DrilldownSection title="Detalhamento" accentColor="var(--status-success, #34d399)">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <MiniStat icon={Layers} label="Total de Modelos" value={String(totalModels)} />
                      <MiniStat
                        icon={Trophy}
                        label={"Melhor R²"}
                        value={bestR2 !== undefined && bestR2 > 0 ? bestR2.toFixed(4) : "—"}
                      />
                      <MiniStat icon={Timer} label="Melhor Speedup" value={fmtSpeedup(bestSpeedup)} />
                      <MiniStat
                        icon={BrainCircuit}
                        label="Tipos de Modelo"
                        value={String(new Set((models ?? []).map((m) => m.model_type)).size)}
                      />
                    </div>
                  </DrilldownSection>
                }
              >
                <CardTitle icon={Timer}>{"Estatísticas Rápidas"}</CardTitle>
                <div className="flex flex-wrap gap-4 text-[13px] text-secondary">
                  <span><strong className="text-primary">{totalModels}</strong> modelos</span>
                  <span>
                    Melhor R&#178;:{" "}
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
