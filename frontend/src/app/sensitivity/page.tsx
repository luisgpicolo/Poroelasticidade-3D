"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ScatterChart,
  Scatter,
} from "recharts";
import { BarChart3, Play, Loader2, AlertCircle, Zap, Hash, FlaskConical } from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface ParameterIndex {
  name: string;
  label: string;
  S1: number;
  S1_conf: number;
  ST: number;
  ST_conf: number;
}

interface OutputInfluence {
  output: string;
  parameters: Record<string, number>;
}

interface SobolResults {
  parameters: ParameterIndex[];
  output_influence: OutputInfluence[];
  num_simulations: number;
  sampling_method: string;
  most_influential: { name: string; S1: number };
  scatter_data: Record<string, Record<string, { x: number; y: number }[]>>;
}

interface StatusResponse {
  status: "idle" | "running" | "completed" | "error";
  progress: number;
  message?: string;
}

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const mono = "var(--font-mono, monospace)";

const PARAM_LABELS: Record<string, string> = {
  permeability: "Permeabilidade",
  young_modulus: "M. Young",
  biot_coefficient: "Coef. Biot",
  porosity: "Porosidade",
  poisson_ratio: "Coef. Poisson",
};

const OUTPUT_LABELS: Record<string, string> = {
  max_displacement: "Desl. Max.",
  max_pressure: "Pressao Max.",
  consolidation_time: "T. Consolidacao",
};

const PARAM_COLORS: Record<string, string> = {
  permeability: "var(--accent-primary, #6366f1)",
  young_modulus: "var(--warning, #f0c040)",
  biot_coefficient: "var(--status-success, #00e68a)",
  porosity: "var(--status-error, #ff6b6b)",
  poisson_ratio: "var(--text-tertiary, #888)",
};

const PARAM_DESCRIPTIONS: Record<string, string> = {
  permeability: "Permeabilidade (k) -- controla a taxa de fluxo do fluido atraves do meio poroso. Valores maiores permitem drenagem mais rapida.",
  young_modulus: "Modulo de Young (E) -- rigidez do material solido. Valores maiores resultam em menor deformacao sob carga.",
  biot_coefficient: "Coeficiente de Biot (alpha) -- acoplamento entre pressao de poro e tensao efetiva. Controla quanto a pressao do fluido afeta a deformacao.",
  porosity: "Porosidade (phi) -- fracao de volume de vazios no meio. Afeta armazenamento de fluido e compressibilidade do meio.",
  poisson_ratio: "Coeficiente de Poisson (nu) -- razao entre deformacao lateral e axial. Controla a expansao transversal sob carga.",
};

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function importanceColor(value: number): string {
  if (value >= 0.3) return "var(--accent-primary, #6366f1)";
  if (value >= 0.15) return "var(--warning, #f0c040)";
  return "var(--text-tertiary, #888)";
}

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

function MetricCard({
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
          fontSize: 20,
          fontWeight: 600,
          fontFamily: mono,
          color: "var(--text-primary)",
          lineHeight: 1.2,
        }}
      >
        {value}
      </span>
    </div>
  );
}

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
          backgroundColor: "var(--accent-primary, #6366f1)",
          borderRadius: 3,
          transition: "width 0.3s ease",
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Custom bar shape with error bars                                   */
/* ------------------------------------------------------------------ */

function BarWithErrorBar(props: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: ParameterIndex;
  dataKey?: string;
}) {
  const { x = 0, y = 0, width = 0, height = 0, payload, dataKey } = props;
  if (!payload) return null;

  const conf = dataKey === "ST" ? payload.ST_conf : payload.S1_conf;
  const value = dataKey === "ST" ? payload.ST : payload.S1;
  const fill =
    dataKey === "ST"
      ? "var(--accent-primary, #6366f1)"
      : importanceColor(value);
  const opacity = dataKey === "ST" ? 0.35 : 1;

  // Guard against NaN values (no data loaded yet)
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  const safeW = Number.isFinite(width) && width > 0 ? width : 0;
  const safeH = Number.isFinite(height) && height > 0 ? height : 0;
  const safeValue = Number.isFinite(value) && value > 0 ? value : 1;

  // Error bar position: end of bar
  const barEnd = safeX + safeW;
  const chartScale = safeW / safeValue;
  const confPx = Number.isFinite(conf) ? conf * chartScale : 0;

  if (safeW === 0) return null;

  return (
    <g>
      <rect
        x={safeX}
        y={safeY}
        width={safeW}
        height={safeH}
        fill={fill}
        opacity={opacity}
        rx={3}
        ry={3}
      />
      {/* Error bar */}
      {confPx > 0 && safeH > 0 && (
        <>
          <line
            x1={barEnd - confPx}
            x2={barEnd + confPx}
            y1={safeY + safeH / 2}
            y2={safeY + safeH / 2}
            stroke="var(--text-secondary, #ccc)"
            strokeWidth={1.5}
          />
          <line
            x1={barEnd - confPx}
            x2={barEnd - confPx}
            y1={safeY + safeH / 2 - 4}
            y2={safeY + safeH / 2 + 4}
            stroke="var(--text-secondary, #ccc)"
            strokeWidth={1.5}
          />
          <line
            x1={barEnd + confPx}
            x2={barEnd + confPx}
            y1={safeY + safeH / 2 - 4}
            y2={safeY + safeH / 2 + 4}
            stroke="var(--text-secondary, #ccc)"
            strokeWidth={1.5}
          />
        </>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/*  Scatter tooltip                                                    */
/* ------------------------------------------------------------------ */

function ScatterTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    payload?: { x: number; y: number };
  }>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0]?.payload;
  if (!d) return null;
  return (
    <div
      style={{
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        borderRadius: 4,
        padding: "4px 8px",
        fontSize: 10,
        fontFamily: mono,
      }}
    >
      x: {d.x?.toFixed(4) ?? "--"}, y: {d.y?.toFixed(4) ?? "--"}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function SensitivityPage() {
  const [status, setStatus] = useState<"idle" | "running" | "completed" | "error">("idle");
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState("");
  const [results, setResults] = useState<SobolResults | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [expandedParam, setExpandedParam] = useState<string | null>(null);
  const [expandedHelp, setExpandedHelp] = useState(false);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  // Try to load existing results on mount
  useEffect(() => {
    fetchJson<SobolResults>("/api/v1/sensitivity")
      .then((data) => {
        if (data && data.parameters?.length) {
          setResults(data);
          setStatus("completed");
        }
      })
      .catch(() => {
        // No existing results, that's fine
      });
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
        const s = await fetchJson<StatusResponse>("/api/v1/sensitivity/status");
        setProgress(s?.progress ?? 0);
        setStatusMsg(s?.message ?? "");

        if (s?.status === "completed") {
          stopPolling();
          // Fetch final results
          const data = await fetchJson<SobolResults>("/api/v1/sensitivity");
          if (data) {
            setResults(data);
          }
          setStatus("completed");
        } else if (s.status === "error") {
          stopPolling();
          setStatus("error");
          setError(s.message ?? "Analysis failed");
        }
      } catch {
        stopPolling();
        setStatus("error");
        setError("Failed to check analysis status");
      }
    }, 2000);
  }, [stopPolling]);

  const handleRunAnalysis = async () => {
    setStatus("running");
    setProgress(0);
    setError(null);
    setStatusMsg("Iniciando analise...");

    try {
      await fetchJson("/api/v1/sensitivity", { method: "POST" });
      startPolling();
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Failed to start analysis");
    }
  };

  /* derived data */
  const s1Data = results
    ? [...(results.parameters ?? [])].sort((a, b) => (b.S1 ?? 0) - (a.S1 ?? 0))
    : [];

  const outputInfluenceData = (results?.output_influence ?? [])
    .filter((oi): oi is OutputInfluence => oi != null)
    .map((oi) => ({
      output: OUTPUT_LABELS[oi.output] ?? oi.output ?? "unknown",
      ...Object.fromEntries(
        Object.entries(oi.parameters ?? {}).map(([k, v]) => [
          PARAM_LABELS[k] ?? k,
          v,
        ])
      ),
    }));

  const scatterDataObj = results?.scatter_data ?? {};
  const scatterParams = Object.keys(scatterDataObj);
  const scatterOutputs = scatterParams.length > 0
    ? Object.keys(scatterDataObj[scatterParams[0]] ?? {})
    : [];

  return (
    <ErrorBoundary name="Sensitivity Analysis">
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
          <BarChart3
            size={22}
            style={{ color: "var(--accent-primary, #6366f1)" }}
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
            Analise de Sensibilidade (SALib)
          </h1>
        </div>
        <p
          style={{
            fontSize: 13,
            color: "var(--text-tertiary)",
            margin: "6px 0 0",
            maxWidth: 640,
          }}
        >
          Indices de Sobol quantificam a contribuicao de cada parametro de
          entrada na variancia das saidas do modelo. S1 mede o efeito direto e
          ST inclui interacoes com outros parametros.
        </p>
      </div>

      {/* Educational explainer */}
      <div style={{ marginBottom: 20 }}>
        <Drilldown
          expanded={expandedHelp}
          onToggle={() => setExpandedHelp(!expandedHelp)}
          accentColor="var(--accent-primary, #6366f1)"
          detail={
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <DrilldownSection title="O Conceito" accentColor="var(--accent-primary, #6366f1)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Imagine que voce tem 5 botoes que controlam o resultado da simulacao (permeabilidade, rigidez, etc). A analise de sensibilidade responde: &ldquo;qual botao tem mais efeito?&rdquo; Se mexer na permeabilidade muda muito o resultado mas mexer no Poisson quase nao muda, entao a permeabilidade e o parametro mais &ldquo;sensivel&rdquo;.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Indices Sobol" accentColor="var(--accent-primary, #6366f1)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  S1 (first-order) mede o efeito direto de cada parametro isoladamente. ST (total-order) inclui tambem as interacoes com outros parametros. Se ST &gt;&gt; S1, significa que este parametro interage fortemente com outros — seus efeitos dependem do contexto.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Como Interpretar" accentColor="var(--accent-primary, #6366f1)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Barras maiores = parametro mais importante. Se S1(k) = 0.45 para pressao, significa que 45% da variacao na pressao e explicada pela permeabilidade sozinha. Parametros com ST &lt; 0.05 podem ser considerados nao-influentes — voce pode fixa-los sem perder precisao.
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
              O que e analise de sensibilidade e como interpretar os graficos
            </span>
            <span style={{ fontSize: 10, color: "var(--text-tertiary)", transform: expandedHelp ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s", marginLeft: "auto" }}>
              &#9660;
            </span>
          </div>
        </Drilldown>
      </div>

      {/* Run Analysis section */}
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
              Executar Analise
            </div>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {status === "running"
                ? statusMsg || `Progresso: ${progress.toFixed(0)}%`
                : status === "completed"
                  ? "Analise concluida. Clique para re-executar."
                  : status === "error"
                    ? error ?? "Erro na analise."
                    : "Clique para iniciar a analise de sensibilidade via SALib Sobol."}
            </div>
          </div>

          <button
            onClick={handleRunAnalysis}
            disabled={status === "running"}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 20px",
              fontSize: 13,
              fontWeight: 500,
              color: "#fff",
              backgroundColor: "var(--accent-primary, #6366f1)",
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
            {status === "running" ? "Executando..." : "Executar Analise"}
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

      {/* Loading state */}
      {status === "idle" && !results && (
        <div
          style={{
            textAlign: "center",
            padding: "64px 0",
            color: "var(--text-tertiary)",
            fontSize: 14,
          }}
        >
          Nenhum resultado disponivel. Execute a analise para visualizar os
          indices de Sobol.
        </div>
      )}

      {/* Results */}
      {results && (
        <>
          {/* Two-column layout */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 20,
              marginBottom: 20,
            }}
          >
            {/* ============ LEFT COLUMN ============ */}
            <div
              style={{ display: "flex", flexDirection: "column", gap: 20 }}
            >
              {/* Sobol S1 + ST chart */}
              <Card>
                <CardTitle icon={BarChart3}>
                  Indices de Sobol (S1 e ST)
                </CardTitle>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    margin: "-8px 0 12px",
                  }}
                >
                  Barras solidas: S1 (primeira ordem). Barras translucidas: ST
                  (ordem total). Tracos indicam intervalo de confianca.
                </p>
                <div style={{ height: 280 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={s1Data}
                      layout="vertical"
                      barCategoryGap="20%"
                      barGap={-8}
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
                        dataKey="label"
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
                        dataKey="ST"
                        name="ST (Total)"
                        shape={<BarWithErrorBar dataKey="ST" />}
                      />
                      <Bar
                        dataKey="S1"
                        name="S1 (1a Ordem)"
                        shape={<BarWithErrorBar dataKey="S1" />}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* Parameter Drilldown List */}
              <Card>
                <CardTitle icon={BarChart3}>Detalhes por Parametro</CardTitle>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    margin: "-8px 0 12px",
                  }}
                >
                  Clique em um parametro para ver indices, descricao e influencia por saida.
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {s1Data.map((param) => {
                    const paramKey = param.name;
                    return (
                      <Drilldown
                        key={paramKey}
                        expanded={expandedParam === paramKey}
                        onToggle={() =>
                          setExpandedParam(expandedParam === paramKey ? null : paramKey)
                        }
                        accentColor="#f472b6"
                        detail={
                          <DrilldownSection title="Indices e Influencia" accentColor="#f472b6">
                            {/* S1/ST table */}
                            <table
                              style={{
                                width: "100%",
                                borderCollapse: "collapse",
                                fontSize: 11,
                                fontFamily: mono,
                                marginBottom: 12,
                              }}
                            >
                              <thead>
                                <tr style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                                  <th style={{ textAlign: "left", padding: "6px 8px", fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const }}>Indice</th>
                                  <th style={{ textAlign: "right", padding: "6px 8px", fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const }}>Valor</th>
                                  <th style={{ textAlign: "right", padding: "6px 8px", fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const }}>IC (95%)</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                                  <td style={{ padding: "6px 8px", color: "var(--text-secondary)" }}>S1 (1a Ordem)</td>
                                  <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text-primary)", fontWeight: 600 }}>{param.S1?.toFixed(4) ?? "--"}</td>
                                  <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text-tertiary)" }}>{param.S1_conf ? `+/- ${param.S1_conf.toFixed(4)}` : "--"}</td>
                                </tr>
                                <tr>
                                  <td style={{ padding: "6px 8px", color: "var(--text-secondary)" }}>ST (Total)</td>
                                  <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text-primary)", fontWeight: 600 }}>{param.ST?.toFixed(4) ?? "--"}</td>
                                  <td style={{ padding: "6px 8px", textAlign: "right", color: "var(--text-tertiary)" }}>{param.ST_conf ? `+/- ${param.ST_conf.toFixed(4)}` : "--"}</td>
                                </tr>
                              </tbody>
                            </table>

                            {/* Description */}
                            <p style={{ fontSize: 11, color: "var(--text-secondary)", margin: "0 0 12px", lineHeight: 1.5 }}>
                              {PARAM_DESCRIPTIONS[paramKey] ?? "Sem descricao disponivel."}
                            </p>

                            {/* Influence per output */}
                            <div style={{ fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const, letterSpacing: "0.04em", marginBottom: 8 }}>
                              Influencia por Saida
                            </div>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              {(results?.output_influence ?? []).map((oi) => {
                                const val = oi.parameters?.[paramKey] ?? 0;
                                const pct = (val * 100).toFixed(1);
                                return (
                                  <div key={oi.output} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span style={{ fontSize: 11, fontFamily: mono, color: "var(--text-tertiary)", width: 110, flexShrink: 0 }}>
                                      {OUTPUT_LABELS[oi.output] ?? oi.output}
                                    </span>
                                    <div style={{ flex: 1, height: 8, backgroundColor: "var(--bg-base)", borderRadius: 4, overflow: "hidden" }}>
                                      <div
                                        style={{
                                          width: `${Math.min(100, val * 100)}%`,
                                          height: "100%",
                                          backgroundColor: "#f472b6",
                                          borderRadius: 4,
                                          transition: "width 0.3s ease",
                                        }}
                                      />
                                    </div>
                                    <span style={{ fontSize: 11, fontFamily: mono, color: "var(--text-secondary)", width: 48, textAlign: "right", flexShrink: 0 }}>
                                      {pct}%
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </DrilldownSection>
                        }
                      >
                        {/* Clickable summary row */}
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            padding: "8px 10px",
                            borderRadius: 6,
                            backgroundColor: expandedParam === paramKey ? "rgba(244, 114, 182, 0.06)" : "transparent",
                            transition: "background-color 0.15s",
                          }}
                        >
                          <div
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: "50%",
                              backgroundColor: PARAM_COLORS[paramKey] ?? "var(--text-tertiary)",
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ fontSize: 12, fontFamily: mono, color: "var(--text-primary)", fontWeight: 500, flex: 1 }}>
                            {param.label ?? PARAM_LABELS[paramKey] ?? paramKey}
                          </span>
                          <span style={{ fontSize: 11, fontFamily: mono, color: "var(--text-tertiary)" }}>
                            S1={param.S1?.toFixed(3) ?? "--"}
                          </span>
                          <span style={{ fontSize: 11, fontFamily: mono, color: "var(--text-tertiary)" }}>
                            ST={param.ST?.toFixed(3) ?? "--"}
                          </span>
                          <span style={{ fontSize: 10, color: "var(--text-tertiary)", transform: expandedParam === paramKey ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }}>
                            &#9660;
                          </span>
                        </div>
                      </Drilldown>
                    );
                  })}
                </div>
              </Card>
            </div>

            {/* ============ RIGHT COLUMN ============ */}
            <div
              style={{ display: "flex", flexDirection: "column", gap: 20 }}
            >
              {/* Output influence grouped bar chart */}
              <Card>
                <CardTitle icon={BarChart3}>
                  Influencia por Saida
                </CardTitle>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    margin: "-8px 0 12px",
                  }}
                >
                  Contribuicao de cada parametro para cada metrica de saida.
                </p>
                {outputInfluenceData.length > 0 ? (
                  <div style={{ height: 280 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={outputInfluenceData}
                        barCategoryGap="20%"
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--border-subtle)"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="output"
                          tick={{
                            fill: "var(--text-tertiary)",
                            fontSize: 10,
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
                        {Object.entries(PARAM_LABELS).map(([key, label]) => (
                          <Bar
                            key={key}
                            dataKey={label}
                            name={label}
                            fill={PARAM_COLORS[key]}
                            radius={[3, 3, 0, 0]}
                          />
                        ))}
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
                    Dados de influencia por saida nao disponiveis.
                  </p>
                )}
              </Card>

              {/* Metric cards */}
              <Card>
                <CardTitle icon={Zap}>Resumo</CardTitle>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <MetricCard
                    icon={Zap}
                    label="Parametro mais influente"
                    value={
                      results.most_influential
                        ? `${PARAM_LABELS[results.most_influential?.name] ?? results.most_influential?.name ?? "--"} (S1=${results.most_influential?.S1?.toFixed(2) ?? "--"})`
                        : "--"
                    }
                  />
                  <MetricCard
                    icon={Hash}
                    label="Numero de simulacoes"
                    value={String(results.num_simulations ?? "--")}
                  />
                  <MetricCard
                    icon={FlaskConical}
                    label="Metodo de amostragem"
                    value={results.sampling_method ?? "Saltelli (Sobol)"}
                  />
                </div>
              </Card>
            </div>
          </div>

          {/* Bottom section: scatter plots */}
          {scatterParams.length > 0 && scatterOutputs.length > 0 && (
            <Card>
              <CardTitle icon={BarChart3}>
                Correlacoes Parametro vs. Saida
              </CardTitle>
              <p
                style={{
                  fontSize: 11,
                  color: "var(--text-tertiary)",
                  margin: "-8px 0 16px",
                }}
              >
                Dispersao dos valores de cada parametro contra cada metrica de
                saida.
              </p>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: `repeat(${scatterOutputs.length}, 1fr)`,
                  gap: 12,
                }}
              >
                {scatterParams.map((param) =>
                  scatterOutputs.map((output) => {
                    const points =
                      scatterDataObj[param]?.[output] ?? [];
                    return (
                      <div
                        key={`${param}-${output}`}
                        style={{
                          backgroundColor: "var(--bg-elevated)",
                          border: "1px solid var(--border-subtle)",
                          borderRadius: 6,
                          padding: "10px 8px 4px",
                        }}
                      >
                        <div
                          style={{
                            fontSize: 10,
                            fontFamily: mono,
                            color: "var(--text-tertiary)",
                            marginBottom: 6,
                            textAlign: "center",
                          }}
                        >
                          {PARAM_LABELS[param] ?? param} vs{" "}
                          {OUTPUT_LABELS[output] ?? output}
                        </div>
                        <div style={{ height: 140 }}>
                          <ResponsiveContainer width="100%" height="100%">
                            <ScatterChart
                              margin={{
                                top: 4,
                                right: 4,
                                bottom: 4,
                                left: 4,
                              }}
                            >
                              <CartesianGrid
                                strokeDasharray="3 3"
                                stroke="var(--border-subtle)"
                              />
                              <XAxis
                                type="number"
                                dataKey="x"
                                tick={{
                                  fill: "var(--text-tertiary)",
                                  fontSize: 9,
                                  fontFamily: mono,
                                }}
                                axisLine={{ stroke: "var(--border-subtle)" }}
                                tickLine={false}
                              />
                              <YAxis
                                type="number"
                                dataKey="y"
                                tick={{
                                  fill: "var(--text-tertiary)",
                                  fontSize: 9,
                                  fontFamily: mono,
                                }}
                                axisLine={{ stroke: "var(--border-subtle)" }}
                                tickLine={false}
                              />
                              <Tooltip content={<ScatterTooltip />} />
                              <Scatter
                                data={points}
                                fill={PARAM_COLORS[param] ?? "var(--accent-primary, #6366f1)"}
                                fillOpacity={0.7}
                                r={3}
                              />
                            </ScatterChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>
          )}
        </>
      )}

      {/* Spin animation for loader */}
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
