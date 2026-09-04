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
import { gridProps, axisProps, barCursor, seriesColor } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { MicroLabel } from "@/components/ui/hud";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { cn } from "@/lib/utils";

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

/** Cor por parâmetro — sempre da paleta de série canônica (nunca hex ad hoc). */
const PARAM_KEYS = Object.keys(PARAM_LABELS);
const PARAM_COLOR_BY_KEY: Record<string, string> = Object.fromEntries(
  PARAM_KEYS.map((key, i) => [key, seriesColor(i)])
);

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

function CardHint({ children }: { children: React.ReactNode }) {
  return <p className="mb-3 text-[11px] text-tertiary">{children}</p>;
}

function MetricCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-subtle bg-elevated p-3.5">
      <div className="flex items-center gap-1.5">
        <Icon size={12} className="text-tertiary" />
        <MicroLabel>{label}</MicroLabel>
      </div>
      <span className="font-mono text-[20px] leading-tight font-semibold text-primary tabular-nums">
        {value}
      </span>
    </div>
  );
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
    <div className="relative w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        preserveAspectRatio="xMidYMid meet"
        className="block font-mono"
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
              className="cursor-default"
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
            className="pointer-events-none absolute z-10 min-w-[132px] rounded-sm border border-default bg-elevated p-2 font-mono text-[11px] shadow-md"
            style={{ left: Math.min(tip.x + 12, 340), top: tip.y + 12 }}
          >
            <div className="mb-1.5 text-[10px] tracking-[0.06em] text-tertiary uppercase">
              {p.label ?? PARAM_LABELS[p.name] ?? p.name}
            </div>
            {[
              { k: "S1", v: p.S1, c: "text-accent" },
              { k: "ST", v: p.ST, c: "text-secondary" },
              { k: "IC", v: p.S1_conf, c: "text-tertiary", prefix: "±" },
            ].map((row) => (
              <div key={row.k} className="flex justify-between gap-4">
                <span className="text-secondary">{row.k}</span>
                <span className={cn(row.c, "tabular-nums")}>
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
    <div className="rounded-sm border border-subtle bg-elevated px-2 py-1 font-mono text-[10px]">
      x: {d.x?.toFixed(4) ?? "—"}, y: {d.y?.toFixed(4) ?? "—"}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function SensitivityPage() {
  useStageIntent({ specimen: "current", hud: "minimal", surface: "glass-dock" });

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
      <div className="flex flex-col gap-5 p-5">
        {/* Header */}
        <div>
          <div className="flex items-center gap-2.5">
            <BarChart3 size={16} className="text-accent" />
            <h1 className="text-[14px] font-semibold text-primary">
              Análise de Sensibilidade (SALib)
            </h1>
          </div>
          <p className="mt-1.5 max-w-[640px] text-[12px] text-tertiary">
            Índices de Sobol quantificam a contribuicao de cada parâmetro de
            entrada na variancia das saidas do modelo. S1 mede o efeito direto e
            ST inclui interacoes com outros parâmetros.
          </p>
        </div>

        {/* Educational explainer */}
        <Drilldown
          expanded={expandedHelp}
          onToggle={() => setExpandedHelp(!expandedHelp)}
          accentColor="var(--accent-primary, #2dd4bf)"
          detail={
            <div className="flex flex-col gap-3">
              <DrilldownSection title="O Conceito" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  Imagine que você tem 5 botoes que controlam o resultado da simulação (permeabilidade, rigidez, etc). A análise de sensibilidade responde: &ldquo;qual botao tem mais efeito?&rdquo; Se mexer na permeabilidade muda muito o resultado mas mexer no Poisson quase não muda, então a permeabilidade e o parâmetro mais &ldquo;sensivel&rdquo;.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Índices Sobol" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  S1 (first-order) mede o efeito direto de cada parâmetro isoladamente. ST (total-order) inclui também as interacoes com outros parâmetros. Se ST &gt;&gt; S1, significa que este parâmetro interage fortemente com outros — seus efeitos dependem do contexto.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Como Interpretar" accentColor="var(--accent-primary, #2dd4bf)">
                <p className="text-[13px] leading-[1.6] text-secondary">
                  Barras maiores = parâmetro mais importante. Se S1(k) = 0.45 para pressão, significa que 45% da variação na pressão e explicada pela permeabilidade sozinha. Parâmetros com ST &lt; 0.05 podem ser considerados não-influentes — você pode fixa-los sem perder precisão.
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
              O que é análise de sensibilidade e como interpretar os gráficos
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

        {/* Run Analysis section */}
        <Card>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="mb-1 text-[14px] font-semibold text-primary">
                Executar Análise
              </div>
              <div className="text-[12px] text-tertiary">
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
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}
              {status === "running" ? "Executando..." : "Executar Análise"}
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

        {/* Loading state */}
        {status === "idle" && !results && (
          <div className="py-16 text-center text-[14px] text-tertiary">
            Nenhum resultado disponível. Execute a análise para visualizar os
            índices de Sobol.
          </div>
        )}

        {/* Results */}
        {results && (
          <>
            {/* Two-column layout */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              {/* ============ LEFT COLUMN ============ */}
              <div className="flex flex-col gap-5">
                {/* Sobol S1 + ST chart */}
                <Card>
                  <CardTitle icon={BarChart3}>
                    Índices de Sobol (S1 e ST)
                  </CardTitle>
                  <CardHint>
                    Barra teal solida: S1 (primeira ordem). Trilha translucida: ST
                    (ordem total). Whiskers indicam intervalo de confiança.
                  </CardHint>
                  <div className="chart-reveal">
                    <SobolTornado data={s1Data} />
                  </div>
                </Card>

                {/* Parameter Drilldown List */}
                <Card>
                  <CardTitle icon={BarChart3}>Detalhes por Parâmetro</CardTitle>
                  <CardHint>
                    Clique em um parâmetro para ver índices, descrição e influência por saída.
                  </CardHint>
                  <div className="flex flex-col gap-0.5">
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
                              <table className="mb-3 w-full border-collapse font-mono text-[11px]">
                                <thead>
                                  <tr className="border-b border-subtle">
                                    <th className="p-1.5 text-left text-[10px] font-semibold text-tertiary uppercase">Índice</th>
                                    <th className="p-1.5 text-right text-[10px] font-semibold text-tertiary uppercase">Valor</th>
                                    <th className="p-1.5 text-right text-[10px] font-semibold text-tertiary uppercase">IC (95%)</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  <tr className="border-b border-subtle">
                                    <td className="p-1.5 text-secondary">S1 (1a Ordem)</td>
                                    <td className="p-1.5 text-right font-semibold text-primary tabular-nums">{param.S1?.toFixed(4) ?? "—"}</td>
                                    <td className="p-1.5 text-right text-tertiary tabular-nums">{param.S1_conf ? `+/- ${param.S1_conf.toFixed(4)}` : "—"}</td>
                                  </tr>
                                  <tr>
                                    <td className="p-1.5 text-secondary">ST (Total)</td>
                                    <td className="p-1.5 text-right font-semibold text-primary tabular-nums">{param.ST?.toFixed(4) ?? "—"}</td>
                                    <td className="p-1.5 text-right text-tertiary tabular-nums">{param.ST_conf ? `+/- ${param.ST_conf.toFixed(4)}` : "—"}</td>
                                  </tr>
                                </tbody>
                              </table>

                              {/* Description */}
                              <p className="mb-3 text-[11px] leading-[1.5] text-secondary">
                                {PARAM_DESCRIPTIONS[paramKey] ?? "Sem descrição disponível."}
                              </p>

                              {/* Influence per output */}
                              <div className="mb-2">
                                <MicroLabel>Influência por Saída</MicroLabel>
                              </div>
                              <div className="flex flex-col gap-1.5">
                                {(results?.output_influence ?? []).map((oi) => {
                                  /* Ausência de dado é travessão, nunca zero: um
                                     "0.0%" afirmaria influência nula medida, que
                                     é coisa diferente de parâmetro não avaliado. */
                                  const raw = oi.parameters?.[paramKey];
                                  const val = raw ?? 0;
                                  const pct = raw == null ? null : (raw * 100).toFixed(1);
                                  return (
                                    <div key={oi.output} className="flex items-center gap-2">
                                      <span className="w-[110px] shrink-0 font-mono text-[11px] text-tertiary">
                                        {OUTPUT_LABELS[oi.output] ?? oi.output}
                                      </span>
                                      <div className="h-2 flex-1 overflow-hidden rounded-sm bg-base">
                                        <div
                                          className="h-full origin-left rounded-sm bg-accent-warm transition-transform duration-300 ease-out"
                                          style={{ transform: `scaleX(${Math.min(100, val * 100) / 100})` }}
                                        />
                                      </div>
                                      <span className="w-12 shrink-0 text-right font-mono text-[11px] text-secondary tabular-nums">
                                        {pct == null ? "—" : `${pct}%`}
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
                            className={cn(
                              "flex items-center gap-2.5 rounded-md px-2.5 py-2 transition-colors",
                              expandedParam === paramKey && "bg-accent-warm-subtle"
                            )}
                          >
                            <div
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: PARAM_COLOR_BY_KEY[paramKey] ?? "var(--text-tertiary)" }}
                            />
                            <span className="flex-1 font-mono text-[12px] font-medium text-primary">
                              {param.label ?? PARAM_LABELS[paramKey] ?? paramKey}
                            </span>
                            <span className="font-mono text-[11px] text-tertiary">
                              S1={param.S1?.toFixed(3) ?? "—"}
                            </span>
                            <span className="font-mono text-[11px] text-tertiary">
                              ST={param.ST?.toFixed(3) ?? "—"}
                            </span>
                            <span
                              className={cn(
                                "text-[10px] text-tertiary transition-transform duration-200",
                                expandedParam === paramKey && "rotate-180"
                              )}
                            >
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
              <div className="flex flex-col gap-5">
                {/* Output influence grouped bar chart */}
                <Card>
                  <CardTitle icon={BarChart3}>
                    Influência por Saída
                  </CardTitle>
                  <CardHint>
                    Contribuicao de cada parâmetro para cada metrica de saída.
                  </CardHint>
                  {outputInfluenceData.length > 0 ? (
                    <div className="chart-reveal h-[280px]">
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
                          {Object.entries(PARAM_LABELS).map(([key, label], i) => (
                            <Bar
                              key={key}
                              dataKey={label}
                              name={label}
                              fill={seriesColor(i)}
                              radius={[3, 3, 0, 0]}
                            />
                          ))}
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <p className="py-8 text-center text-[13px] text-tertiary">
                      Dados de influência por saída não disponiveis.
                    </p>
                  )}
                </Card>

                {/* Metric cards */}
                <Card>
                  <CardTitle icon={Zap}>Resumo</CardTitle>
                  <div className="flex flex-col gap-2.5">
                    <MetricCard
                      icon={Zap}
                      label="Parâmetro mais influente"
                      value={
                        results.most_influential
                          ? `${PARAM_LABELS[results.most_influential?.name] ?? results.most_influential?.name ?? "—"} (S1=${results.most_influential?.S1?.toFixed(2) ?? "—"})`
                          : "—"
                      }
                    />
                    <MetricCard
                      icon={Hash}
                      label="Número de simulações"
                      value={String(results.num_simulations ?? "—")}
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
                <CardHint>
                  Dispersao dos valores de cada parâmetro contra cada metrica de
                  saída.
                </CardHint>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {scatterParams.map((param) =>
                    scatterOutputs.map((output) => {
                      const points =
                        scatterDataObj[param]?.[output] ?? [];
                      return (
                        <div
                          key={`${param}-${output}`}
                          className="rounded-md border border-subtle bg-elevated px-2 pt-2.5 pb-1"
                        >
                          <div className="mb-1.5 text-center font-mono text-[10px] text-tertiary">
                            {PARAM_LABELS[param] ?? param} vs{" "}
                            {OUTPUT_LABELS[output] ?? output}
                          </div>
                          <div className="h-[140px]">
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
                                  fill={PARAM_COLOR_BY_KEY[param] ?? "var(--accent-primary, #2dd4bf)"}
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
