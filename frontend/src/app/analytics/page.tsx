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

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function r2Color(score: number | undefined): string {
  if (score === undefined) return "var(--text-tertiary)";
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
  if (!v || v <= 0) return "--";
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M×`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}k×`;
  return `${v}×`;
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

const mono = "var(--font-mono, monospace)";

function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={{
        backgroundColor: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: 8,
        padding: 20,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function CardTitle({
  icon: Icon,
  children,
}: {
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        marginBottom: 16,
      }}
    >
      <Icon size={15} style={{ color: "var(--accent-primary)" }} />
      <h2
        style={{
          fontSize: 14,
          fontWeight: 600,
          color: "var(--text-primary)",
          margin: 0,
        }}
      >
        {children}
      </h2>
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
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
}) {
  return (
    <div
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        borderRadius: 8,
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <Icon size={12} style={{ color: "var(--text-tertiary)" }} />
        <span
          style={{
            fontSize: 10,
            fontWeight: 500,
            color: "var(--text-tertiary)",
            textTransform: "uppercase",
            letterSpacing: "0.06em",
          }}
        >
          {label}
        </span>
      </div>
      <span
        style={{
          fontSize: 24,
          fontWeight: 600,
          fontFamily: mono,
          color: "var(--text-primary)",
          lineHeight: 1,
        }}
      >
        {value}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Custom dark tooltip for recharts                                   */
/* ------------------------------------------------------------------ */

function DarkTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color?: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        borderRadius: 6,
        padding: "8px 12px",
        fontSize: 12,
        fontFamily: mono,
        boxShadow:
          "0 4px 6px -1px rgba(0,0,0,0.3), 0 2px 4px -2px rgba(0,0,0,0.2)",
      }}
    >
      <div
        style={{
          color: "var(--text-secondary)",
          marginBottom: 4,
          fontFamily: mono,
        }}
      >
        {label}
      </div>
      {payload.map((p, i) => (
        <div
          key={i}
          style={{
            color: p.color || "var(--text-primary)",
            fontFamily: mono,
          }}
        >
          {p.name}: {p.value?.toFixed(4)}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function AnalyticsPage() {
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [expandedCard, setExpandedCard] = useState<string | null>(null);
  const [explainerOpen, setExplainerOpen] = useState(false);

  const { data: models, isLoading: modelsLoading } = useQuery<
    SurrogateModel[]
  >({
    queryKey: ["surrogate-models"],
    queryFn: () => apiClient.getSurrogateModels(),
  });

  const { data: sensitivity } = useQuery<SensitivityResult>({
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
    <div
      style={{
        backgroundColor: "var(--bg-base)",
        minHeight: "100vh",
        padding: "32px 36px",
      }}
    >
      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <h1
          style={{
            fontSize: 20,
            fontWeight: 600,
            color: "var(--text-primary)",
            margin: 0,
            lineHeight: 1.3,
          }}
        >
          Analytics
        </h1>
        <p
          style={{
            fontSize: 13,
            color: "var(--text-tertiary)",
            margin: "4px 0 0",
          }}
        >
          Treine modelos surrogate, inspecione o desempenho e execute análises
          de sensibilidade.
        </p>
      </div>

      {/* Educational explainer */}
      <div style={{ marginBottom: 20 }}>
        <Drilldown
          expanded={explainerOpen}
          onToggle={() => setExplainerOpen(!explainerOpen)}
          accentColor="var(--accent-primary)"
          detail={
            <>
              <DrilldownSection title="O que é esta página">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  O painel Analytics reúne todos os modelos surrogate treinados, seus desempenhos, e resumos das análises de sensibilidade e otimização. É o &apos;centro de comando&apos; do pipeline de Data Science — aqui você ve de uma vez se os modelos estão bons, quais parâmetros importam mais, e se a otimização encontrou soluções viáveis.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Métricas Principais">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  R² (R-quadrado): varia de 0 a 1. Quanto mais próximo de 1, melhor o modelo explica os dados. Verde (&gt;= 0.95) = excelente, amarelo (&gt;= 0.90) = bom, vermelho (&lt; 0.90) = precisa melhorar. MAE (erro absoluto médio) e RMSE (raiz do erro quadratico médio) medem a magnitude do erro em unidades originais.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Speedup">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  O speedup compara o tempo de inferencia do modelo surrogate com o tempo do solver FEM. Um speedup de 10.000x significa que o modelo preve em 0.1ms o que o FEM leva 1 segundo para calcular. Isso viabiliza otimizacoes que requerem milhares de avaliacoes.
                </p>
              </DrilldownSection>
            </>
          }
        >
          <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0 }}>
            Visão geral dos modelos de Machine Learning e suas métricas
          </p>
        </Drilldown>
      </div>

      {/* Two-column layout: 60% / 40% */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "3fr 2fr",
          gap: 20,
        }}
      >
        {/* ============ LEFT COLUMN ============ */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Surrogate Models table card */}
          <Card>
            <CardTitle icon={BrainCircuit}>Modelos Surrogate</CardTitle>

            {modelsLoading && (
              <div
                style={{ display: "flex", flexDirection: "column", gap: 6 }}
              >
                {Array.from({ length: 3 }).map((_, i) => (
                  <div
                    key={i}
                    className="animate-pulse"
                    style={{
                      height: 36,
                      borderRadius: 4,
                      backgroundColor: "var(--bg-elevated)",
                    }}
                  />
                ))}
              </div>
            )}

            {models && models.length === 0 && (
              <p
                style={{
                  textAlign: "center",
                  fontSize: 13,
                  color: "var(--text-tertiary)",
                  padding: "32px 0",
                }}
              >
                Nenhum modelo surrogate treinado ainda.
              </p>
            )}

            {models && models.length > 0 && (
              <div
                style={{
                  overflowX: "auto",
                  borderRadius: 6,
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    borderSpacing: 0,
                  }}
                >
                  <thead>
                    <tr
                      style={{
                        borderBottom: "1px solid var(--border-subtle)",
                      }}
                    >
                      {[
                        "Nome",
                        "Tipo",
                        "R\u00B2",
                        "Amostras",
                        "Criado em",
                      ].map((col) => (
                        <th
                          key={col}
                          style={{
                            fontSize: 10,
                            fontWeight: 500,
                            textTransform: "uppercase",
                            letterSpacing: "0.06em",
                            color: "var(--text-tertiary)",
                            padding: "8px 12px",
                            textAlign: "left",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((model) => (
                      <tr
                        key={model.id}
                        style={{
                          borderBottom: "1px solid var(--border-subtle)",
                        }}
                      >
                        <td colSpan={5} style={{ padding: 0 }}>
                          <Drilldown
                            expanded={expandedCard === model.id}
                            onToggle={() => {
                              setExpandedCard(expandedCard === model.id ? null : model.id);
                              setSelectedModel(model.id);
                            }}
                            accentColor={r2Color(model.r2_score)}
                            detail={
                              <DrilldownSection title="Métricas Detalhadas" accentColor={r2Color(model.r2_score)}>
                                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                                  {/* R2 Score */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: r2Color(model.r2_score), flexShrink: 0 }} />
                                      <span style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em" }}>R²</span>
                                    </div>
                                    <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: r2Color(model.r2_score) }}>
                                      {model.r2_score?.toFixed(4) ?? "--"}
                                    </span>
                                  </div>
                                  {/* MAE */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>MAE</div>
                                    <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                      {model.mae?.toFixed(6) ?? "--"}
                                    </span>
                                  </div>
                                  {/* RMSE */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>RMSE</div>
                                    <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                      {model.rmse?.toFixed(6) ?? "--"}
                                    </span>
                                  </div>
                                  {/* Training Samples */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Amostras de Treino</div>
                                    <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                      {model.training_samples?.toLocaleString() ?? "--"}
                                    </span>
                                  </div>
                                  {/* Inference time */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Inferência</div>
                                    <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                      {model.inference_time_ms !== undefined ? `${model.inference_time_ms} ms` : "--"}
                                    </span>
                                  </div>
                                  {/* Speedup vs FEM */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Speedup vs FEM</div>
                                    <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--accent-primary)" }}>
                                      {fmtSpeedup(model.speedup_vs_fem)}
                                    </span>
                                  </div>
                                  {/* Input Parameters */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Parâmetros de Entrada</div>
                                    <span style={{ fontSize: 12, fontFamily: mono, color: "var(--text-secondary)" }}>
                                      {model.input_parameters?.join(", ") || "--"}
                                    </span>
                                  </div>
                                  {/* Output Parameters */}
                                  <div style={{ padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                    <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Parâmetros de Saída</div>
                                    <span style={{ fontSize: 12, fontFamily: mono, color: "var(--text-secondary)" }}>
                                      {model.output_parameters?.join(", ") || "--"}
                                    </span>
                                  </div>
                                  {/* R2 per target/field */}
                                  {model.r2_per_target && Object.keys(model.r2_per_target).length > 0 && (
                                    <div style={{ gridColumn: "1 / -1", padding: "10px 12px", borderRadius: 6, background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}>
                                      <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 6 }}>R&#178; por alvo</div>
                                      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                                        {Object.entries(model.r2_per_target).map(([k, v]) => (
                                          <span key={k} style={{ fontSize: 12, fontFamily: mono, color: "var(--text-secondary)" }}>
                                            {k}: <strong style={{ color: r2Color(v) }}>{v.toFixed(3)}</strong>
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </DrilldownSection>
                            }
                          >
                            <div
                              className="model-row"
                              style={{
                                display: "grid",
                                gridTemplateColumns: "1fr 1fr 1fr 1fr 1fr",
                                alignItems: "center",
                                minHeight: 36,
                              }}
                            >
                              <div style={{ fontSize: 13, fontWeight: 500, fontFamily: mono, color: "var(--text-primary)", padding: "0 12px" }}>
                                {model.name}
                              </div>
                              <div style={{ fontSize: 13, fontFamily: mono, color: "var(--text-secondary)", padding: "0 12px" }}>
                                {model.model_type}
                              </div>
                              <div style={{ fontSize: 13, fontFamily: mono, color: r2Color(model.r2_score), padding: "0 12px", fontWeight: 500 }}>
                                {model.r2_score?.toFixed(4) ?? "--"}
                              </div>
                              <div style={{ fontSize: 13, fontFamily: mono, color: "var(--text-secondary)", padding: "0 12px" }}>
                                {model.training_samples?.toLocaleString() ?? "--"}
                              </div>
                              <div style={{ fontSize: 13, fontFamily: mono, color: "var(--text-tertiary)", padding: "0 12px", whiteSpace: "nowrap" }}>
                                {formatDate(model.created_at)}
                              </div>
                            </div>
                          </Drilldown>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Train New Model button */}
            <div
              style={{
                marginTop: 14,
                display: "flex",
                justifyContent: "flex-end",
              }}
            >
              <button
                onClick={() =>
                  trainMutation.mutate({
                    model_type: "gaussian_process",
                    training_data_source: "completed_simulations",
                  })
                }
                disabled={trainMutation.isPending}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "7px 16px",
                  fontSize: 13,
                  fontWeight: 500,
                  color: "#000",
                  backgroundColor: "var(--accent-primary)",
                  border: "none",
                  borderRadius: 6,
                  cursor: trainMutation.isPending ? "not-allowed" : "pointer",
                  opacity: trainMutation.isPending ? 0.6 : 1,
                  transition: "opacity 0.15s",
                }}
              >
                <Sparkles size={13} />
                {trainMutation.isPending ? "Treinando..." : "Treinar Novo Modelo"}
              </button>
            </div>
          </Card>

          {/* Performance bar chart card */}
          <Card>
            <CardTitle icon={Trophy}>Desempenho</CardTitle>
            {perfData.length > 0 ? (
              <ErrorBoundary name="Performance Chart">
              <div style={{ height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={perfData} barCategoryGap="30%">
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--border-subtle)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="name"
                      tick={{
                        fill: "var(--text-tertiary)",
                        fontSize: 11,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 1]}
                      tick={{
                        fill: "var(--text-tertiary)",
                        fontSize: 11,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                    />
                    <Tooltip
                      content={<DarkTooltip />}
                      cursor={{ fill: "rgba(255,255,255,0.04)" }}
                    />
                    <Bar
                      dataKey="r2"
                      name={"R\u00B2"}
                      radius={[4, 4, 0, 0]}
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
              <p
                style={{
                  fontSize: 13,
                  color: "var(--text-tertiary)",
                  textAlign: "center",
                  padding: "24px 0",
                }}
              >
                Nenhum dado de desempenho disponível ainda.
              </p>
            )}
          </Card>
        </div>

        {/* ============ RIGHT COLUMN ============ */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Sensitivity Analysis card */}
          <Card>
            <Drilldown
              expanded={expandedCard === "sensitivity"}
              onToggle={() => setExpandedCard(expandedCard === "sensitivity" ? null : "sensitivity")}
              accentColor="var(--accent-primary)"
              detail={
                <DrilldownSection title="Detalhes de Sensibilidade" accentColor="var(--accent-primary)">
                  {/* Model selector */}
                  <div style={{ position: "relative", marginBottom: 16 }} onClick={(e) => e.stopPropagation()}>
                    <select
                      value={selectedModel ?? ""}
                      onChange={(e) => setSelectedModel(e.target.value || null)}
                      style={{
                        width: "100%",
                        padding: "7px 32px 7px 10px",
                        fontSize: 13,
                        color: "var(--text-secondary)",
                        backgroundColor: "var(--bg-elevated)",
                        border: "1px solid var(--border-subtle)",
                        borderRadius: 6,
                        appearance: "none",
                        outline: "none",
                        cursor: "pointer",
                      }}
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
                      style={{
                        position: "absolute",
                        right: 10,
                        top: "50%",
                        transform: "translateY(-50%)",
                        color: "var(--text-tertiary)",
                        pointerEvents: "none",
                      }}
                    />
                  </div>

                  {/* Sensitivity bar chart */}
                  {sensData.length > 0 ? (
                    <div style={{ height: 260 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={sensData}
                          layout="vertical"
                          barCategoryGap="24%"
                        >
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="var(--border-subtle)"
                            horizontal={false}
                          />
                          <XAxis
                            type="number"
                            domain={[0, 1]}
                            tick={{
                              fill: "var(--text-tertiary)",
                              fontSize: 11,
                              fontFamily: mono,
                            }}
                            axisLine={{ stroke: "var(--border-subtle)" }}
                            tickLine={false}
                          />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={110}
                            tick={{
                              fill: "var(--text-secondary)",
                              fontSize: 12,
                              fontFamily: mono,
                            }}
                            axisLine={{ stroke: "var(--border-subtle)" }}
                            tickLine={false}
                          />
                          <Tooltip
                            content={<DarkTooltip />}
                            cursor={{ fill: "rgba(255,255,255,0.04)" }}
                          />
                          <Bar
                            dataKey="total_effect_index"
                            name="Efeito Total"
                            fill="var(--accent-primary)"
                            fillOpacity={0.25}
                            radius={[0, 4, 4, 0]}
                          />
                          <Bar
                            dataKey="sensitivity_index"
                            name="Índice de Sobol"
                            fill="var(--accent-primary)"
                            radius={[0, 4, 4, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <p
                      style={{
                        fontSize: 13,
                        color: "var(--text-tertiary)",
                        textAlign: "center",
                        padding: "32px 0",
                      }}
                    >
                      {selectedModel
                        ? "Carregando dados de sensibilidade..."
                        : "Selecione um modelo para ver os índices de sensibilidade."}
                    </p>
                  )}

                  {/* Per-parameter details */}
                  {sensData.length > 0 && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
                      {sensData.map((param) => (
                        <div
                          key={param.name}
                          style={{
                            padding: "10px 12px",
                            borderRadius: 6,
                            background: "var(--bg-surface)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
                          <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>
                            {param.name}
                          </div>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                            <span style={{ fontSize: 14, fontWeight: 600, fontFamily: mono, color: "var(--accent-primary)" }}>
                              S={param.sensitivity_index?.toFixed(4) ?? "--"}
                            </span>
                            {param.total_effect_index !== undefined && (
                              <span style={{ fontSize: 11, fontFamily: mono, color: "var(--text-tertiary)" }}>
                                ST={param.total_effect_index.toFixed(4)}
                              </span>
                            )}
                          </div>
                          {param.confidence_interval && (
                            <div style={{ fontSize: 10, fontFamily: mono, color: "var(--text-tertiary)", marginTop: 4 }}>
                              CI: [{param.confidence_interval[0].toFixed(4)}, {param.confidence_interval[1].toFixed(4)}]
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
              <p style={{ fontSize: 12, color: "var(--text-tertiary)", margin: 0 }}>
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
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <MiniStat icon={Layers} label="Total de Modelos" value={String(totalModels)} />
                    <MiniStat
                      icon={Trophy}
                      label={"Melhor R\u00B2"}
                      value={bestR2 !== undefined && bestR2 > 0 ? bestR2.toFixed(4) : "--"}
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
              <CardTitle icon={Timer}>{"Estat\u00EDsticas R\u00E1pidas"}</CardTitle>
              <div style={{ display: "flex", gap: 16, fontSize: 13, color: "var(--text-secondary)" }}>
                <span><strong>{totalModels}</strong> modelos</span>
                <span>Melhor R&#178;: <strong style={{ color: r2Color(bestR2) }}>{bestR2 > 0 ? bestR2.toFixed(4) : "--"}</strong></span>
                <span>Speedup: <strong style={{ color: "var(--accent-primary)" }}>{fmtSpeedup(bestSpeedup)}</strong></span>
              </div>
            </Drilldown>
          </Card>
        </div>
      </div>

      <style>{`
        .model-row:hover { background-color: var(--bg-hover); }
      `}</style>
    </div>
    </ErrorBoundary>
  );
}
