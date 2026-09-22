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
import { InstrumentTooltip } from "@/components/charts/instrument-tooltip";
import { gridProps, axisProps, crosshairCursor, barCursor, seriesColor } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { MicroLabel } from "@/components/ui/hud";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { ScrollableTable } from "@/components/analysis/scrollable-table";
import { cn } from "@/lib/utils";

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

const MODEL_LABELS: Record<string, string> = {
  gaussian_process: "Gaussian Process",
  mlp_neural_network: "MLP Neural Net",
  random_forest: "Random Forest",
};

/** Chaves que são de fato modelos surrogate treinados (o resto não é). */
const SURROGATE_MODEL_KEYS = new Set(Object.keys(MODEL_LABELS));

/**
 * Rótulos para fontes de predição que NÃO são um surrogate. Sem isto a
 * interface mostrava a chave crua "analytical_terzaghi" como se fosse o nome de
 * um modelo treinado.
 */
const PREDICTION_SOURCE_LABELS: Record<string, string> = {
  ...MODEL_LABELS,
  analytical_terzaghi: "Analytical Terzaghi (closed form)",
};

const PREDICTION_SOURCE_NOTES: Record<string, string> = {
  analytical_terzaghi:
    "Computed from the closed-form Terzaghi solution the surrogates were trained against. Surrogate inference (scikit-learn) requires the Python backend, so no trained model produced this value.",
};

/** Cor por modelo — estável por nome (não por posição no objeto vindo do
 * backend) para que o mesmo modelo tenha sempre a mesma cor na tabela, no
 * scatter e nas barras. Sempre a partir de SERIES/seriesColor (tema
 * compartilhado), nunca hex à mão. */
const MODEL_COLORS: Record<string, string> = {
  gaussian_process: seriesColor(0),
  mlp_neural_network: seriesColor(1),
  random_forest: seriesColor(2),
};

const TARGET_LABELS: Record<string, string> = {
  max_displacement: "Max. Displacement (m)",
  max_pressure: "Max. Pressure (Pa)",
  consolidation_time: "Consolidation Time (s)",
};

/**
 * Nome curto por alvo. `TARGET_LABELS[t].split(" ")[0]` produzia "Max." para
 * DOIS alvos diferentes — dois botões idênticos e duas métricas "R2 - MAX." na
 * mesma linha expandida. O que distingue os alvos é a grandeza, não o prefixo.
 */
const TARGET_SHORT_LABELS: Record<string, string> = {
  max_displacement: "Displacement",
  max_pressure: "Pressure",
  consolidation_time: "Consolidation",
};

function targetShort(target: string): string {
  return TARGET_SHORT_LABELS[target] ?? target;
}

const PARAM_CONFIG = [
  { key: "k", label: "Permeability (k)", min: 1e-16, max: 1e-12, default: 1e-14, log: true, unit: "m2" },
  { key: "E", label: "Young's modulus (E)", min: 1e8, max: 50e9, default: 14.4e9, log: true, unit: "Pa" },
  { key: "alpha", label: "Biot coefficient (alpha)", min: 0.3, max: 1.0, default: 0.79, log: false, unit: "" },
  { key: "phi", label: "Porosity (phi)", min: 0.05, max: 0.45, default: 0.21, log: false, unit: "" },
  { key: "nu", label: "Poisson's ratio (nu)", min: 0.1, max: 0.35, default: 0.25, log: false, unit: "" },
];

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function fmt(v: number | undefined | null, digits = 4): string {
  if (v == null || isNaN(v)) return "—";
  if (Math.abs(v) < 0.001 || Math.abs(v) > 1e6) return v.toExponential(digits);
  return v.toFixed(digits);
}

function fmtSpeedup(v: number | undefined | null): string {
  if (v == null || isNaN(v)) return "—";
  return v.toLocaleString("en-US");
}

/** fmtSpeedup com o sufixo "x" — omite o sufixo quando não há dado, para
 * nunca desenhar "—x" (ausência de dado é travessão puro, regra 2). */
function fmtSpeedupX(v: number | undefined | null): string {
  const s = fmtSpeedup(v);
  return s === "—" ? s : `${s}x`;
}

function r2Color(score: number): string {
  if (score >= 0.95) return "var(--status-success, #34d399)";
  if (score >= 0.9) return "var(--status-warning, #fbbf24)";
  return "var(--status-error, #f87171)";
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

function Card({ children, className, style, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props} className={cn("rounded-[10px] border border-subtle bg-surface p-5", className)}
      style={style}
    >
      {children}
    </div>
  );
}

function CardTitle({
  icon: Icon,
  children,
  size = 14,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  children: React.ReactNode;
  size?: 14 | 16;
}) {
  return (
    <h3
      className={cn(
        "mb-3.5 flex items-center gap-2 font-semibold text-primary",
        size === 16 ? "text-[16px]" : "text-[14px]"
      )}
    >
      <Icon size={size === 16 ? 18 : 16} className="text-accent" />
      {children}
    </h3>
  );
}

function Badge({
  children,
  color,
  background,
}: {
  children: React.ReactNode;
  color: string;
  background?: string;
}) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-2 py-[3px] text-[11px] font-bold tracking-[0.02em]"
      style={{ background: background ?? "rgba(52, 211, 153, 0.15)", color }}
    >
      {children}
    </span>
  );
}

/** Célula de tabela — alinhamento padrão à direita (dados numéricos);
 * `left` para nome/rótulo. Mesmo padrão de /optimization (Histórico de
 * Trials), para as colunas do cabeçalho e do corpo virem do MESMO sistema
 * de larguras em vez de uma tabela nativa por cima de um grid CSS solto
 * dentro de um único <td colSpan>. */
const thClass =
  "whitespace-nowrap px-2 py-2 text-right text-[10px] font-medium tracking-[0.05em] text-tertiary uppercase";
const thLeftClass = cn(thClass, "text-left");
const tdClass =
  "whitespace-nowrap px-2 py-2 text-right font-mono text-[13px] tabular-nums";
const tdLeftClass = cn(tdClass, "text-left font-sans");

/** Uma caixa "rótulo → valor" no detalhe expandido de um modelo. */
function MetricBox({
  label,
  value,
  valueClassName,
}: {
  label: string;
  value: React.ReactNode;
  valueClassName?: string;
}) {
  return (
    <div className="rounded-md border border-subtle bg-surface px-3 py-2.5">
      <div className="mb-1">
        <MicroLabel>{label}</MicroLabel>
      </div>
      <span className={cn("font-mono text-[16px] font-semibold text-primary", valueClassName)}>
        {value}
      </span>
    </div>
  );
}

/** Slider de parâmetro — thumb custom via variantes arbitrárias do
 * Tailwind (equivalente ao antigo <style>input[type=range]…</style>, mas
 * sem folha de estilo global própria da rota). */
const rangeInputClassName = cn(
  "h-1 w-full appearance-none rounded-sm bg-elevated outline-none",
  "accent-[var(--accent-primary)]",
  "[&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none",
  "[&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:rounded-full",
  "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-surface [&::-webkit-slider-thumb]:bg-accent",
  "[&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:cursor-pointer",
  "[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-surface [&::-moz-range-thumb]:bg-accent"
);

/* ------------------------------------------------------------------ */
/*  Main Page                                                          */
/* ------------------------------------------------------------------ */

export default function SurrogatePage() {
  useStageIntent({ specimen: "current", hud: "minimal", surface: "glass-dock" });

  const [expandedModel, setExpandedModel] = useState<string | null>(null);
  const [expandedHelp, setExpandedHelp] = useState(false);
  const [results, setResults] = useState<SurrogateResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [training, setTraining] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressMsg, setProgressMsg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [trainingNotice, setTrainingNotice] = useState<string | null>(null);
  const [predictError, setPredictError] = useState<string | null>(null);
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
          setLoadError(null);
        }
      } else if (res.status >= 500) {
        // Canal honestamente indisponível — nunca mostrar "sem resultados"
        // quando na verdade o backend não respondeu.
        setLoadError(`Channel unavailable (${res.status}).`);
      }
    } catch {
      setLoadError("Could not contact the surrogate-model service.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    fetchResults();
  }, [fetchResults]);

  // ── Train ──
  /**
   * Sem o backend Python a rota responde 200 com `status: "completed"` e uma
   * mensagem explicando que os modelos já vêm treinados. A versão anterior
   * ignorava esse corpo quando `res.ok`, acendia a barra de progresso e
   * terminava com o selo "Training completed" — encenando um treinamento que
   * nunca aconteceu. Agora a resposta é lida sempre, e só há polling quando a
   * rota realmente declara um treino em andamento.
   */
  const startTraining = async () => {
    setTraining(true);
    setProgress(0);
    setProgressMsg("Starting training...");
    setError(null);
    setTrainingNotice(null);

    try {
      const res = await fetch("/api/v1/surrogate", { method: "POST" });
      const data = await res.json().catch(() => ({} as { status?: string; message?: string }));
      if (!res.ok) {
        throw new Error(data.message || `Failed to start training (HTTP ${res.status}).`);
      }
      const state = typeof data.status === "string" ? data.status.toLowerCase() : "";
      const startedARun = state === "running" || state === "started" || state === "pending";
      if (!startedARun && (state || data.message)) {
        setTraining(false);
        setProgress(0);
        setProgressMsg("");
        setTrainingNotice(
          data.message ||
            `No new training run was started (the endpoint reported "${data.status}"); the results below are the pre-computed ones.`,
        );
        fetchResults();
        return;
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
  /**
   * Uma predição rejeitada deixava o resultado anterior na tela sem uma palavra:
   * o usuário movia um slider para um valor impossível e via o número antigo
   * como se fosse a resposta nova. Agora a falha é dita e o resultado obsoleto
   * sai da tela.
   */
  const predict = useCallback(async (p: Record<string, number>) => {
    setPredicting(true);
    try {
      const res = await fetch("/api/v1/surrogate/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      });
      const data = (await res.json().catch(() => null)) as
        | (PredictionResult & { message?: string })
        | null;
      if (!res.ok || !data || data.status === "error") {
        setPrediction(null);
        setPredictError(
          data?.message ?? `Prediction failed (HTTP ${res.status}).`,
        );
        return;
      }
      setPredictError(null);
      setPrediction(data);
    } catch (e) {
      setPrediction(null);
      setPredictError(
        e instanceof Error
          ? `Could not reach the prediction service: ${e.message}`
          : "Could not reach the prediction service.",
      );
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

  /* A predição veio de um surrogate treinado, ou de outra fonte (ex.: a
     solução analítica fechada quando o backend Python não existe)? */
  const predictionFromSurrogate = Object.keys(prediction?.predictions ?? {}).some(
    (key) => SURROGATE_MODEL_KEYS.has(key),
  );

  /* Tempo de FEM por amostra IMPLÍCITO nos dados medidos: inferência × speedup.
     Nada de constante literal — se algum dos dois faltar, o card não aparece. */
  const bestMetrics = results?.models?.[results?.best_model ?? ""];
  const femBaselineSeconds =
    bestMetrics &&
    Number.isFinite(bestMetrics.inference_time_ms) &&
    Number.isFinite(bestMetrics.speedup_vs_fem) &&
    bestMetrics.inference_time_ms > 0 &&
    bestMetrics.speedup_vs_fem > 0
      ? (bestMetrics.inference_time_ms / 1000) * bestMetrics.speedup_vs_fem
      : null;

  const targetIdx = results?.target_names?.indexOf(activeTarget) ?? 0;
  // Calculado uma vez por render e reusado tanto pelo `data=` do BarChart
  // quanto pelas <Cell> de cor — antes o histograma inteiro era recalculado
  // duas vezes no mesmo render.
  const residualData = buildResidualData(targetIdx);

  /* ================================================================ */
  /*  RENDER                                                           */
  /* ================================================================ */

  return (
    <ErrorBoundary name="Surrogate Modeling">
      <div className="flex flex-col gap-6 p-6 text-primary">
        {/* ── Header ── */}
        <div className="flex items-center gap-3">
          <BrainCircuit size={28} className="text-accent" />
        <div data-guide="surrogate-overview">
            <h1 className="text-[22px] font-bold leading-tight tracking-[-0.02em]">
              Surrogate Model (Machine Learning)
            </h1>
            <p className="mt-1 text-[13px] text-tertiary">
              Training and comparison of surrogate models to replace FEM simulations
            </p>
          </div>
        </div>

        {/* ── Educational explainer ── */}
        <Drilldown
          expanded={expandedHelp}
          onToggle={() => setExpandedHelp(!expandedHelp)}
          accentColor="var(--accent-primary, #2dd4bf)"
          detail={
            <div className="flex flex-col gap-3">
              <DrilldownSection title="The Concept" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  A complete FEM simulation can take minutes to hours. Surrogate models are fast approximations trained on FEM results. After seeing 100 input-to-output examples, a model can predict new cases almost instantly. Speedup can exceed 10,000×.
                </p>
              </DrilldownSection>
              <DrilldownSection title="The Models Compared Here" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  This page compares three scalar surrogates: GP (Gaussian Process), a probabilistic model that reports uncertainty with each prediction; MLP (Multi-Layer Perceptron), a classic neural network; and RF (Random Forest), a decision-tree ensemble robust to outliers. Two further models from the same project — FNO (Fourier Neural Operator) and PINN (Physics-Informed Neural Network) — predict whole fields rather than these three scalars, so they appear only in the Analytics model inventory, with metrics measured on that field task. The two pages therefore report different numbers for the same model name on purpose.
                </p>
              </DrilldownSection>
              <DrilldownSection title="How to Evaluate" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  R² (coefficient of determination): closer to 1.0 is better. Above 0.95 is excellent and above 0.90 is good. MAE (mean absolute error): lower is better. Speedup measures how much faster the model is than original FEM; values above 1,000× are highly useful.
                </p>
              </DrilldownSection>
            </div>
          }
        >
          <div
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-2.5 transition-colors",
              expandedHelp ? "bg-accent-subtle" : "bg-transparent"
            )}
          >
            <span className="text-[13px] text-secondary">
              What surrogate models are and why they are useful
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

        {/* ── Training controls ── */}
        <Card data-guide="surrogate-run">
          <div className="flex flex-wrap items-center gap-4">
            <Button variant="primary" size="lg" onClick={startTraining} disabled={training}>
              {training ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
              {training ? "Training..." : "Train Models"}
            </Button>

            {training && (
              <div className="min-w-[200px] flex-1">
                <div className="mb-1 flex justify-between text-[12px] text-tertiary">
                  <span>{progressMsg}</span>
                  <span className="font-mono tabular-nums">{(progress ?? 0).toFixed(1)}%</span>
                </div>
                <div className="h-0.5 overflow-hidden bg-default">
                  <div
                    className="h-full bg-running transition-[width] duration-300 ease-out"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {results && !training && (
              <Badge color="var(--status-success, #34d399)">
                <Trophy size={12} />
                Pretrained results loaded
              </Badge>
            )}
          </div>
          {trainingNotice && (
            <p role="status" aria-live="polite" className="mt-2 max-w-[640px] text-[13px] text-secondary">
              {trainingNotice}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-[13px] text-error">{error}</p>
          )}
        </Card>

        {/* ── Results ── */}
        {loading && !results && (
          <div className="py-10 text-center text-tertiary">
            <Loader2 size={24} className="mx-auto animate-spin" />
            <p className="mt-2">Loading results...</p>
          </div>
        )}

        {!loading && !results && loadError && (
          <OfflineInstrument
            resource="Surrogate Models"
            message={loadError}
            alternative="train a new batch with “Train Models” above"
          />
        )}

        {!loading && !results && !loadError && (
          <div className="py-10 text-center text-[14px] text-tertiary">
            No results available. Train the models to view the comparison.
          </div>
        )}

        {results && (
          <>
            {/* ── Two-column layout ── */}
            <div data-guide="surrogate-results" className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              {/* ── LEFT: Model Comparison Table ── */}
              <div className="flex flex-col gap-5">
                <Card>
                  <CardTitle icon={Activity}>Model Comparison</CardTitle>
                  <ScrollableTable label="Model comparison" className="rounded-md border border-subtle">
                    <table className="w-full min-w-[420px] border-collapse font-mono">
                      <thead>
                        <tr className="border-b border-subtle">
                          <th className={thLeftClass}>Model</th>
                          <th className={thClass}>R² (mean)</th>
                          <th className={thClass}>MAE (mean)</th>
                          <th className={thClass}>Speedup</th>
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
                          const isExpanded = expandedModel === name;
                          const accent = MODEL_COLORS[name] || "var(--text-tertiary)";

                          return (
                            <React.Fragment key={name}>
                              <tr
                                role="button"
                                tabIndex={0}
                                aria-expanded={isExpanded}
                                aria-label={`${MODEL_LABELS[name] || name} — expand detailed metrics`}
                                onClick={() => setExpandedModel(isExpanded ? null : name)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    setExpandedModel(isExpanded ? null : name);
                                  }
                                }}
                                className={cn(
                                  "cursor-pointer border-l-2 transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus",
                                  isExpanded ? "border-b-0" : "border-b border-b-subtle",
                                  isBest ? "bg-accent-subtle" : "bg-transparent"
                                )}
                                style={{ borderLeftColor: isBest ? "var(--accent-primary)" : "transparent" }}
                              >
                                <td className={tdLeftClass}>
                                  <span className="flex items-center gap-2">
                                    <span
                                      aria-hidden="true"
                                      className="h-2 w-2 shrink-0 rounded-full"
                                      style={{ background: accent }}
                                    />
                                    <span className={isBest ? "font-semibold" : "font-normal"}>
                                      {MODEL_LABELS[name] || name}
                                    </span>
                                  </span>
                                </td>
                                <td className={cn(tdClass, "relative")}>
                                  <span
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-y-2 left-2 rounded-sm opacity-25"
                                    style={{
                                      width: `calc((100% - 16px) * ${Math.max(0, Math.min(1, avgR2))})`,
                                      background: r2Color(avgR2),
                                    }}
                                  />
                                  <span className="relative font-semibold" style={{ color: r2Color(avgR2) }}>
                                    {(avgR2 ?? 0).toFixed(4)}
                                  </span>
                                </td>
                                <td className={cn(tdClass, "text-secondary")}>{avgMAE.toExponential(3)}</td>
                                <td className={cn(tdClass, "font-semibold text-accent")}>
                                  {fmtSpeedupX(m?.speedup_vs_fem)}
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr>
                                  <td colSpan={4} className="border-b border-subtle p-0">
                                    <div
                                      className="animate-[drilldown-in_200ms_ease_both] border-l pl-4 pb-3 pt-2"
                                      style={{ borderColor: `${accent}33` }}
                                    >
                                      <DrilldownSection title="Detailed metrics" accentColor={accent}>
                                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                                          {Object.entries(m.r2 ?? {}).map(([target, val]) => (
                                            <MetricBox
                                              key={`r2-${target}`}
                                              label={`R² — ${targetShort(target)}`}
                                              value={(val ?? 0).toFixed(4)}
                                              valueClassName="!text-[16px]"
                                            />
                                          ))}
                                          <MetricBox label="MAE (mean)" value={fmt(avgMAE)} />
                                          <MetricBox label="RMSE (mean)" value={fmt(avgRMSE)} />
                                          <MetricBox
                                            label="Training time"
                                            value={`${(m.training_time_seconds ?? 0).toFixed(2)}s`}
                                          />
                                          <MetricBox
                                            label="Inference time"
                                            value={`${(m.inference_time_ms ?? 0).toFixed(2)}ms`}
                                          />
                                          <MetricBox
                                            label="Speedup vs FEM"
                                            value={fmtSpeedupX(m?.speedup_vs_fem)}
                                            valueClassName="text-accent"
                                          />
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
                </Card>

                {/* ── Speedup Card ── */}
                {results.best_model && results.models[results.best_model] && (
                  <Card
                    className="text-center"
                    style={{
                      background:
                        "linear-gradient(135deg, var(--bg-surface) 0%, var(--accent-subtle) 100%)",
                    }}
                  >
                    <Zap size={28} className="mx-auto mb-2 text-accent" />
                    <div className="font-mono text-[40px] font-extrabold tracking-[-0.03em] text-accent">
                      {fmtSpeedupX(results.models?.[results.best_model]?.speedup_vs_fem)}
                    </div>
                    <div className="mt-1 text-[14px] text-secondary">faster than FEM</div>
                    <div className="mt-2 text-[12px] text-tertiary">
                      Best model: {MODEL_LABELS[results.best_model] ?? results.best_model} |{" "}
                      Inference: {(results.models?.[results.best_model]?.inference_time_ms ?? 0).toFixed(2)} ms/sample
                    </div>
                  </Card>
                )}

                {/* ── Per-target R2 breakdown ── */}
                <Card>
                  <CardTitle icon={Gauge}>R² by Output Variable</CardTitle>
                  <div className="flex flex-col gap-2">
                    {(results.target_names ?? []).map((t) => (
                      <div key={t}>
                        <div className="mb-0.5 text-[12px] text-secondary">
                          {TARGET_LABELS[t] || t}
                        </div>
                        <div className="flex gap-1.5">
                          {Object.entries(results.models ?? {}).map(([name, m]) => {
                            const val = m.r2?.[t] ?? 0;
                            return (
                              <div
                                key={name}
                                className="relative h-5 flex-1 overflow-hidden rounded bg-elevated"
                              >
                                <div
                                  className="h-full rounded opacity-70"
                                  style={{
                                    width: `${Math.max(0, Math.min(100, val * 100))}%`,
                                    background: MODEL_COLORS[name],
                                  }}
                                />
                                <span className="absolute right-1 top-0.5 font-mono text-[10px] font-semibold tabular-nums text-primary">
                                  {(val ?? 0).toFixed(3)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="mt-0.5 flex gap-1.5">
                          {Object.entries(results.models ?? {}).map(([name]) => (
                            <div key={name} className="flex-1 text-center text-[9px] text-tertiary">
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
              <div className="flex flex-col gap-5">
                {/* Target selector */}
                <Card>
                  <div className="mb-3.5 flex items-center gap-3">
                    <h3 className="text-[14px] font-semibold text-primary">Actual vs Predicted</h3>
                    <div className="ml-auto flex gap-1">
                      {(results.target_names ?? []).map((t) => (
                        <button
                          key={t}
                          onClick={() => setActiveTarget(t)}
                          data-liquid=""
                          className={cn(
                            "rounded border px-2.5 py-1 text-[11px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus",
                            activeTarget === t
                              ? "border-accent bg-accent-subtle font-semibold text-accent"
                              : "border-subtle bg-transparent font-normal text-tertiary hover:text-secondary"
                          )}
                        >
                          {targetShort(t)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Scatter plot */}
                  <div className="chart-reveal h-[320px]">
                    <ResponsiveContainer width="100%" height="100%">
                      {/* bottom=44: a legenda ocupa a faixa de baixo do gráfico
                          e antes era desenhada POR CIMA do rótulo do eixo X. */}
                      <ScatterChart margin={{ top: 28, right: 20, bottom: 44, left: 20 }}>
                        <CartesianGrid {...gridProps} />
                        <XAxis
                          dataKey="actual"
                          type="number"
                          name="Actual"
                          {...axisProps}
                          label={{ value: `Actual ${TARGET_LABELS[activeTarget] ?? activeTarget}`, position: "bottom", fill: "var(--text-tertiary)", fontSize: 10 }}
                          tickFormatter={(v: number) => v.toExponential(1)}
                        />
                        <YAxis
                          dataKey="predicted"
                          type="number"
                          name="Predicted"
                          {...axisProps}
                          label={{ value: `Predicted ${TARGET_LABELS[activeTarget] ?? activeTarget}`, angle: -90, position: "left", fill: "var(--text-tertiary)", fontSize: 10 }}
                          tickFormatter={(v: number) => v.toExponential(1)}
                        />
                        <Tooltip
                          content={<InstrumentTooltip />}
                          cursor={crosshairCursor}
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
                            isAnimationActive={false}
                          />
                        ))}
                        <Legend
                          verticalAlign="top"
                          align="center"
                          height={24}
                          wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)" }}
                        />
                      </ScatterChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Residual distribution */}
                <Card>
                  <h3 className="mb-3.5 text-[14px] font-semibold text-primary">
                    Residual Distribution ({MODEL_LABELS[results.best_model] ?? results.best_model ?? "N/A"})
                  </h3>
                  <div className="chart-reveal h-[200px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={residualData}
                        margin={{ top: 5, right: 10, bottom: 20, left: 10 }}
                      >
                        <CartesianGrid {...gridProps} />
                        <XAxis
                          dataKey="range"
                          {...axisProps}
                          tick={{ ...axisProps.tick, fontSize: 9 }}
                          angle={-30}
                          textAnchor="end"
                          label={{ value: `Residual ${TARGET_LABELS[activeTarget] ?? activeTarget}`, position: "insideBottom", offset: -10, fill: "var(--text-tertiary)", fontSize: 9 }}
                        />
                        <YAxis {...axisProps} label={{ value: "Samples (count)", angle: -90, position: "insideLeft", offset: 6, fill: "var(--text-tertiary)", fontSize: 9 }} />
                        <Tooltip content={<InstrumentTooltip />} cursor={barCursor} />
                        {/* isAnimationActive=false: same fix as /analytics'
                            Desempenho chart — recharts' default height/y
                            tween (an SVG-attribute animation, not
                            opacity/transform — already out of bounds for
                            rule 10 on motion) never gets to settle and the
                            bars stay invisible. */}
                        <Bar dataKey="count" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                          {residualData.map((_, i) => (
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
            <Card data-guide="surrogate-predictor">
              <CardTitle icon={Sliders} size={16}>Interactive Predictor</CardTitle>

              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                {/* Sliders */}
                <div className="flex flex-col gap-4">
                  {PARAM_CONFIG.map((cfg) => {
                    const value = params[cfg.key];
                    // For log-scale, slider works in log space
                    const sliderMin = cfg.log ? Math.log10(cfg.min) : cfg.min;
                    const sliderMax = cfg.log ? Math.log10(cfg.max) : cfg.max;
                    const sliderVal = cfg.log ? Math.log10(value) : value;

                    return (
                      <div key={cfg.key}>
                        <div className="mb-1 flex justify-between text-[12px] text-secondary">
                          <span>{cfg.label}</span>
                          <span className="font-mono text-accent">
                            {cfg.log ? (value ?? 0).toExponential(2) : (value ?? 0).toFixed(3)} {cfg.unit}
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label={cfg.label}
                          min={sliderMin}
                          max={sliderMax}
                          step={(sliderMax - sliderMin) / 200}
                          value={sliderVal}
                          onChange={(e) => {
                            const raw = parseFloat(e.target.value);
                            const newVal = cfg.log ? Math.pow(10, raw) : raw;
                            handleParamChange(cfg.key, newVal);
                          }}
                          className={rangeInputClassName}
                        />
                        <div className="mt-0.5 flex justify-between text-[10px] text-tertiary">
                          <span>{cfg.log ? cfg.min.toExponential(0) : cfg.min}</span>
                          <span>{cfg.log ? cfg.max.toExponential(0) : cfg.max}</span>
                        </div>
                      </div>
                    );
                  })}

                  <Button
                    variant="outline"
                    onClick={() => predict(params)}
                    disabled={predicting}
                    className="mt-2"
                  >
                    {predicting ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Zap size={14} />
                    )}
                    Predict
                  </Button>
                </div>

                {/* Prediction results */}
                <div>
                  {predictError && (
                    <p
                      role="alert"
                      className="mb-3 rounded-md border border-[color:var(--status-error)] bg-[rgba(248,113,113,0.06)] px-3 py-2 text-[12px] leading-[1.5] text-[color:var(--status-error)]"
                    >
                      {predictError}
                    </p>
                  )}
                  {prediction && prediction.predictions ? (
                    <div className="flex flex-col gap-3">
                      {Object.entries(prediction.predictions ?? {}).map(([modelName, pred]) => {
                        if (pred.error || !pred.values) return null;
                        const isBest = modelName === results.best_model;

                        return (
                          <div
                            key={modelName}
                            className="rounded-lg border p-3.5"
                            style={{
                              background: isBest ? "var(--accent-subtle)" : "var(--bg-elevated)",
                              borderColor: isBest ? "var(--accent-glow)" : "var(--border-subtle)",
                            }}
                          >
                            <div className="mb-2.5 flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="h-2 w-2 rounded-full"
                                style={{ background: MODEL_COLORS[modelName] || "var(--text-tertiary)" }}
                              />
                              <span className="text-[13px] font-semibold">
                                {PREDICTION_SOURCE_LABELS[modelName] || modelName}
                              </span>
                              {isBest && <Badge color="var(--status-success, #34d399)">Best</Badge>}
                            </div>

                            {PREDICTION_SOURCE_NOTES[modelName] && (
                              <p className="mb-2.5 text-[11px] leading-[1.5] text-tertiary">
                                {PREDICTION_SOURCE_NOTES[modelName]}
                              </p>
                            )}

                            <div className="flex flex-col gap-1.5">
                              {Object.entries(pred.values ?? {}).map(([k, v]) => (
                                <div key={k} className="flex justify-between text-[12px]">
                                  <span className="text-tertiary">{TARGET_LABELS[k] || k}</span>
                                  <span className="font-mono font-semibold text-primary">{fmt(v)}</span>
                                </div>
                              ))}
                            </div>

                            {/* Uncertainty for GP */}
                            {pred.uncertainty && (
                              <div className="mt-2 border-t border-subtle pt-2">
                                <span className="text-[11px] text-tertiary">Uncertainty (1 sigma):</span>
                                <div className="mt-1 flex flex-col gap-0.5">
                                  {Object.entries(pred.uncertainty ?? {}).map(([k, v]) => (
                                    <div key={k} className="flex justify-between text-[11px]">
                                      <span className="text-tertiary">
                                        {targetShort(k)}
                                      </span>
                                      <span className="font-mono text-warning">+/- {fmt(v)}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Time comparison — só quando a predição veio mesmo de um
                          surrogate e os dois tempos são medidos. O "FEM 10s"
                          literal era inventado; o tempo de FEM agora é derivado
                          do próprio par (inferência medida × speedup medido) e
                          o card some quando a fonte não é um surrogate. */}
                      {predictionFromSurrogate && femBaselineSeconds != null && (
                        <div className="rounded-lg border border-subtle bg-elevated p-3.5 text-center">
                          <div className="mb-1.5 text-[12px] text-tertiary">Time Comparison</div>
                          <div className="flex items-baseline justify-center gap-6">
                            <div>
                              <div className="text-[11px] text-tertiary">Surrogate</div>
                              <div className="font-mono text-[20px] font-bold text-success">
                                {(results.models?.[results.best_model]?.inference_time_ms ?? 0).toFixed(1)}ms
                              </div>
                            </div>
                            <div className="text-[16px] text-tertiary">vs</div>
                            <div>
                              <div className="text-[11px] text-tertiary">FEM</div>
                              <div className="font-mono text-[20px] font-bold text-error">
                                {femBaselineSeconds.toFixed(2)}s
                              </div>
                            </div>
                            <div className="text-[16px] text-tertiary">|</div>
                            <div>
                              <div className="text-[11px] text-tertiary">Speedup</div>
                              <div className="font-mono text-[20px] font-bold text-accent">
                                {fmtSpeedupX(results.models?.[results.best_model]?.speedup_vs_fem)}
                              </div>
                            </div>
                          </div>
                          <p className="mt-2 text-[11px] leading-[1.5] text-tertiary">
                            Both times are measured on the evaluation run of{" "}
                            {MODEL_LABELS[results.best_model] ?? results.best_model}; the FEM
                            figure is the per-sample solver baseline behind the reported speedup.
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex h-full min-h-[160px] items-center justify-center px-8 text-center text-[13px] text-tertiary">
                      Adjust the parameters and click &ldquo;Predict&rdquo; or move the sliders
                      to obtain real-time predictions.
                    </div>
                  )}
                </div>
              </div>
            </Card>
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}
