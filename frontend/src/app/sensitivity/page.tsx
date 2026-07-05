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
import { InstrumentTooltip } from "@/components/charts/instrument-tooltip";
import { gridProps, axisProps, barCursor } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";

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
  max_pressure: "Pressão Max.",
  consolidation_time: "T. Consolidação",
};

const PARAM_COLORS: Record<string, string> = {
  permeability: "var(--accent-primary, #2dd4bf)",
  young_modulus: "var(--status-warning, #fbbf24)",
  biot_coefficient: "var(--status-success, #34d399)",
  porosity: "var(--status-error, #f87171)",
  poisson_ratio: "var(--text-tertiary, #707088)",
};

const PARAM_DESCRIPTIONS: Record<string, string> = {
  permeability: "Permeabilidade (k) -- controla a taxa de fluxo do fluido através do meio poroso. Valores maiores permitem drenagem mais rápida.",
  young_modulus: "Módulo de Young (E) -- rigidez do material sólido. Valores maiores resultam em menor deformação sob carga.",
  biot_coefficient: "Coeficiente de Biot (alpha) -- acoplamento entre pressão de poro e tensão efetiva. Controla quanto a pressão do fluido afeta a deformação.",
  porosity: "Porosidade (phi) -- fração de volume de vazios no meio. Afeta armazenamento de fluido e compressibilidade do meio.",
  poisson_ratio: "Coeficiente de Poisson (nu) -- razão entre deformação lateral e axial. Controla a expansao transversal sob carga.",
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

function ProgressBar({ progress }: { progress: number }) {
  const pct = Math.min(100, Math.max(0, progress));
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <div
        style={{
          flex: 1,
          height: 2,
          backgroundColor: "var(--border-default)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${pct}%`,
            height: "100%",
            backgroundColor: "var(--status-running, #22d3ee)",
            transition: "width 0.3s ease",
          }}
        />
      </div>
      <span
        style={{
          fontFamily: mono,
          fontSize: 11,
          fontVariantNumeric: "tabular-nums",
          color: "var(--text-secondary)",
          minWidth: 44,
          textAlign: "right",
        }}
      >
        {pct.toFixed(1)}%
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Tornado chart custom (SVG) para os índices de Sobol                */
/* ------------------------------------------------------------------ */

function SobolTornado({ data }: { data: ParameterIndex[] }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);

  const labelW = 116;
  const valueW = 52;
  const rowH = 28;
  const rulerH = 22;
  const rightPad = 12;
  const width = 480;
  const trackX = labelW;
  const trackW = width - labelW - valueW - rightPad;
  const height = rulerH + data.length * rowH + 4;
  const ticks = [0, 0.25, 0.5, 0.75, 1];

  const scale = (v: number) =>
    trackX + Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)) * trackW;

  return (
    <div style={{ position: "relative", width: "100%" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        preserveAspectRatio="xMidYMid meet"
        style={{ display: "block", fontFamily: mono }}
      >
        {/* Régua 0–1 */}
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={scale(t)}
              x2={scale(t)}
              y1={rulerH - 4}
              y2={height - 4}
              stroke="rgba(255, 255, 255, 0.05)"
              strokeWidth={1}
            />
            <text
              x={scale(t)}
              y={10}
              textAnchor="middle"
              fill="var(--text-tertiary)"
              fontSize={9}
            >
              {t.toFixed(2)}
            </text>
          </g>
        ))}

        {data.map((p, i) => {
          const rowY = rulerH + i * rowH;
          const cy = rowY + rowH / 2;
          const barH = 12;
          const barY = cy - barH / 2;
          const s1End = scale(p.S1);
          const stEnd = scale(p.ST);
          const isHover = hovered === p.name;
          const confPx = Number.isFinite(p.S1_conf) ? p.S1_conf * trackW : 0;
          return (
            <g
              key={p.name}
              onMouseMove={(e) => {
                const rect = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (rect) setTip({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                setHovered(p.name);
              }}
              onMouseLeave={() => {
                setHovered(null);
                setTip(null);
              }}
              style={{ cursor: "default" }}
            >
              {/* Faixa de hover invisível */}
              <rect x={0} y={rowY} width={width} height={rowH} fill="transparent" />
              {/* Rótulo do parâmetro */}
              <text
                x={labelW - 10}
                y={cy + 4}
                textAnchor="end"
                fill={isHover ? "var(--text-primary)" : "var(--text-secondary)"}
                fontSize={12}
              >
                {p.label ?? PARAM_LABELS[p.name] ?? p.name}
              </text>
              {/* Trilha ST */}
              <rect
                x={trackX}
                y={barY}
                width={Math.max(0, stEnd - trackX)}
                height={barH}
                fill="rgba(45, 212, 191, 0.12)"
                rx={2}
              />
              {/* Barra S1 */}
              <rect
                x={trackX}
                y={barY}
                width={Math.max(0, s1End - trackX)}
                height={barH}
                fill={isHover ? "var(--accent-hover)" : "var(--accent-primary)"}
                rx={2}
              />
              {/* Whiskers IC */}
              {confPx > 0 && (
                <>
                  <line
                    x1={Math.max(trackX, s1End - confPx)}
                    x2={Math.min(trackX + trackW, s1End + confPx)}
                    y1={cy}
                    y2={cy}
                    stroke="var(--text-secondary)"
                    strokeWidth={1}
                  />
                  <line
                    x1={Math.max(trackX, s1End - confPx)}
                    x2={Math.max(trackX, s1End - confPx)}
                    y1={cy - 4}
                    y2={cy + 4}
                    stroke="var(--text-secondary)"
                    strokeWidth={1}
                  />
                  <line
                    x1={Math.min(trackX + trackW, s1End + confPx)}
                    x2={Math.min(trackX + trackW, s1End + confPx)}
                    y1={cy - 4}
                    y2={cy + 4}
                    stroke="var(--text-secondary)"
                    strokeWidth={1}
                  />
                </>
              )}
              {/* Valor S1 */}
              <text
                x={width - rightPad}
                y={cy + 4}
                textAnchor="end"
                fill="var(--text-primary)"
                fontSize={11}
              >
                {Number.isFinite(p.S1) ? p.S1.toFixed(3) : "—"}
              </text>
            </g>
          );
        })}
      </svg>
      {hovered && tip && (() => {
        const p = data.find((d) => d.name === hovered);
        if (!p) return null;
        return (
          <div
            style={{
              position: "absolute",
              left: Math.min(tip.x + 12, 340),
              top: tip.y + 12,
              pointerEvents: "none",
              backgroundColor: "var(--bg-elevated)",
              border: "1px solid var(--border-default)",
              borderRadius: "var(--radius-sm)",
              padding: "8px 10px",
              fontFamily: mono,
              fontSize: 11,
              minWidth: 132,
              boxShadow: "var(--shadow-md, 0 4px 16px rgba(0,0,0,0.7))",
              zIndex: 10,
            }}
          >
            <div style={{ color: "var(--text-tertiary)", textTransform: "uppercase", letterSpacing: "0.06em", fontSize: 10, marginBottom: 6 }}>
              {p.label ?? PARAM_LABELS[p.name] ?? p.name}
            </div>
            {[
              { k: "S1", v: p.S1, c: "var(--accent-primary)" },
              { k: "ST", v: p.ST, c: "var(--text-secondary)" },
              { k: "IC", v: p.S1_conf, c: "var(--text-tertiary)", prefix: "±" },
            ].map((row) => (
              <div key={row.k} style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                <span style={{ color: "var(--text-secondary)" }}>{row.k}</span>
                <span style={{ color: row.c, fontVariantNumeric: "tabular-nums" }}>
                  {row.prefix ?? ""}{Number.isFinite(row.v) ? row.v.toFixed(4) : "—"}
                </span>
              </div>
            ))}
          </div>
        );
      })()}
    </div>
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
    setStatusMsg("Iniciando análise...");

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
            Análise de Sensibilidade (SALib)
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
          Índices de Sobol quantificam a contribuicao de cada parâmetro de
          entrada na variancia das saidas do modelo. S1 mede o efeito direto e
          ST inclui interacoes com outros parâmetros.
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
                  Imagine que você tem 5 botoes que controlam o resultado da simulação (permeabilidade, rigidez, etc). A análise de sensibilidade responde: &ldquo;qual botao tem mais efeito?&rdquo; Se mexer na permeabilidade muda muito o resultado mas mexer no Poisson quase não muda, então a permeabilidade e o parâmetro mais &ldquo;sensivel&rdquo;.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Índices Sobol" accentColor="var(--accent-primary, #2dd4bf)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  S1 (first-order) mede o efeito direto de cada parâmetro isoladamente. ST (total-order) inclui também as interacoes com outros parâmetros. Se ST &gt;&gt; S1, significa que este parâmetro interage fortemente com outros — seus efeitos dependem do contexto.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Como Interpretar" accentColor="var(--accent-primary, #2dd4bf)">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Barras maiores = parâmetro mais importante. Se S1(k) = 0.45 para pressão, significa que 45% da variação na pressão e explicada pela permeabilidade sozinha. Parâmetros com ST &lt; 0.05 podem ser considerados não-influentes — você pode fixa-los sem perder precisão.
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
              O que é análise de sensibilidade e como interpretar os gráficos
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
              Executar Análise
            </div>
            <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
              {status === "running"
                ? statusMsg || `Progresso: ${progress.toFixed(0)}%`
                : status === "completed"
                  ? "Análise concluida. Clique para re-executar."
                  : status === "error"
                    ? error ?? "Erro na análise."
                    : "Clique para iniciar a análise de sensibilidade via SALib Sobol."}
            </div>
          </div>

          <Button
            variant="primary"
            onClick={handleRunAnalysis}
            disabled={status === "running"}
          >
            {status === "running" ? (
              <Loader2
                size={14}
                style={{ animation: "spin 1s linear infinite" }}
              />
            ) : (
              <Play size={14} />
            )}
            {status === "running" ? "Executando..." : "Executar Análise"}
          </Button>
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
              color: "var(--status-error, #f87171)",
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
          Nenhum resultado disponível. Execute a análise para visualizar os
          índices de Sobol.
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
                  Índices de Sobol (S1 e ST)
                </CardTitle>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    margin: "-8px 0 12px",
                  }}
                >
                  Barra teal solida: S1 (primeira ordem). Trilha translucida: ST
                  (ordem total). Whiskers indicam intervalo de confiança.
                </p>
                <div className="chart-reveal">
                  <SobolTornado data={s1Data} />
                </div>
              </Card>

              {/* Parameter Drilldown List */}
              <Card>
                <CardTitle icon={BarChart3}>Detalhes por Parâmetro</CardTitle>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    margin: "-8px 0 12px",
                  }}
                >
                  Clique em um parâmetro para ver índices, descrição e influência por saída.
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
                        accentColor="var(--accent-warm)"
                        detail={
                          <DrilldownSection title="Índices e Influência" accentColor="var(--accent-warm)">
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
                                  <th style={{ textAlign: "left", padding: "6px 8px", fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const }}>Índice</th>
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
                              {PARAM_DESCRIPTIONS[paramKey] ?? "Sem descrição disponível."}
                            </p>

                            {/* Influence per output */}
                            <div style={{ fontSize: 10, fontWeight: 600, color: "var(--text-tertiary)", textTransform: "uppercase" as const, letterSpacing: "0.04em", marginBottom: 8 }}>
                              Influência por Saída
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
                                          backgroundColor: "var(--accent-warm)",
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
                            backgroundColor: expandedParam === paramKey ? "rgba(251, 191, 36, 0.06)" : "transparent",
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
                  Influência por Saída
                </CardTitle>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--text-tertiary)",
                    margin: "-8px 0 12px",
                  }}
                >
                  Contribuicao de cada parâmetro para cada metrica de saída.
                </p>
                {outputInfluenceData.length > 0 ? (
                  <div className="chart-reveal" style={{ height: 280 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={outputInfluenceData}
                        barCategoryGap="20%"
                      >
                        <CartesianGrid {...gridProps} />
                        <XAxis dataKey="output" {...axisProps} />
                        <YAxis domain={[0, 1]} {...axisProps} />
                        <Tooltip
                          content={<InstrumentTooltip />}
                          cursor={barCursor}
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
                    Dados de influência por saída não disponiveis.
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
                    label="Parâmetro mais influente"
                    value={
                      results.most_influential
                        ? `${PARAM_LABELS[results.most_influential?.name] ?? results.most_influential?.name ?? "--"} (S1=${results.most_influential?.S1?.toFixed(2) ?? "--"})`
                        : "--"
                    }
                  />
                  <MetricCard
                    icon={Hash}
                    label="Número de simulações"
                    value={String(results.num_simulations ?? "--")}
                  />
                  <MetricCard
                    icon={FlaskConical}
                    label="Método de amostragem"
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
                Correlacoes Parâmetro vs. Saida
              </CardTitle>
              <p
                style={{
                  fontSize: 11,
                  color: "var(--text-tertiary)",
                  margin: "-8px 0 16px",
                }}
              >
                Dispersao dos valores de cada parâmetro contra cada metrica de
                saída.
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
                              <XAxis type="number" dataKey="x" {...axisProps} tick={{ ...axisProps.tick, fontSize: 9 }} />
                              <YAxis type="number" dataKey="y" {...axisProps} tick={{ ...axisProps.tick, fontSize: 9 }} />
                              <Tooltip content={<ScatterTooltip />} />
                              <Scatter
                                data={points}
                                fill={PARAM_COLORS[param] ?? "var(--accent-primary, #2dd4bf)"}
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

    </div>
    </ErrorBoundary>
  );
}
