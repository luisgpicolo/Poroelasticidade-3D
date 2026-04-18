"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import {
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  ReferenceLine,
  Legend,
} from "recharts";
import {
  BrainCircuit,
  Play,
  Loader2,
  Zap,
  Trophy,
  Activity,
  Gauge,
  Sliders,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface ModelMetrics {
  r2: Record<string, number>;
  mae: Record<string, number>;
  rmse: Record<string, number>;
  training_time_seconds: number;
  inference_time_ms: number;
  speedup_vs_fem: number;
}

interface SurrogateResults {
  status: string;
  training_samples: number;
  test_samples: number;
  models: Record<string, ModelMetrics>;
  best_model: string;
  feature_names: string[];
  target_names: string[];
  predictions_test: {
    actual: number[][];
    predicted: Record<string, number[][]>;
  };
}

interface StatusResponse {
  status: "idle" | "running" | "completed" | "error";
  progress: number;
  message?: string;
}

interface PredictionResult {
  status: string;
  input: Record<string, number>;
  predictions: Record<
    string,
    {
      values?: Record<string, number>;
      uncertainty?: Record<string, number>;
      error?: string;
    }
  >;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const mono = "var(--font-mono, monospace)";

const MODEL_LABELS: Record<string, string> = {
  gaussian_process: "Gaussian Process",
  mlp_neural_network: "MLP Neural Net",
  random_forest: "Random Forest",
};

const MODEL_COLORS: Record<string, string> = {
  gaussian_process: "var(--accent-primary, #6366f1)",
  mlp_neural_network: "var(--status-warning, #f59e0b)",
  random_forest: "var(--status-success, #10b981)",
};

const TARGET_LABELS: Record<string, string> = {
  max_displacement: "Desl. Maximo (m)",
  max_pressure: "Pressao Max. (Pa)",
  consolidation_time: "T. Consolidacao (s)",
};

const PARAM_CONFIG = [
  { key: "k", label: "Permeabilidade (k)", min: 1e-16, max: 1e-12, default: 1e-14, log: true, unit: "m2" },
  { key: "E", label: "Mod. Young (E)", min: 1e8, max: 50e9, default: 14.4e9, log: true, unit: "Pa" },
  { key: "alpha", label: "Coef. Biot (alpha)", min: 0.3, max: 1.0, default: 0.79, log: false, unit: "" },
  { key: "phi", label: "Porosidade (phi)", min: 0.05, max: 0.45, default: 0.21, log: false, unit: "" },
  { key: "nu", label: "Coef. Poisson (nu)", min: 0.1, max: 0.35, default: 0.25, log: false, unit: "" },
];

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function fmt(v: number | undefined | null, digits = 4): string {
  if (v == null || isNaN(v)) return "--";
  if (Math.abs(v) < 0.001 || Math.abs(v) > 1e6) return v.toExponential(digits);
  return v.toFixed(digits);
}

function fmtSpeedup(v: number | undefined | null): string {
  if (v == null || isNaN(v)) return "0";
  return v.toLocaleString("pt-BR");
}

function r2Color(score: number): string {
  if (score >= 0.95) return "var(--status-success, #00e68a)";
  if (score >= 0.9) return "var(--status-warning, #f0c040)";
  return "var(--status-error, #ff4060)";
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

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
        background: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
        borderRadius: 10,
        padding: 20,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Badge({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        fontSize: 11,
        fontWeight: 700,
        padding: "3px 8px",
        borderRadius: 4,
        background: color + "22",
        color,
        letterSpacing: "0.02em",
      }}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Main Page                                                          */
/* ------------------------------------------------------------------ */

export default function SurrogatePage() {
  const [expandedModel, setExpandedModel] = useState<string | null>(null);
  const [expandedHelp, setExpandedHelp] = useState(false);
  const [results, setResults] = useState<SurrogateResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [training, setTraining] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressMsg, setProgressMsg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Prediction state
  const [params, setParams] = useState<Record<string, number>>(() => {
    const p: Record<string, number> = {};
    PARAM_CONFIG.forEach((c) => (p[c.key] = c.default));
    return p;
  });
  const [prediction, setPrediction] = useState<PredictionResult | null>(null);
  const [predicting, setPredicting] = useState(false);
  const predTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Active scatter target
  const [activeTarget, setActiveTarget] = useState("max_displacement");

  // ── Load results on mount ──
  const fetchResults = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/surrogate");
      if (res.ok) {
        const data = await res.json();
        if (data.status === "ok" || data.status === "completed") {
          // Ensure all required fields exist with safe defaults so the UI
          // never calls Object.keys / Object.entries on null / undefined.
          const safe: SurrogateResults = {
            status: data.status ?? "ok",
            training_samples: data.training_samples ?? 0,
            test_samples: data.test_samples ?? 0,
            models: data.models ?? {},
            best_model: data.best_model ?? "",
            feature_names: data.feature_names ?? [],
            target_names: data.target_names ?? [],
            predictions_test: {
              actual: data.predictions_test?.actual ?? [],
              predicted: data.predictions_test?.predicted ?? {},
            },
          };
          setResults(safe);
          setError(null);
        }
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    fetchResults();
  }, [fetchResults]);

  // ── Train ──
  const startTraining = async () => {
    setTraining(true);
    setProgress(0);
    setProgressMsg("Iniciando treinamento...");
    setError(null);

    try {
      const res = await fetch("/api/v1/surrogate", { method: "POST" });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.message || "Failed to start training");
      }

      // Poll progress
      pollRef.current = setInterval(async () => {
        try {
          const statusRes = await fetch("/api/v1/surrogate/status");
          const status: StatusResponse = await statusRes.json();
          setProgress(status.progress);
          setProgressMsg(
            (status as StatusResponse & { message?: string }).message || ""
          );

          if (status.status === "completed") {
            if (pollRef.current) clearInterval(pollRef.current);
            setTraining(false);
            fetchResults();
          } else if (status.status === "error") {
            if (pollRef.current) clearInterval(pollRef.current);
            setTraining(false);
            setError("Training failed.");
          }
        } catch {
          // keep polling
        }
      }, 1500);
    } catch (e) {
      setTraining(false);
      setError(e instanceof Error ? e.message : "Unknown error");
    }
  };

  // Cleanup
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // ── Predict ──
  const predict = useCallback(async (p: Record<string, number>) => {
    setPredicting(true);
    try {
      const res = await fetch("/api/v1/surrogate/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      });
      if (res.ok) {
        const data: PredictionResult = await res.json();
        setPrediction(data);
      }
    } catch {
      // ignore
    } finally {
      setPredicting(false);
    }
  }, []);

  // Debounced prediction
  const handleParamChange = (key: string, value: number) => {
    const newParams = { ...params, [key]: value };
    setParams(newParams);
    if (predTimer.current) clearTimeout(predTimer.current);
    predTimer.current = setTimeout(() => predict(newParams), 400);
  };

  // ── Build scatter data ──
  const buildScatterData = (targetIdx: number, modelName: string) => {
    if (!results?.predictions_test) return [];
    const actual = results.predictions_test.actual;
    const predicted = results.predictions_test.predicted?.[modelName];
    if (!actual || !predicted) return [];
    return actual.map((row, i) => ({
      actual: row?.[targetIdx] ?? 0,
      predicted: predicted[i]?.[targetIdx] ?? 0,
    }));
  };

  // ── Build residual data ──
  const buildResidualData = (targetIdx: number) => {
    if (!results?.predictions_test) return [];
    const best = results.best_model;
    const actual = results.predictions_test.actual;
    const predicted = results.predictions_test.predicted?.[best];
    if (!actual || !predicted) return [];

    const residuals = actual.map((row, i) => (predicted[i]?.[targetIdx] ?? 0) - (row?.[targetIdx] ?? 0));
    // Histogram: 10 bins
    const min = Math.min(...residuals);
    const max = Math.max(...residuals);
    const binCount = 12;
    const binWidth = (max - min) / binCount || 1;
    const bins = Array.from({ length: binCount }, (_, i) => ({
      range: fmt(min + i * binWidth, 2),
      count: 0,
    }));
    residuals.forEach((r) => {
      const idx = Math.min(Math.floor((r - min) / binWidth), binCount - 1);
      if (idx >= 0 && idx < binCount) bins[idx].count++;
    });
    return bins;
  };

  const targetIdx = results?.target_names?.indexOf(activeTarget) ?? 0;

  /* ================================================================ */
  /*  RENDER                                                           */
  /* ================================================================ */

  return (
    <ErrorBoundary name="Surrogate Modeling">
    <div
      style={{
        padding: 24,
        maxWidth: 1400,
        margin: "0 auto",
        display: "flex",
        flexDirection: "column",
        gap: 24,
        color: "var(--text-primary)",
        minHeight: "100%",
        overflowY: "auto",
      }}
    >
      {/* ── Header ── */}
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <BrainCircuit size={28} style={{ color: "var(--accent-primary)" }} />
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, letterSpacing: "-0.02em" }}>
            Modelo Surrogate (Machine Learning)
          </h1>
          <p style={{ fontSize: 13, color: "var(--text-tertiary)", margin: "4px 0 0" }}>
            Treinamento e comparacao de modelos surrogate para substituir simulacoes FEM
          </p>
        </div>
      </div>

      {/* ── Educational explainer ── */}
      <div>
        <Drilldown
          expanded={expandedHelp}
          onToggle={() => setExpandedHelp(!expandedHelp)}
          accentColor="var(--accent-primary, #6366f1)"
          detail={
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <DrilldownSection title="O Conceito" accentColor="var(--accent-primary, #6366f1)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Uma simulacao FEM completa pode levar de minutos a horas. Modelos surrogate sao &ldquo;copias rapidas&rdquo; treinadas nos resultados do FEM. Imagine ensinar um aluno a reconhecer padroes: apos ver 100 exemplos de entrada&rarr;saida, ele consegue prever o resultado de casos novos quase instantaneamente. O &ldquo;speedup&rdquo; pode passar de 10.000x.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Os 5 Modelos" accentColor="var(--accent-primary, #6366f1)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  GP (Gaussian Process): modelo probabilistico que fornece incerteza junto com a previsao — ideal para poucos dados. MLP (Multi-Layer Perceptron): rede neural classica, mais rapida para previsao. RF (Random Forest): ensemble de arvores de decisao, robusto a outliers. FNO (Fourier Neural Operator): rede neural que opera no espaco de Fourier — aprende operadores entre funcoes. PINN (Physics-Informed Neural Network): rede neural que respeita as equacoes da fisica durante o treinamento.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Como Avaliar" accentColor="var(--accent-primary, #6366f1)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  R2 (coeficiente de determinacao): quanto mais proximo de 1.0, melhor. Acima de 0.95 e excelente, acima de 0.90 e bom. MAE (erro absoluto medio): quanto menor, melhor. Speedup: quantas vezes mais rapido que o FEM original — valores acima de 1000x ja sao muito uteis.
                </p>
              </DrilldownSection>
            </div>
          }
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 12px",
              borderRadius: 6,
              backgroundColor: expandedHelp ? "rgba(99, 102, 241, 0.06)" : "transparent",
              transition: "background-color 0.15s",
            }}
          >
            <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              O que sao modelos surrogate e por que sao uteis
            </span>
            <span style={{ fontSize: 10, color: "var(--text-tertiary)", transform: expandedHelp ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s", marginLeft: "auto" }}>
              &#9660;
            </span>
          </div>
        </Drilldown>
      </div>

      {/* ── Training controls ── */}
      <Card>
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <button
            onClick={startTraining}
            disabled={training}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 20px",
              borderRadius: 8,
              border: "none",
              background: training ? "var(--bg-hover)" : "var(--accent-primary)",
              color: training ? "var(--text-tertiary)" : "#fff",
              fontWeight: 600,
              fontSize: 14,
              cursor: training ? "not-allowed" : "pointer",
              transition: "all 150ms",
            }}
          >
            {training ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
            {training ? "Treinando..." : "Treinar Modelos"}
          </button>

          {training && (
            <div style={{ flex: 1, minWidth: 200 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 12,
                  color: "var(--text-tertiary)",
                  marginBottom: 4,
                }}
              >
                <span>{progressMsg}</span>
                <span style={{ fontFamily: mono }}>{(progress ?? 0).toFixed(1)}%</span>
              </div>
              <div
                style={{
                  height: 6,
                  borderRadius: 3,
                  background: "var(--bg-elevated)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${progress}%`,
                    background: "var(--accent-primary)",
                    borderRadius: 3,
                    transition: "width 300ms ease",
                  }}
                />
              </div>
            </div>
          )}

          {results && !training && (
            <Badge color="var(--status-success, #00e68a)">
              <Trophy size={12} />
              Treinamento concluido
            </Badge>
          )}
        </div>
        {error && (
          <p style={{ color: "var(--status-error, #ff4060)", fontSize: 13, marginTop: 8 }}>{error}</p>
        )}
      </Card>

      {/* ── Results ── */}
      {loading && !results && (
        <div style={{ textAlign: "center", padding: 40, color: "var(--text-tertiary)" }}>
          <Loader2 size={24} style={{ animation: "spin 1s linear infinite" }} />
          <p style={{ marginTop: 8 }}>Carregando resultados...</p>
        </div>
      )}

      {results && (
        <>
          {/* ── Two-column layout ── */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            {/* ── LEFT: Model Comparison Table ── */}
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <Card>
                <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 14, display: "flex", alignItems: "center", gap: 8 }}>
                  <Activity size={16} style={{ color: "var(--accent-primary)" }} />
                  Comparacao de Modelos
                </h3>
                <div style={{ overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 13,
                      fontFamily: mono,
                    }}
                  >
                    <thead>
                      <tr style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                        <th style={{ textAlign: "left", padding: "8px 8px", color: "var(--text-tertiary)", fontWeight: 500, fontSize: 11 }}>
                          Modelo
                        </th>
                        <th style={{ textAlign: "center", padding: "8px 4px", color: "var(--text-tertiary)", fontWeight: 500, fontSize: 11 }}>
                          R2 (medio)
                        </th>
                        <th style={{ textAlign: "center", padding: "8px 4px", color: "var(--text-tertiary)", fontWeight: 500, fontSize: 11 }}>
                          MAE (medio)
                        </th>
                        <th style={{ textAlign: "center", padding: "8px 4px", color: "var(--text-tertiary)", fontWeight: 500, fontSize: 11 }}>
                          Speedup
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(results.models ?? {}).map(([name, m]) => {
                        const r2Vals = Object.values(m.r2 ?? {});
                        const avgR2 =
                          r2Vals.length > 0 ? r2Vals.reduce((a, b) => a + b, 0) / r2Vals.length : 0;
                        const maeVals = Object.values(m.mae ?? {});
                        const avgMAE =
                          maeVals.length > 0 ? maeVals.reduce((a, b) => a + b, 0) / maeVals.length : 0;
                        const rmseVals = Object.values(m.rmse ?? {});
                        const avgRMSE =
                          rmseVals.length > 0 ? rmseVals.reduce((a, b) => a + b, 0) / rmseVals.length : 0;
                        const isBest = name === results.best_model;

                        return (
                          <tr key={name} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                            <td colSpan={4} style={{ padding: 0 }}>
                              <Drilldown
                                expanded={expandedModel === name}
                                onToggle={() => setExpandedModel(expandedModel === name ? null : name)}
                                accentColor={MODEL_COLORS[name] || "var(--accent-primary)"}
                                detail={
                                  <DrilldownSection title="Metricas Detalhadas" accentColor={MODEL_COLORS[name]}>
                                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                                      {/* R2 per target */}
                                      {Object.entries(m.r2 ?? {}).map(([target, val]) => (
                                        <div
                                          key={`r2-${target}`}
                                          style={{
                                            padding: "10px 12px",
                                            borderRadius: 6,
                                            background: "var(--bg-surface)",
                                            border: "1px solid var(--border-subtle)",
                                          }}
                                        >
                                          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                                            <span
                                              style={{
                                                width: 6,
                                                height: 6,
                                                borderRadius: "50%",
                                                background: r2Color(val),
                                                flexShrink: 0,
                                              }}
                                            />
                                            <span style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                              R2 - {TARGET_LABELS[target]?.split(" ")[0] || target}
                                            </span>
                                          </div>
                                          <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: r2Color(val) }}>
                                            {(val ?? 0).toFixed(4)}
                                          </span>
                                        </div>
                                      ))}
                                      {/* MAE */}
                                      <div
                                        style={{
                                          padding: "10px 12px",
                                          borderRadius: 6,
                                          background: "var(--bg-surface)",
                                          border: "1px solid var(--border-subtle)",
                                        }}
                                      >
                                        <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>
                                          MAE (medio)
                                        </div>
                                        <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                          {fmt(avgMAE)}
                                        </span>
                                      </div>
                                      {/* RMSE */}
                                      <div
                                        style={{
                                          padding: "10px 12px",
                                          borderRadius: 6,
                                          background: "var(--bg-surface)",
                                          border: "1px solid var(--border-subtle)",
                                        }}
                                      >
                                        <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>
                                          RMSE (medio)
                                        </div>
                                        <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                          {fmt(avgRMSE)}
                                        </span>
                                      </div>
                                      {/* Training Time */}
                                      <div
                                        style={{
                                          padding: "10px 12px",
                                          borderRadius: 6,
                                          background: "var(--bg-surface)",
                                          border: "1px solid var(--border-subtle)",
                                        }}
                                      >
                                        <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>
                                          Tempo Treinamento
                                        </div>
                                        <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                          {(m.training_time_seconds ?? 0).toFixed(2)}s
                                        </span>
                                      </div>
                                      {/* Inference Time */}
                                      <div
                                        style={{
                                          padding: "10px 12px",
                                          borderRadius: 6,
                                          background: "var(--bg-surface)",
                                          border: "1px solid var(--border-subtle)",
                                        }}
                                      >
                                        <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>
                                          Tempo Inferencia
                                        </div>
                                        <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                                          {(m.inference_time_ms ?? 0).toFixed(2)}ms
                                        </span>
                                      </div>
                                      {/* Speedup */}
                                      <div
                                        style={{
                                          padding: "10px 12px",
                                          borderRadius: 6,
                                          background: "var(--bg-surface)",
                                          border: "1px solid var(--border-subtle)",
                                        }}
                                      >
                                        <div style={{ fontSize: 10, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>
                                          Speedup vs FEM
                                        </div>
                                        <span style={{ fontSize: 16, fontWeight: 600, fontFamily: mono, color: "var(--accent-primary)" }}>
                                          {fmtSpeedup(m?.speedup_vs_fem ?? 0)}x
                                        </span>
                                      </div>
                                    </div>
                                  </DrilldownSection>
                                }
                              >
                                <div
                                  style={{
                                    display: "grid",
                                    gridTemplateColumns: "1fr 1fr 1fr 1fr",
                                    alignItems: "center",
                                    background: isBest ? "var(--accent-primary)11" : undefined,
                                  }}
                                >
                                  <div style={{ padding: "10px 8px", display: "flex", alignItems: "center", gap: 8 }}>
                                    <span
                                      style={{
                                        width: 8,
                                        height: 8,
                                        borderRadius: "50%",
                                        background: MODEL_COLORS[name] || "#888",
                                        flexShrink: 0,
                                      }}
                                    />
                                    <span style={{ fontFamily: "inherit", fontWeight: isBest ? 700 : 400 }}>
                                      {MODEL_LABELS[name] || name}
                                    </span>
                                    {isBest && <Badge color="var(--status-success, #00e68a)">Best</Badge>}
                                  </div>
                                  <div
                                    style={{
                                      textAlign: "center",
                                      padding: "10px 4px",
                                      color: r2Color(avgR2),
                                      fontWeight: 600,
                                    }}
                                  >
                                    {(avgR2 ?? 0).toFixed(4)}
                                  </div>
                                  <div style={{ textAlign: "center", padding: "10px 4px" }}>
                                    {fmt(avgMAE)}
                                  </div>
                                  <div
                                    style={{
                                      textAlign: "center",
                                      padding: "10px 4px",
                                      color: "var(--accent-primary)",
                                      fontWeight: 600,
                                    }}
                                  >
                                    {fmtSpeedup(m?.speedup_vs_fem ?? 0)}x
                                  </div>
                                </div>
                              </Drilldown>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>

              {/* ── Speedup Card ── */}
              {results.best_model && results.models[results.best_model] && (
                <Card
                  style={{
                    background: "linear-gradient(135deg, var(--bg-surface) 0%, var(--accent-primary)15 100%)",
                    textAlign: "center",
                  }}
                >
                  <Zap size={28} style={{ color: "var(--accent-primary)", marginBottom: 8 }} />
                  <div
                    style={{
                      fontSize: 40,
                      fontWeight: 800,
                      fontFamily: mono,
                      color: "var(--accent-primary)",
                      letterSpacing: "-0.03em",
                    }}
                  >
                    {fmtSpeedup(results.models?.[results.best_model]?.speedup_vs_fem ?? 0)}x
                  </div>
                  <div style={{ fontSize: 14, color: "var(--text-secondary)", marginTop: 4 }}>
                    mais rapido que FEM
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 8 }}>
                    Melhor modelo: {MODEL_LABELS[results.best_model] ?? results.best_model} |{" "}
                    Inferencia: {(results.models?.[results.best_model]?.inference_time_ms ?? 0).toFixed(2)} ms/amostra
                  </div>
                </Card>
              )}

              {/* ── Per-target R2 breakdown ── */}
              <Card>
                <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 14, display: "flex", alignItems: "center", gap: 8 }}>
                  <Gauge size={16} style={{ color: "var(--accent-primary)" }} />
                  R2 por Variavel de Saida
                </h3>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {(results.target_names ?? []).map((t) => (
                    <div key={t}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 12,
                          color: "var(--text-secondary)",
                          marginBottom: 3,
                        }}
                      >
                        <span>{TARGET_LABELS[t] || t}</span>
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {Object.entries(results.models ?? {}).map(([name, m]) => {
                          const val = m.r2?.[t] ?? 0;
                          return (
                            <div
                              key={name}
                              style={{
                                flex: 1,
                                height: 20,
                                borderRadius: 4,
                                background: "var(--bg-elevated)",
                                position: "relative",
                                overflow: "hidden",
                              }}
                            >
                              <div
                                style={{
                                  width: `${Math.max(0, Math.min(100, val * 100))}%`,
                                  height: "100%",
                                  background: MODEL_COLORS[name],
                                  borderRadius: 4,
                                  opacity: 0.7,
                                }}
                              />
                              <span
                                style={{
                                  position: "absolute",
                                  top: 2,
                                  right: 4,
                                  fontSize: 10,
                                  fontFamily: mono,
                                  color: "#fff",
                                  fontWeight: 600,
                                }}
                              >
                                {(val ?? 0).toFixed(3)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                        {Object.entries(results.models ?? {}).map(([name]) => (
                          <div
                            key={name}
                            style={{ flex: 1, fontSize: 9, color: "var(--text-tertiary)", textAlign: "center" }}
                          >
                            {MODEL_LABELS[name]?.split(" ")[0]}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            {/* ── RIGHT: Charts ── */}
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              {/* Target selector */}
              <Card>
                <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
                  <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0 }}>
                    Actual vs Predicted
                  </h3>
                  <div style={{ display: "flex", gap: 4, marginLeft: "auto" }}>
                    {(results.target_names ?? []).map((t) => (
                      <button
                        key={t}
                        onClick={() => setActiveTarget(t)}
                        style={{
                          padding: "4px 10px",
                          fontSize: 11,
                          borderRadius: 4,
                          border: "1px solid " + (activeTarget === t ? "var(--accent-primary)" : "var(--border-subtle)"),
                          background: activeTarget === t ? "var(--accent-primary)22" : "transparent",
                          color: activeTarget === t ? "var(--accent-primary)" : "var(--text-tertiary)",
                          cursor: "pointer",
                          fontWeight: activeTarget === t ? 600 : 400,
                        }}
                      >
                        {TARGET_LABELS[t]?.split(" ")[0] || t}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Scatter plot */}
                <div style={{ height: 320 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 10, right: 20, bottom: 20, left: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                      <XAxis
                        dataKey="actual"
                        type="number"
                        name="Actual"
                        tick={{ fill: "var(--text-tertiary)", fontSize: 10 }}
                        label={{ value: "Actual", position: "bottom", fill: "var(--text-tertiary)", fontSize: 11 }}
                        tickFormatter={(v: number) => v.toExponential(1)}
                      />
                      <YAxis
                        dataKey="predicted"
                        type="number"
                        name="Predicted"
                        tick={{ fill: "var(--text-tertiary)", fontSize: 10 }}
                        label={{ value: "Predicted", angle: -90, position: "left", fill: "var(--text-tertiary)", fontSize: 11 }}
                        tickFormatter={(v: number) => v.toExponential(1)}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "var(--bg-elevated)",
                          border: "1px solid var(--border-subtle)",
                          borderRadius: 6,
                          fontSize: 12,
                          color: "var(--text-primary)",
                        }}
                        formatter={(val: number) => fmt(val)}
                      />
                      {/* y=x perfect line */}
                      <ReferenceLine
                        segment={(() => {
                          const data = buildScatterData(targetIdx, results.best_model);
                          if (data.length === 0) return [{ x: 0, y: 0 }, { x: 1, y: 1 }];
                          const vals = data.map((d) => d.actual);
                          const lo = Math.min(...vals);
                          const hi = Math.max(...vals);
                          return [{ x: lo, y: lo }, { x: hi, y: hi }];
                        })()}
                        stroke="var(--text-tertiary)"
                        strokeDasharray="6 4"
                        strokeWidth={1}
                      />
                      {Object.keys(results.models ?? {}).map((name) => (
                        <Scatter
                          key={name}
                          name={MODEL_LABELS[name]}
                          data={buildScatterData(targetIdx, name)}
                          fill={MODEL_COLORS[name]}
                          opacity={0.7}
                          r={3}
                        />
                      ))}
                      <Legend
                        wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)" }}
                      />
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* Residual distribution */}
              <Card>
                <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 14 }}>
                  Distribuicao de Residuos ({MODEL_LABELS[results.best_model] ?? results.best_model ?? "N/A"})
                </h3>
                <div style={{ height: 200 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={buildResidualData(targetIdx)}
                      margin={{ top: 5, right: 10, bottom: 20, left: 10 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                      <XAxis
                        dataKey="range"
                        tick={{ fill: "var(--text-tertiary)", fontSize: 9 }}
                        angle={-30}
                        textAnchor="end"
                      />
                      <YAxis tick={{ fill: "var(--text-tertiary)", fontSize: 10 }} />
                      <Tooltip
                        contentStyle={{
                          background: "var(--bg-elevated)",
                          border: "1px solid var(--border-subtle)",
                          borderRadius: 6,
                          fontSize: 12,
                          color: "var(--text-primary)",
                        }}
                      />
                      <Bar dataKey="count" radius={[3, 3, 0, 0]}>
                        {buildResidualData(targetIdx).map((_, i) => (
                          <Cell
                            key={i}
                            fill={MODEL_COLORS[results.best_model] || "var(--accent-primary)"}
                            opacity={0.75}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>
          </div>

          {/* ── Interactive Predictor ── */}
          <Card>
            <h3 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16, display: "flex", alignItems: "center", gap: 8 }}>
              <Sliders size={18} style={{ color: "var(--accent-primary)" }} />
              Preditor Interativo
            </h3>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
              {/* Sliders */}
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {PARAM_CONFIG.map((cfg) => {
                  const value = params[cfg.key];
                  // For log-scale, slider works in log space
                  const sliderMin = cfg.log ? Math.log10(cfg.min) : cfg.min;
                  const sliderMax = cfg.log ? Math.log10(cfg.max) : cfg.max;
                  const sliderVal = cfg.log ? Math.log10(value) : value;

                  return (
                    <div key={cfg.key}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 12,
                          color: "var(--text-secondary)",
                          marginBottom: 4,
                        }}
                      >
                        <span>{cfg.label}</span>
                        <span style={{ fontFamily: mono, color: "var(--accent-primary)" }}>
                          {cfg.log ? (value ?? 0).toExponential(2) : (value ?? 0).toFixed(3)} {cfg.unit}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={sliderMin}
                        max={sliderMax}
                        step={(sliderMax - sliderMin) / 200}
                        value={sliderVal}
                        onChange={(e) => {
                          const raw = parseFloat(e.target.value);
                          const newVal = cfg.log ? Math.pow(10, raw) : raw;
                          handleParamChange(cfg.key, newVal);
                        }}
                        style={{
                          width: "100%",
                          accentColor: "var(--accent-primary)",
                          height: 4,
                        }}
                      />
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 10,
                          color: "var(--text-tertiary)",
                          marginTop: 2,
                        }}
                      >
                        <span>{cfg.log ? cfg.min.toExponential(0) : cfg.min}</span>
                        <span>{cfg.log ? cfg.max.toExponential(0) : cfg.max}</span>
                      </div>
                    </div>
                  );
                })}

                <button
                  onClick={() => predict(params)}
                  disabled={predicting}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    padding: "10px 20px",
                    borderRadius: 8,
                    border: "1px solid var(--accent-primary)",
                    background: "var(--accent-primary)18",
                    color: "var(--accent-primary)",
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: predicting ? "not-allowed" : "pointer",
                    marginTop: 8,
                  }}
                >
                  {predicting ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Zap size={14} />
                  )}
                  Prever
                </button>
              </div>

              {/* Prediction results */}
              <div>
                {prediction && prediction.predictions ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    {Object.entries(prediction.predictions ?? {}).map(([modelName, pred]) => {
                      if (pred.error || !pred.values) return null;
                      const isBest = modelName === results.best_model;

                      return (
                        <div
                          key={modelName}
                          style={{
                            padding: 14,
                            borderRadius: 8,
                            background: isBest ? "var(--accent-primary)11" : "var(--bg-elevated)",
                            border: `1px solid ${isBest ? "var(--accent-primary)44" : "var(--border-subtle)"}`,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: "50%",
                                background: MODEL_COLORS[modelName] || "#888",
                              }}
                            />
                            <span style={{ fontSize: 13, fontWeight: 600 }}>
                              {MODEL_LABELS[modelName] || modelName}
                            </span>
                            {isBest && <Badge color="var(--status-success, #00e68a)">Best</Badge>}
                          </div>

                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            {Object.entries(pred.values ?? {}).map(([k, v]) => (
                              <div
                                key={k}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  fontSize: 12,
                                }}
                              >
                                <span style={{ color: "var(--text-tertiary)" }}>
                                  {TARGET_LABELS[k] || k}
                                </span>
                                <span style={{ fontFamily: mono, color: "var(--text-primary)", fontWeight: 600 }}>
                                  {fmt(v)}
                                </span>
                              </div>
                            ))}
                          </div>

                          {/* Uncertainty for GP */}
                          {pred.uncertainty && (
                            <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--border-subtle)" }}>
                              <span style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
                                Incerteza (1 sigma):
                              </span>
                              <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 4 }}>
                                {Object.entries(pred.uncertainty ?? {}).map(([k, v]) => (
                                  <div
                                    key={k}
                                    style={{
                                      display: "flex",
                                      justifyContent: "space-between",
                                      fontSize: 11,
                                    }}
                                  >
                                    <span style={{ color: "var(--text-tertiary)" }}>
                                      {TARGET_LABELS[k]?.split(" ")[0] || k}
                                    </span>
                                    <span style={{ fontFamily: mono, color: "var(--status-warning, #f0c040)" }}>
                                      +/- {fmt(v)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Speedup comparison */}
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 8,
                        background: "var(--bg-elevated)",
                        border: "1px solid var(--border-subtle)",
                        textAlign: "center",
                      }}
                    >
                      <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 6 }}>
                        Comparacao de Tempo
                      </div>
                      <div style={{ display: "flex", justifyContent: "center", gap: 24, alignItems: "baseline" }}>
                        <div>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>Surrogate</div>
                          <div style={{ fontSize: 20, fontFamily: mono, fontWeight: 700, color: "var(--status-success, #00e68a)" }}>
                            {(results.models?.[results.best_model]?.inference_time_ms ?? 0).toFixed(1)}ms
                          </div>
                        </div>
                        <div style={{ fontSize: 16, color: "var(--text-tertiary)" }}>vs</div>
                        <div>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>FEM</div>
                          <div style={{ fontSize: 20, fontFamily: mono, fontWeight: 700, color: "var(--status-error, #ff4060)" }}>
                            10s
                          </div>
                        </div>
                        <div style={{ fontSize: 16, color: "var(--text-tertiary)" }}>|</div>
                        <div>
                          <div style={{ fontSize: 11, color: "var(--text-tertiary)" }}>Speedup</div>
                          <div style={{ fontSize: 20, fontFamily: mono, fontWeight: 700, color: "var(--accent-primary)" }}>
                            {fmtSpeedup(results.models?.[results.best_model]?.speedup_vs_fem ?? 0)}x
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      height: "100%",
                      color: "var(--text-tertiary)",
                      fontSize: 13,
                      textAlign: "center",
                      padding: 40,
                    }}
                  >
                    Ajuste os parametros e clique em &ldquo;Prever&rdquo; ou mova os sliders
                    para obter predicoes em tempo real.
                  </div>
                )}
              </div>
            </div>
          </Card>
        </>
      )}

      {/* CSS for spin animation */}
      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .animate-spin {
          animation: spin 1s linear infinite;
        }
        input[type="range"] {
          -webkit-appearance: none;
          appearance: none;
          background: var(--bg-elevated);
          border-radius: 2px;
          outline: none;
        }
        input[type="range"]::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 14px;
          height: 14px;
          border-radius: 50%;
          background: var(--accent-primary);
          cursor: pointer;
          border: 2px solid var(--bg-surface);
        }
      `}</style>
    </div>
    </ErrorBoundary>
  );
}
