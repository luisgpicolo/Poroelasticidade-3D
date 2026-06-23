"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import {
  ScatterChart,
  Scatter,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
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
  permeability: "Permeabilidade (k)",
  young_modulus: "M. Young (E)",
  biot_coefficient: "Coef. Biot (alpha)",
  porosity: "Porosidade (phi)",
  poisson_ratio: "Coef. Poisson (nu)",
};

const PARAM_UNITS: Record<string, string> = {
  permeability: "m^2",
  young_modulus: "Pa",
  biot_coefficient: "",
  porosity: "",
  poisson_ratio: "",
};

/* ------------------------------------------------------------------ */
/*  Viridis-like color ramp (0..1 -> hex)                              */
/* ------------------------------------------------------------------ */
function viridis(t: number): string {
  // Simplified viridis palette with 5 stops
  const stops = [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ];
  const idx = Math.min(Math.max(t, 0), 1) * (stops.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(lo + 1, stops.length - 1);
  const frac = idx - lo;
  const r = Math.round(stops[lo][0] + (stops[hi][0] - stops[lo][0]) * frac);
  const g = Math.round(stops[lo][1] + (stops[hi][1] - stops[lo][1]) * frac);
  const b = Math.round(stops[lo][2] + (stops[hi][2] - stops[lo][2]) * frac);
  return `rgb(${r},${g},${b})`;
}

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
  if (v == null || !Number.isFinite(v)) return "--";
  if (Math.abs(v) < 0.01 || Math.abs(v) > 1e6) return v.toExponential(digits);
  return v.toFixed(digits);
}

function formatParam(name: string, value: number): string {
  if (name === "permeability" || name === "young_modulus") {
    return value.toExponential(3);
  }
  return value.toFixed(4);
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

function ProgressBar({ progress }: { progress: number }) {
  return (
    <div
      style={{
        width: "100%",
        height: 6,
        backgroundColor: "var(--bg-elevated)",
        borderRadius: 3,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          width: `${Math.min(100, Math.max(0, progress))}%`,
          height: "100%",
          backgroundColor: "var(--accent-primary, #2dd4bf)",
          borderRadius: 3,
          transition: "width 0.3s ease",
        }}
      />
    </div>
  );
}

function DarkTooltipContent({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    color?: string;
    payload?: Record<string, unknown>;
  }>;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        borderRadius: 6,
        padding: "8px 12px",
        fontSize: 11,
        fontFamily: mono,
        boxShadow:
          "0 4px 6px -1px rgba(0,0,0,0.3), 0 2px 4px -2px rgba(0,0,0,0.2)",
      }}
    >
      {payload.map((p, i) => (
        <div
          key={i}
          style={{
            color: p.color || "var(--text-primary)",
            fontFamily: mono,
          }}
        >
          {p.name}: {typeof p.value === "number" ? formatSci(p.value) : p.value}
        </div>
      ))}
    </div>
  );
}

function BestSolutionCard({
  title,
  icon: Icon,
  iconColor,
  label,
  value,
  params,
}: {
  title: string;
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  iconColor: string;
  label: string;
  value: number;
  params: Record<string, number>;
}) {
  return (
    <Card>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginBottom: 14,
        }}
      >
        <Icon size={16} style={{ color: iconColor }} />
        <h3
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--text-primary)",
            margin: 0,
          }}
        >
          {title}
        </h3>
      </div>
      <div
        style={{
          fontSize: 11,
          color: "var(--text-tertiary)",
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          marginBottom: 4,
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: 22,
          fontWeight: 700,
          fontFamily: mono,
          color: iconColor,
          marginBottom: 14,
        }}
      >
        {formatSci(value)}
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "6px 16px",
        }}
      >
        {Object.entries(params != null && typeof params === "object" ? params : {}).map(([k, v]) => (
          <div key={k} style={{ fontSize: 11, fontFamily: mono }}>
            <span style={{ color: "var(--text-tertiary)" }}>
              {PARAM_LABELS[k]?.split(" (")[0] ?? k}:{" "}
            </span>
            <span style={{ color: "var(--text-secondary)" }}>
              {formatParam(k, typeof v === "number" ? v : 0)}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function OptimizationPage() {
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
    setStatusMsg("Iniciando otimização...");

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

  // Importance bar data
  const importanceData = (objective: "displacement" | "consolidation_time") => {
    const raw = results?.parameter_importance?.[objective];
    const imp = (raw != null && typeof raw === "object") ? raw : {};
    return Object.entries(imp)
      .map(([k, v]) => ({
        name: PARAM_LABELS[k]?.split(" (")[0] ?? k,
        value: typeof v === "number" ? v : 0,
        key: k,
      }))
      .sort((a, b) => b.value - a.value);
  };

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
    <div
      style={{
        backgroundColor: "var(--bg-base)",
        minHeight: "100vh",
        padding: "32px 36px",
      }}
    >
      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Target
            size={22}
            style={{ color: "var(--accent-primary, #2dd4bf)" }}
          />
          <h1
            style={{
              fontSize: 20,
              fontWeight: 600,
              color: "var(--text-primary)",
              margin: 0,
              lineHeight: 1.3,
            }}
          >
            Otimização Multi-objetivo
          </h1>
        </div>
        <p
          style={{
            fontSize: 13,
            color: "var(--text-tertiary)",
            margin: "6px 0 0",
            maxWidth: 700,
          }}
        >
          Busca determinística (amostragem quasi-aleatória semeada) sobre o solver
          analítico de Terzaghi, com ordenação não-dominada para a Frente de
          Pareto. Objetivo 1: minimizar subsidência. Objetivo 2: maximizar tempo
          de consolidação. (A otimização bayesiana/Optuna requer o backend Python.)
        </p>
      </div>

      {/* Educational explainer */}
      <div style={{ marginBottom: 20 }}>
        <Drilldown
          expanded={expandedHelp}
          onToggle={() => setExpandedHelp(!expandedHelp)}
          accentColor="var(--accent-primary, #2dd4bf)"
          detail={
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <DrilldownSection title="O Conceito" accentColor="var(--accent-primary, #2dd4bf)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Você quer encontrar a combinacao perfeita de parâmetros que minimize o deslocamento do reservatório ou o tempo de consolidação. Testar TODAS as combinacoes possiveis levaria anos. A otimização bayesiana e inteligente: ela aprende com cada tentativa (trial) e escolhe o próximo ponto a testar de forma estrategica, convergindo para o ótimo com muito menos tentativas.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Trials e Convergência" accentColor="var(--accent-primary, #2dd4bf)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Cada trial é uma simulação com parâmetros diferentes. O gráfico de convergência mostra como o melhor resultado vai melhorando a cada trial. No início os trials são mais exploratórios (testando regiões desconhecidas), depois ficam mais focados (refinando a melhor região encontrada).
                </p>
              </DrilldownSection>
              <DrilldownSection title="Frente de Pareto" accentColor="var(--accent-primary, #2dd4bf)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Quando há mais de um objetivo (ex: minimizar deslocamento E tempo), não existe uma única solução perfeita — existe um conjunto de soluções onde melhorar um objetivo piora o outro. Esse conjunto é a Frente de Pareto. Cada ponto na frente é &ldquo;ótimo&rdquo; no sentido de que nenhuma outra solução é melhor em TODOS os objetivos.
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
              backgroundColor: expandedHelp ? "rgba(45, 212, 191, 0.06)" : "transparent",
              transition: "background-color 0.15s",
            }}
          >
            <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
              O que é otimização bayesiana e como ler os resultados
            </span>
            <span style={{ fontSize: 10, color: "var(--text-tertiary)", transform: expandedHelp ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s", marginLeft: "auto" }}>
              &#9660;
            </span>
          </div>
        </Drilldown>
      </div>

      {/* Run Optimization */}
      <Card style={{ marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <div>
            <div
              style={{
                fontSize: 14,
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: 4,
              }}
            >
              Executar Otimização
            </div>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {status === "running"
                ? statusMsg || `Progresso: ${(progress ?? 0).toFixed(0)}%`
                : status === "completed"
                  ? "Otimização concluida. Clique para re-executar."
                  : status === "error"
                    ? error ?? "Erro na otimização."
                    : "200 amostras determinísticas sobre o solver analítico. Clique para executar."}
            </div>
          </div>

          <button
            onClick={handleRun}
            disabled={status === "running"}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 20px",
              fontSize: 13,
              fontWeight: 500,
              color: "#fff",
              backgroundColor: "var(--accent-primary, #2dd4bf)",
              border: "none",
              borderRadius: 6,
              cursor: status === "running" ? "not-allowed" : "pointer",
              opacity: status === "running" ? 0.6 : 1,
              transition: "opacity 0.15s",
              whiteSpace: "nowrap",
            }}
          >
            {status === "running" ? (
              <Loader2
                size={14}
                style={{ animation: "spin 1s linear infinite" }}
              />
            ) : (
              <Play size={14} />
            )}
            {status === "running"
              ? "Executando..."
              : "Executar Otimização"}
          </button>
        </div>

        {status === "running" && (
          <div style={{ marginTop: 12 }}>
            <ProgressBar progress={progress} />
          </div>
        )}

        {status === "error" && (
          <div
            style={{
              marginTop: 12,
              display: "flex",
              alignItems: "center",
              gap: 6,
              color: "var(--status-error, #ff4060)",
              fontSize: 12,
            }}
          >
            <AlertCircle size={14} />
            {error}
          </div>
        )}
      </Card>

      {/* Idle state */}
      {status === "idle" && !results && (
        <div
          style={{
            textAlign: "center",
            padding: "64px 0",
            color: "var(--text-tertiary)",
            fontSize: 14,
          }}
        >
          Nenhum resultado disponível. Execute a otimização para visualizar a
          frente de Pareto.
        </div>
      )}

      {/* Results */}
      {results && (
        <>
          {/* Row 1: Pareto Front + Convergence */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 20,
              marginBottom: 20,
            }}
          >
            {/* Pareto Front scatter */}
            <Card>
              <CardTitle icon={Target}>Frente de Pareto</CardTitle>
              <p
                style={{
                  fontSize: 11,
                  color: "var(--text-tertiary)",
                  margin: "-8px 0 12px",
                }}
              >
                Cada ponto é um trial. Pontos Pareto-ótimos destacados com borda
                e tamanho maior.
              </p>
              <div style={{ height: 320 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart
                    margin={{ top: 10, right: 20, bottom: 20, left: 10 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--border-subtle)"
                    />
                    <XAxis
                      type="number"
                      dataKey="x"
                      name="Deslocamento Max"
                      tick={{
                        fill: "var(--text-tertiary)",
                        fontSize: 10,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                      label={{
                        value: "Max Displacement",
                        position: "insideBottom",
                        offset: -10,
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
                      name="T. Consolidação"
                      tick={{
                        fill: "var(--text-tertiary)",
                        fontSize: 10,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                      label={{
                        value: "Consolidation Time (s)",
                        angle: -90,
                        position: "insideLeft",
                        offset: 10,
                        style: {
                          fill: "var(--text-tertiary)",
                          fontSize: 11,
                          fontFamily: mono,
                        },
                      }}
                    />
                    <Tooltip content={<DarkTooltipContent />} />
                    <Scatter data={scatterData} name="Trials">
                      {scatterData.map((entry, index) => (
                        <Cell
                          key={index}
                          fill={
                            entry.isPareto
                              ? "var(--accent-primary, #2dd4bf)"
                              : viridis(entry.trial / maxTrial)
                          }
                          r={entry.isPareto ? 6 : 3}
                          stroke={
                            entry.isPareto ? "#fff" : "none"
                          }
                          strokeWidth={entry.isPareto ? 1.5 : 0}
                          fillOpacity={entry.isPareto ? 1 : 0.6}
                        />
                      ))}
                    </Scatter>
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* Optimization History (convergence) */}
            <Card>
              <CardTitle icon={TrendingDown}>
                Histórico de Convergência
              </CardTitle>
              <p
                style={{
                  fontSize: 11,
                  color: "var(--text-tertiary)",
                  margin: "-8px 0 12px",
                }}
              >
                Melhor deslocamento encontrado ao longo dos trials.
              </p>
              <div style={{ height: 320 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={Array.isArray(results.optimization_history) ? results.optimization_history : []}
                    margin={{ top: 10, right: 20, bottom: 20, left: 10 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--border-subtle)"
                    />
                    <XAxis
                      dataKey="trial"
                      tick={{
                        fill: "var(--text-tertiary)",
                        fontSize: 10,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                      label={{
                        value: "Trial",
                        position: "insideBottom",
                        offset: -10,
                        style: {
                          fill: "var(--text-tertiary)",
                          fontSize: 11,
                          fontFamily: mono,
                        },
                      }}
                    />
                    <YAxis
                      tick={{
                        fill: "var(--text-tertiary)",
                        fontSize: 10,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                      label={{
                        value: "Best Displacement",
                        angle: -90,
                        position: "insideLeft",
                        offset: 10,
                        style: {
                          fill: "var(--text-tertiary)",
                          fontSize: 11,
                          fontFamily: mono,
                        },
                      }}
                    />
                    <Tooltip content={<DarkTooltipContent />} />
                    <Line
                      type="stepAfter"
                      dataKey="best_displacement"
                      name="Best Displacement"
                      stroke="var(--accent-primary, #2dd4bf)"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Row 2: Best Solutions cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 20,
              marginBottom: 20,
            }}
          >
            {results.best_min_displacement && (
            <BestSolutionCard
              title="Min Subsidencia"
              icon={TrendingDown}
              iconColor="var(--status-success, #00e68a)"
              label="Deslocamento Maximo"
              value={results.best_min_displacement.value}
              params={results.best_min_displacement.params ?? {}}
            />
            )}
            {results.best_max_consolidation && (
            <BestSolutionCard
              title="Max Estabilidade"
              icon={Shield}
              iconColor="#2dd4bf"
              label="Tempo de Consolidação (s)"
              value={results.best_max_consolidation.value}
              params={results.best_max_consolidation.params ?? {}}
            />
            )}
          </div>

          {/* Row 3: Parameter Importance */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 20,
              marginBottom: 20,
            }}
          >
            <Card>
              <CardTitle icon={BarChart3}>
                Importancia - Deslocamento
              </CardTitle>
              <div style={{ height: 220 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={importanceData("displacement")}
                    layout="vertical"
                    barCategoryGap="20%"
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
                        fontSize: 10,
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
                        fontSize: 11,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                    />
                    <Tooltip content={<DarkTooltipContent />} />
                    <Bar
                      dataKey="value"
                      name="Importancia"
                      fill="var(--accent-primary, #2dd4bf)"
                      radius={[0, 3, 3, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card>
              <CardTitle icon={BarChart3}>
                Importancia - T. Consolidação
              </CardTitle>
              <div style={{ height: 220 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={importanceData("consolidation_time")}
                    layout="vertical"
                    barCategoryGap="20%"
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
                        fontSize: 10,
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
                        fontSize: 11,
                        fontFamily: mono,
                      }}
                      axisLine={{ stroke: "var(--border-subtle)" }}
                      tickLine={false}
                    />
                    <Tooltip content={<DarkTooltipContent />} />
                    <Bar
                      dataKey="value"
                      name="Importancia"
                      fill="var(--status-success, #00e68a)"
                      radius={[0, 3, 3, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Row 4: Summary metrics */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, 1fr)",
              gap: 20,
              marginBottom: 20,
            }}
          >
            <Card>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                <Hash size={12} style={{ color: "var(--text-tertiary)" }} />
                <span style={{ fontSize: 10, fontWeight: 500, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  Trials Executados
                </span>
              </div>
              <span style={{ fontSize: 22, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                {results.n_trials ?? 0}
              </span>
            </Card>
            <Card>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                <Target size={12} style={{ color: "var(--text-tertiary)" }} />
                <span style={{ fontSize: 10, fontWeight: 500, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  Solucoes Pareto
                </span>
              </div>
              <span style={{ fontSize: 22, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                {(results.pareto_front ?? []).length}
              </span>
            </Card>
            <Card>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                <Clock size={12} style={{ color: "var(--text-tertiary)" }} />
                <span style={{ fontSize: 10, fontWeight: 500, color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  Tempo Total
                </span>
              </div>
              <span style={{ fontSize: 22, fontWeight: 600, fontFamily: mono, color: "var(--text-primary)" }}>
                {(results.elapsed_seconds ?? 0).toFixed(1)}s
              </span>
            </Card>
          </div>

          {/* Row 5: Trial History table */}
          <Card>
            <CardTitle icon={Hash}>Histórico de Trials</CardTitle>
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 11,
                  fontFamily: mono,
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid var(--border-subtle)",
                    }}
                  >
                    <th style={thStyle}>#</th>
                    <th style={thStyle}>k (m^2)</th>
                    <th style={thStyle}>E (Pa)</th>
                    <th style={thStyle}>alpha</th>
                    <th style={thStyle}>phi</th>
                    <th style={thStyle}>nu</th>
                    <th style={thStyle}>Displacement</th>
                    <th style={thStyle}>T. Consol. (s)</th>
                    <th style={thStyle}>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedTrials.map((t) => {
                    const isPareto = paretoSet.has(
                      `${(t.displacement ?? 0).toFixed(8)}_${(t.consolidation_time ?? 0).toFixed(8)}`
                    );
                    const isBest = t.number === bestTrialNumber;
                    return (
                      <React.Fragment key={t.number}>
                        <tr
                          onClick={() =>
                            setExpandedTrial(expandedTrial === t.number ? null : t.number)
                          }
                          style={{
                            borderBottom: expandedTrial === t.number ? "none" : "1px solid var(--border-subtle)",
                            backgroundColor: isPareto
                              ? "rgba(45, 212, 191, 0.08)"
                              : "transparent",
                            cursor: "pointer",
                            borderLeft: expandedTrial === t.number ? "2px solid #fb923c" : "2px solid transparent",
                            transition: "border-color 0.15s, background-color 0.15s",
                          }}
                        >
                          <td style={tdStyle}>{t.number}</td>
                          <td style={tdStyle}>
                            {formatParam("permeability", t.params?.permeability ?? 0)}
                          </td>
                          <td style={tdStyle}>
                            {formatParam("young_modulus", t.params?.young_modulus ?? 0)}
                          </td>
                          <td style={tdStyle}>
                            {t.params?.biot_coefficient?.toFixed(4) ?? "--"}
                          </td>
                          <td style={tdStyle}>
                            {t.params?.porosity?.toFixed(4) ?? "--"}
                          </td>
                          <td style={tdStyle}>
                            {t.params?.poisson_ratio?.toFixed(4) ?? "--"}
                          </td>
                          <td style={tdStyle}>
                            {formatSci(t.displacement)}
                          </td>
                          <td style={tdStyle}>
                            {formatSci(t.consolidation_time)}
                          </td>
                          <td style={tdStyle}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span
                                style={{
                                  color:
                                    t.state === "COMPLETE"
                                      ? "var(--status-success, #00e68a)"
                                      : "var(--status-error, #ff4060)",
                                  fontSize: 10,
                                }}
                              >
                                {t.state === "COMPLETE" ? "OK" : "FAIL"}
                              </span>
                              <span style={{ fontSize: 10, color: "var(--text-tertiary)", transform: expandedTrial === t.number ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }}>
                                &#9660;
                              </span>
                            </div>
                          </td>
                        </tr>
                        {expandedTrial === t.number && (
                          <tr>
                            <td colSpan={9} style={{ padding: 0, borderBottom: "1px solid var(--border-subtle)" }}>
                              <div
                                style={{
                                  borderLeft: "1px solid rgba(251, 146, 60, 0.2)",
                                  marginLeft: 2,
                                  paddingLeft: 16,
                                  paddingTop: 8,
                                  paddingBottom: 12,
                                  animation: "drilldown-in 200ms ease both",
                                }}
                              >
                                <DrilldownSection title={`Trial #${t.number} - Detalhes`} accentColor="#fb923c">
                                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                                    {/* Left: Parameters */}
                                    <div>
                                      <div style={{ fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const, letterSpacing: "0.04em", marginBottom: 8 }}>
                                        Parâmetros
                                      </div>
                                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        {Object.entries(t.params ?? {}).map(([k, v]) => (
                                          <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: mono }}>
                                            <span style={{ color: "var(--text-tertiary)" }}>{PARAM_LABELS[k] ?? k}</span>
                                            <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                                              {formatParam(k, typeof v === "number" ? v : 0)}
                                              {PARAM_UNITS[k] ? ` ${PARAM_UNITS[k]}` : ""}
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    </div>

                                    {/* Right: Objectives & Status */}
                                    <div>
                                      <div style={{ fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const, letterSpacing: "0.04em", marginBottom: 8 }}>
                                        Objetivos
                                      </div>
                                      <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, fontFamily: mono }}>
                                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                                          <span style={{ color: "var(--text-tertiary)" }}>Deslocamento Max</span>
                                          <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{formatSci(t.displacement)}</span>
                                        </div>
                                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                                          <span style={{ color: "var(--text-tertiary)" }}>T. Consolidação</span>
                                          <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{formatSci(t.consolidation_time)}</span>
                                        </div>
                                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                                          <span style={{ color: "var(--text-tertiary)" }}>Estado</span>
                                          <span style={{ color: t.state === "COMPLETE" ? "var(--status-success, #00e68a)" : "var(--status-error, #ff4060)", fontWeight: 500 }}>
                                            {t.state}
                                          </span>
                                        </div>
                                      </div>

                                      {/* Best / Pareto badges */}
                                      <div style={{ marginTop: 10, display: "flex", gap: 6 }}>
                                        {isBest && (
                                          <span style={{
                                            display: "inline-block",
                                            fontSize: 10,
                                            fontWeight: 600,
                                            color: "#fb923c",
                                            backgroundColor: "rgba(251, 146, 60, 0.12)",
                                            border: "1px solid rgba(251, 146, 60, 0.3)",
                                            borderRadius: 4,
                                            padding: "2px 8px",
                                          }}>
                                            MELHOR TRIAL
                                          </span>
                                        )}
                                        {isPareto && (
                                          <span style={{
                                            display: "inline-block",
                                            fontSize: 10,
                                            fontWeight: 600,
                                            color: "var(--accent-primary, #2dd4bf)",
                                            backgroundColor: "rgba(45, 212, 191, 0.12)",
                                            border: "1px solid rgba(45, 212, 191, 0.3)",
                                            borderRadius: 4,
                                            padding: "2px 8px",
                                          }}>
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
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  marginTop: 12,
                }}
              >
                <button
                  onClick={() => setTrialPage(Math.max(0, trialPage - 1))}
                  disabled={trialPage === 0}
                  style={paginationBtnStyle}
                >
                  Anterior
                </button>
                <span
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    fontFamily: mono,
                  }}
                >
                  {trialPage + 1} / {totalPages}
                </span>
                <button
                  onClick={() =>
                    setTrialPage(Math.min(totalPages - 1, trialPage + 1))
                  }
                  disabled={trialPage >= totalPages - 1}
                  style={paginationBtnStyle}
                >
                  Proximo
                </button>
              </div>
            )}
          </Card>
        </>
      )}

      {/* Spin animation */}
      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
    </ErrorBoundary>
  );
}

/* ------------------------------------------------------------------ */
/*  Table styles                                                       */
/* ------------------------------------------------------------------ */

const thStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "8px 6px",
  fontSize: 10,
  fontWeight: 600,
  color: "var(--text-tertiary)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  whiteSpace: "nowrap",
};

const tdStyle: React.CSSProperties = {
  padding: "6px 6px",
  color: "var(--text-secondary)",
  whiteSpace: "nowrap",
};

const paginationBtnStyle: React.CSSProperties = {
  padding: "4px 12px",
  fontSize: 11,
  color: "var(--text-secondary)",
  backgroundColor: "var(--bg-elevated)",
  border: "1px solid var(--border-subtle)",
  borderRadius: 4,
  cursor: "pointer",
};
