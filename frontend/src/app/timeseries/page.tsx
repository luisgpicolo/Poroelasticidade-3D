"use client";

import React, { useState, useEffect, useCallback } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Drilldown, DrilldownSection } from "@/components/ui/drilldown";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
  Scatter,
  ComposedChart,
} from "recharts";
import {
  Activity,
  TrendingDown,
  BarChart3,
  Timer,
  Target,
  Sigma,
  Gauge,
  Search,
} from "lucide-react";
import { InstrumentTooltip } from "@/components/charts/instrument-tooltip";
import { gridProps, axisProps, crosshairCursor } from "@/components/charts/theme";
import { SERIES } from "@/components/charts/theme";
import { OfflineInstrument } from "@/components/ui/offline-instrument";
import { GlassPanel, MicroLabel, ChannelReadout } from "@/components/ui/hud";
import { useStageIntent } from "@/hooks/use-stage-intent";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface TimeSeriesResult {
  simulation_id: string;
  monitoring_point: { x: number; y: number; z: number };
  arima: {
    order: number[] | null;
    aic: number | null;
    bic: number | null;
    fitted_values: number[];
    forecast: number[];
    forecast_times: number[];
    error?: string;
  };
  change_points: {
    pressure: number[];
    displacement: number[];
  };
  exponential_fit: {
    p0: number | null;
    tau: number | null;
    r_squared: number | null;
    cv_analytical: number | null;
    cv_fitted: number | null;
    error?: string;
  };
  regression: {
    slope: number | null;
    intercept: number | null;
    r_squared: number | null;
    error?: string;
  };
  time_series_data: {
    times: number[];
    pressure: number[];
    displacement: number[];
    von_mises: number[];
  };
}

/* ------------------------------------------------------------------ */
/*  Style constants                                                    */
/* ------------------------------------------------------------------ */

const COLORS = {
  primary: SERIES[0],
  forecast: SERIES[1],
  fit: SERIES[2],
  scatter: SERIES[3],
  changePoint: SERIES[4],
  grid: gridProps.stroke,
  axisText: "var(--text-tertiary)",
};

const tsTooltip = (
  <InstrumentTooltip
    labelFormatter={(l) =>
      `t = ${typeof l === "number" ? l.toFixed(3) : l}`
    }
    valueFormatter={(v) =>
      Number.isFinite(v) ? v.toExponential(3) : String(v)
    }
  />
);

/* ------------------------------------------------------------------ */
/*  Sub-components — instrumento (GlassPanel/MicroLabel/ChannelReadout) */
/* ------------------------------------------------------------------ */

function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <GlassPanel className={cn("p-5", className)}>{children}</GlassPanel>;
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
      <h2 className="m-0 text-[14px] font-semibold text-primary">{children}</h2>
    </div>
  );
}

/** Tile de métrica: ícone + rótulo mono + valor tabular-nums (mesma linguagem do ChannelReadout). */
function MetricTile({
  label,
  value,
  icon: Icon,
  unit,
  tone = "neutral",
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  unit?: string;
  tone?: "accent" | "neutral" | "success" | "warm";
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-subtle bg-elevated px-3 py-2.5">
      <Icon size={13} className="shrink-0 text-tertiary" />
      <ChannelReadout label={label} value={value} unit={unit} tone={tone} />
    </div>
  );
}

/** Igual a MetricTile, mas com semáforo de três níveis (verde/âmbar/vermelho) para R². */
function ScoreTile({
  label,
  value,
  icon: Icon,
  score,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  score: number | null | undefined;
}) {
  const toneClass =
    score == null
      ? "text-primary"
      : score >= 0.95
        ? "text-success"
        : score >= 0.9
          ? "text-[color:var(--status-warning)]"
          : "text-[color:var(--status-error)]";
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-subtle bg-elevated px-3 py-2.5">
      <Icon size={13} className="shrink-0 text-tertiary" />
      <div className="flex flex-col items-start gap-0.5">
        <MicroLabel>{label}</MicroLabel>
        <span className={cn("hud font-mono tabular-nums text-[length:var(--text-lg)]", toneClass)}>
          {value}
        </span>
      </div>
    </div>
  );
}

/** Par rótulo/valor mono usado nos painéis de detalhe do drilldown. */
function DetailKV({
  label,
  value,
  toneClass,
}: {
  label: string;
  value: React.ReactNode;
  toneClass?: string;
}) {
  return (
    <div>
      <span className="text-tertiary">{label}: </span>
      <span className={cn("font-mono", toneClass ?? "text-primary")}>{value}</span>
    </div>
  );
}

function r2ToneClass(v: number | null | undefined): string {
  if (v == null) return "text-tertiary";
  if (v >= 0.95) return "text-success";
  if (v >= 0.9) return "text-[color:var(--status-warning)]";
  return "text-[color:var(--status-error)]";
}

/* ------------------------------------------------------------------ */
/*  Simulation selector                                                */
/* ------------------------------------------------------------------ */

function SimulationSelector({
  value,
  onChange,
  simulations,
}: {
  value: string;
  onChange: (id: string) => void;
  simulations: { id: string; name?: string }[];
}) {
  return (
    <div className="flex items-center gap-2.5">
      <Search size={14} className="shrink-0 text-tertiary" />
      <select
        aria-label="Selecionar simulação"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "min-w-0 flex-1 rounded-md border border-default bg-elevated px-3 py-2",
          "font-mono text-[12px] text-primary",
          "cursor-pointer outline-none transition-[border-color,box-shadow] duration-[var(--transition-fast)]",
          "focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--accent-glow)]",
        )}
      >
        <option value="">-- Selecione uma simulação --</option>
        {simulations.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name ?? s.id}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Chart builders                                                     */
/* ------------------------------------------------------------------ */

function PressureArimaChart({ data }: { data: TimeSeriesResult }) {
  const times = data?.time_series_data?.times ?? [];
  const pressure = data?.time_series_data?.pressure ?? [];
  const fitted_values = data?.arima?.fitted_values ?? [];
  const forecast = data?.arima?.forecast ?? [];
  const forecast_times = data?.arima?.forecast_times ?? [];

  const chartData: { time: number; actual: number | null; fitted: number | null; forecast?: number | null }[] = times.map((t, i) => ({
    time: t,
    actual: pressure[i] ?? null,
    fitted: fitted_values[i] ?? null,
  }));

  // Append forecast points
  if (forecast.length > 0 && forecast_times.length > 0) {
    // Bridge: last actual point
    chartData.push({
      time: times[times.length - 1],
      actual: pressure[pressure.length - 1] ?? null,
      fitted: null,
    });
    forecast_times.forEach((t, i) => {
      chartData.push({
        time: t,
        actual: null as unknown as number,
        fitted: null,
        forecast: forecast[i],
      } as typeof chartData[0] & { forecast?: number });
    });
  }

  return (
    <Card>
      <CardTitle icon={Activity}>
        Pressão no Ponto Médio &mdash; Previsão ARIMA
      </CardTitle>
      <ResponsiveContainer width="100%" height={260} className="chart-reveal">
        <LineChart data={chartData}>
          <CartesianGrid {...gridProps} />
          <XAxis
            dataKey="time"
            {...axisProps}
            label={{
              value: "Tempo (s)",
              position: "insideBottomRight",
              offset: -4,
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <YAxis
            {...axisProps}
            tickFormatter={(v: number) => v.toExponential(1)}
            label={{
              value: "p (Pa)",
              angle: -90,
              position: "insideLeft",
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <Tooltip content={tsTooltip} cursor={crosshairCursor} />
          <Legend
            wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)" }}
          />
          <Line
            type="monotone"
            dataKey="actual"
            stroke={COLORS.primary}
            strokeWidth={2}
            dot={false}
            name="p(t) real"
          />
          <Line
            type="monotone"
            dataKey="fitted"
            stroke={COLORS.fit}
            strokeWidth={1.5}
            strokeDasharray="4 3"
            dot={false}
            name="Ajuste ARIMA"
          />
          {forecast.length > 0 && (
            <Line
              type="monotone"
              dataKey="forecast"
              stroke={COLORS.forecast}
              strokeWidth={2}
              strokeDasharray="6 3"
              dot={{ r: 3, fill: COLORS.forecast }}
              name="Previsão"
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </Card>
  );
}

function DisplacementChangePointChart({ data }: { data: TimeSeriesResult }) {
  const times = data?.time_series_data?.times ?? [];
  const displacement = data?.time_series_data?.displacement ?? [];
  const cpDisp = data?.change_points?.displacement ?? [];

  const chartData = times.map((t, i) => ({
    time: t,
    uz: displacement[i],
  }));

  return (
    <Card>
      <CardTitle icon={TrendingDown}>
        Deslocamento u_z(t) na Base &mdash; Pontos de Mudança
      </CardTitle>
      <ResponsiveContainer width="100%" height={260} className="chart-reveal">
        <LineChart data={chartData}>
          <CartesianGrid {...gridProps} />
          <XAxis
            dataKey="time"
            {...axisProps}
            label={{
              value: "Tempo (s)",
              position: "insideBottomRight",
              offset: -4,
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <YAxis
            {...axisProps}
            tickFormatter={(v: number) => v.toExponential(1)}
            label={{
              value: "u_z (m)",
              angle: -90,
              position: "insideLeft",
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <Tooltip content={tsTooltip} cursor={crosshairCursor} />
          <Legend
            wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)" }}
          />
          <Line
            type="monotone"
            dataKey="uz"
            stroke={COLORS.primary}
            strokeWidth={2}
            dot={false}
            name="u_z(t)"
          />
          {(cpDisp ?? []).map((cp, i) => (
            <ReferenceLine
              key={`cp-d-${i}`}
              x={cp}
              stroke={COLORS.changePoint}
              strokeDasharray="6 3"
              strokeWidth={2}
              label={{
                value: `CP ${cp.toFixed(2)}s`,
                position: "top",
                fill: COLORS.changePoint,
                fontSize: 10,
              }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </Card>
  );
}

function ExponentialDecayChart({ data }: { data: TimeSeriesResult }) {
  const times = data?.time_series_data?.times ?? [];
  const pressure = data?.time_series_data?.pressure ?? [];
  const p0 = data?.exponential_fit?.p0 ?? null;
  const tau = data?.exponential_fit?.tau ?? null;

  const chartData = times.map((t, i) => {
    const entry: Record<string, number | null> = {
      time: t,
      actual: pressure[i],
    };
    if (p0 != null && tau != null && t > 0) {
      entry.fit = p0 * Math.exp(-t / tau);
    } else {
      entry.fit = null;
    }
    return entry;
  });

  return (
    <Card>
      <CardTitle icon={Gauge}>
        Ajuste de Decaimento Exponencial &mdash; Pressão
      </CardTitle>
      <ResponsiveContainer width="100%" height={260} className="chart-reveal">
        <LineChart data={chartData}>
          <CartesianGrid {...gridProps} />
          <XAxis
            dataKey="time"
            {...axisProps}
            label={{
              value: "Tempo (s)",
              position: "insideBottomRight",
              offset: -4,
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <YAxis
            {...axisProps}
            tickFormatter={(v: number) => v.toExponential(1)}
            label={{
              value: "p (Pa)",
              angle: -90,
              position: "insideLeft",
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <Tooltip content={tsTooltip} cursor={crosshairCursor} />
          <Legend
            wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)" }}
          />
          <Line
            type="monotone"
            dataKey="actual"
            stroke={COLORS.primary}
            strokeWidth={2}
            dot={false}
            name="p(t) real"
          />
          <Line
            type="monotone"
            dataKey="fit"
            stroke={COLORS.fit}
            strokeWidth={2}
            strokeDasharray="5 3"
            dot={false}
            name={`Ajuste: p0*exp(-t/${tau?.toFixed(2) ?? "?"})`}
          />
        </LineChart>
      </ResponsiveContainer>
    </Card>
  );
}

function LogLinearRegressionChart({ data }: { data: TimeSeriesResult }) {
  const times = data?.time_series_data?.times ?? [];
  const pressure = data?.time_series_data?.pressure ?? [];
  const slope = data?.regression?.slope ?? null;
  const intercept = data?.regression?.intercept ?? null;

  const chartData: Array<Record<string, number | null>> = [];
  times.forEach((t, i) => {
    if (t > 0 && pressure[i] > 0) {
      const logP = Math.log(pressure[i]);
      const entry: Record<string, number | null> = {
        time: t,
        logP,
      };
      if (slope != null && intercept != null) {
        entry.regression = slope * t + intercept;
      }
      chartData.push(entry);
    }
  });

  return (
    <Card>
      <CardTitle icon={Sigma}>
        Regressão Log-Linear &mdash; ln(p) vs t
      </CardTitle>
      <ResponsiveContainer width="100%" height={260} className="chart-reveal">
        <ComposedChart data={chartData}>
          <CartesianGrid {...gridProps} />
          <XAxis
            dataKey="time"
            {...axisProps}
            label={{
              value: "Tempo (s)",
              position: "insideBottomRight",
              offset: -4,
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <YAxis
            {...axisProps}
            label={{
              value: "ln(p)",
              angle: -90,
              position: "insideLeft",
              fontSize: 10,
              fill: COLORS.axisText,
            }}
          />
          <Tooltip content={tsTooltip} cursor={crosshairCursor} />
          <Legend
            wrapperStyle={{ fontSize: 11, color: "var(--text-secondary)" }}
          />
          <Scatter
            dataKey="logP"
            fill={COLORS.scatter}
            name="dados ln(p)"
            r={3}
          />
          <Line
            type="linear"
            dataKey="regression"
            stroke={COLORS.fit}
            strokeWidth={2}
            dot={false}
            name={`Ajuste: inclinação=${slope?.toFixed(3) ?? "?"}`}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/*  Main page                                                          */
/* ------------------------------------------------------------------ */

export default function TimeSeriesPage() {
  useStageIntent({ specimen: "current", hud: "minimal", surface: "glass-dock" });

  const [simulations, setSimulations] = useState<
    { id: string; name?: string }[]
  >([]);
  const [selectedId, setSelectedId] = useState("");
  const [result, setResult] = useState<TimeSeriesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedChart, setExpandedChart] = useState<string | null>(null);
  const [explainerOpen, setExplainerOpen] = useState(false);

  // Fetch simulation list
  useEffect(() => {
    fetch("/api/v1/simulations")
      .then((r) => r.json())
      .then((data) => {
        const completed = (Array.isArray(data) ? data : []).filter(
          (s: { status: string }) => s.status === "completed"
        );
        setSimulations(
          completed.map((s: { id: string; name?: string }) => ({
            id: s.id,
            name: s.name,
          }))
        );
      })
      .catch(() => {
        /* ignore – user can type ID manually */
      });
  }, []);

  const runAnalysis = useCallback(async (id: string) => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch(`/api/v1/timeseries/${encodeURIComponent(id)}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail ?? `HTTP ${res.status}`);
      }
      const data: TimeSeriesResult = await res.json();
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSelect = (id: string) => {
    setSelectedId(id);
    if (id) runAnalysis(id);
  };

  return (
    <ErrorBoundary name="Time Series">
      <div className="flex flex-col gap-5 p-4 text-primary sm:p-5">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="hud m-0 text-[15px] font-semibold text-primary">
              Análise de Séries Temporais
            </h1>
            <p className="mt-1 text-[12px] leading-[var(--leading-normal)] text-secondary">
              Previsão ARIMA, detecção de pontos de mudança, ajuste de decaimento
              exponencial e regressão log-linear sobre dados de sonda das simulações
              poroelásticas.
            </p>
          </div>
          <div className="sm:w-72">
            <SimulationSelector
              value={selectedId}
              onChange={handleSelect}
              simulations={simulations}
            />
          </div>
        </div>

        {/* Educational explainer */}
        <Drilldown
          expanded={explainerOpen}
          onToggle={() => setExplainerOpen(!explainerOpen)}
          accentColor="var(--accent-primary)"
          detail={
            <>
              <DrilldownSection title="O Conceito">
                <p className="m-0 text-[13px] leading-[1.6] text-secondary">
                  Durante uma simulação poroelástica, campos como pressão e deslocamento evoluem ao longo do tempo. Series temporais capturam essa evolução num ponto especifico da malha. Com dados historicos suficientes, podemos treinar modelos de previsão para antecipar o comportamento futuro — útil para planejar intervencoes no reservatório.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Modelos Usados">
                <p className="m-0 text-[13px] leading-[1.6] text-secondary">
                  Esta implantação executa ARIMA (previsão estatística), detecção de pontos de mudança, ajuste de decaimento exponencial e regressão log-linear sobre os dados de sonda. Modelos neurais como LSTM e SARIMAX requerem o backend Python e aparecem abaixo como canais indisponíveis.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Como Interpretar">
                <p className="m-0 text-[13px] leading-[1.6] text-secondary">
                  A linha sólida é o dado real (ou histórico). A linha tracejada é a previsão. A área sombreada é o intervalo de confiança — quanto mais estreita, mais confiante o modelo está. Se a previsão sai do intervalo frequentemente, o modelo precisa ser retreinado.
                </p>
              </DrilldownSection>
            </>
          }
        >
          <p className="m-0 text-[13px] text-secondary">
            Como funcionam as previsões de séries temporais
          </p>
        </Drilldown>

        {/* Canais neurais que requerem backend Python */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <OfflineInstrument
            resource="Previsão por LSTM (PyTorch)"
            message="A previsão por LSTM requer o backend Python (PyTorch); indisponível nesta implantação."
            alternative="previsão ARIMA (nesta página)"
          />
          <OfflineInstrument
            resource="Análise SARIMAX (statsmodels)"
            message="A análise SARIMAX requer o backend Python (statsmodels); indisponível nesta implantação."
            alternative="previsão ARIMA (nesta página)"
          />
        </div>

        {/* Loading state */}
        {loading && (
          <Card>
            <div className="py-10 text-center text-[14px] text-secondary">
              Executando análise...
            </div>
          </Card>
        )}

        {/* Error state */}
        {error && (
          <div className="rounded-lg border border-[color:var(--status-error)] bg-[rgba(248,113,113,0.06)] p-4">
            <p className="m-0 text-[13px] text-[color:var(--status-error)]">{error}</p>
          </div>
        )}

        {/* Empty state — nenhuma simulação escolhida ainda */}
        {!result && !loading && !error && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-subtle py-10 text-center">
            <Search size={18} className="text-tertiary" />
            <p className="m-0 text-[13px] text-secondary">
              Selecione uma simulação concluída para rodar a análise.
            </p>
          </div>
        )}

        {/* Results */}
        {result && (
          <>
            {/* Metric tiles row */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <ScoreTile
                label={"R² (ajuste exp)"}
                value={
                  result?.exponential_fit?.r_squared != null
                    ? result.exponential_fit.r_squared.toFixed(4)
                    : "--"
                }
                icon={Target}
                score={result?.exponential_fit?.r_squared}
              />
              <MetricTile
                label="Tau"
                unit="s"
                value={
                  result?.exponential_fit?.tau != null
                    ? result.exponential_fit.tau.toFixed(3)
                    : "--"
                }
                icon={Timer}
              />
              <MetricTile
                label="AIC"
                value={
                  result?.arima?.aic != null
                    ? result.arima.aic.toFixed(1)
                    : "--"
                }
                icon={BarChart3}
              />
              <ScoreTile
                label={"R² (regressão)"}
                value={
                  result?.regression?.r_squared != null
                    ? result.regression.r_squared.toFixed(4)
                    : "--"
                }
                icon={Sigma}
                score={result?.regression?.r_squared}
              />
              <MetricTile
                label="cv ajustado"
                value={
                  result?.exponential_fit?.cv_fitted != null
                    ? result.exponential_fit.cv_fitted.toExponential(2)
                    : "--"
                }
                icon={Gauge}
              />
              <MetricTile
                label="Ordem ARIMA"
                value={
                  result?.arima?.order
                    ? `(${result.arima.order.join(",")})`
                    : "--"
                }
                icon={Activity}
              />
            </div>

            {/* Charts in responsive grid */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <Drilldown
                expanded={expandedChart === "pressure-arima"}
                onToggle={() => setExpandedChart(expandedChart === "pressure-arima" ? null : "pressure-arima")}
                accentColor="var(--accent-primary)"
                detail={
                  <DrilldownSection title="Detalhes da Previsão">
                    <div className="grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-2">
                      <DetailKV label="Modelo" value="ARIMA" />
                      <DetailKV
                        label="Ordem"
                        value={result?.arima?.order ? `(${result.arima.order.join(",")})` : "--"}
                      />
                      <DetailKV
                        label="AIC"
                        value={result?.arima?.aic != null ? result.arima.aic.toFixed(2) : "--"}
                      />
                      <DetailKV
                        label="BIC"
                        value={result?.arima?.bic != null ? result.arima.bic.toFixed(2) : "--"}
                      />
                      <DetailKV
                        label="Pontos de previsão"
                        value={result?.arima?.forecast?.length ?? 0}
                      />
                      <DetailKV label="Confiança" value="IC 95% (padrão)" />
                    </div>
                    {result?.arima?.error && (
                      <p className="mt-2 text-[12px] text-[color:var(--status-error)]">
                        Erro: {result.arima.error}
                      </p>
                    )}
                  </DrilldownSection>
                }
              >
                <PressureArimaChart data={result} />
              </Drilldown>

              <Drilldown
                expanded={expandedChart === "displacement-cp"}
                onToggle={() => setExpandedChart(expandedChart === "displacement-cp" ? null : "displacement-cp")}
                accentColor="var(--accent-primary)"
                detail={
                  <DrilldownSection title="Análise de Pontos de Mudança">
                    <div className="grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-2">
                      <DetailKV label="Modelo" value="PELT / Ruptures" />
                      <DetailKV
                        label="CPs de pressão"
                        value={result?.change_points?.pressure?.length ?? 0}
                      />
                      <DetailKV
                        label="CPs de deslocamento"
                        value={result?.change_points?.displacement?.length ?? 0}
                      />
                      <DetailKV
                        label="Passos de tempo"
                        value={result?.time_series_data?.times?.length ?? 0}
                      />
                    </div>
                  </DrilldownSection>
                }
              >
                <DisplacementChangePointChart data={result} />
              </Drilldown>

              <Drilldown
                expanded={expandedChart === "exp-decay"}
                onToggle={() => setExpandedChart(expandedChart === "exp-decay" ? null : "exp-decay")}
                accentColor="var(--accent-primary)"
                detail={
                  <DrilldownSection title="Ajuste de Decaimento Exponencial">
                    <div className="grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-2">
                      <DetailKV label="Modelo" value="p(t) = p0 * exp(-t/tau)" />
                      <DetailKV
                        label="R²"
                        value={result?.exponential_fit?.r_squared != null ? result.exponential_fit.r_squared.toFixed(6) : "--"}
                        toneClass={r2ToneClass(result?.exponential_fit?.r_squared)}
                      />
                      <DetailKV
                        label="p0"
                        value={result?.exponential_fit?.p0 != null ? result.exponential_fit.p0.toExponential(3) : "--"}
                      />
                      <DetailKV
                        label="Tau"
                        value={result?.exponential_fit?.tau != null ? `${result.exponential_fit.tau.toFixed(4)}s` : "--"}
                      />
                      <DetailKV
                        label="cv analítico"
                        value={result?.exponential_fit?.cv_analytical != null ? result.exponential_fit.cv_analytical.toExponential(2) : "--"}
                      />
                      <DetailKV
                        label="cv ajustado"
                        value={result?.exponential_fit?.cv_fitted != null ? result.exponential_fit.cv_fitted.toExponential(2) : "--"}
                      />
                    </div>
                    {result?.exponential_fit?.error && (
                      <p className="mt-2 text-[12px] text-[color:var(--status-error)]">
                        Erro: {result.exponential_fit.error}
                      </p>
                    )}
                  </DrilldownSection>
                }
              >
                <ExponentialDecayChart data={result} />
              </Drilldown>

              <Drilldown
                expanded={expandedChart === "log-regression"}
                onToggle={() => setExpandedChart(expandedChart === "log-regression" ? null : "log-regression")}
                accentColor="var(--accent-primary)"
                detail={
                  <DrilldownSection title="Regressão Log-Linear">
                    <div className="grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-2">
                      <DetailKV label="Modelo" value="ln(p) = slope * t + intercept" />
                      <DetailKV
                        label="R²"
                        value={result?.regression?.r_squared != null ? result.regression.r_squared.toFixed(6) : "--"}
                        toneClass={r2ToneClass(result?.regression?.r_squared)}
                      />
                      <DetailKV
                        label="Inclinação"
                        value={result?.regression?.slope != null ? result.regression.slope.toExponential(4) : "--"}
                      />
                      <DetailKV
                        label="Intercepto"
                        value={result?.regression?.intercept != null ? result.regression.intercept.toFixed(4) : "--"}
                      />
                    </div>
                    {result?.regression?.error && (
                      <p className="mt-2 text-[12px] text-[color:var(--status-error)]">
                        Erro: {result.regression.error}
                      </p>
                    )}
                  </DrilldownSection>
                }
              >
                <LogLinearRegressionChart data={result} />
              </Drilldown>
            </div>
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}
