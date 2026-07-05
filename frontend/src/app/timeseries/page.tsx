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

const mono = "var(--font-mono, monospace)";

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
  color,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
  color?: string;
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
        minWidth: 140,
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
          fontSize: 22,
          fontWeight: 600,
          fontFamily: mono,
          color: color ?? "var(--text-primary)",
          lineHeight: 1,
        }}
      >
        {value}
      </span>
    </div>
  );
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
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <Search size={14} style={{ color: "var(--text-tertiary)" }} />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{
          backgroundColor: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          borderRadius: 6,
          padding: "8px 12px",
          color: "var(--text-primary)",
          fontFamily: mono,
          fontSize: 12,
          minWidth: 300,
          cursor: "pointer",
        }}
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
      <ResponsiveContainer width="100%" height={300} className="chart-reveal">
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
      <ResponsiveContainer width="100%" height={300} className="chart-reveal">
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
      <ResponsiveContainer width="100%" height={300} className="chart-reveal">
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
      <ResponsiveContainer width="100%" height={300} className="chart-reveal">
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

  // R2 color helper
  const r2Color = (v: number | null | undefined) => {
    if (v == null) return "var(--text-tertiary)";
    if (v >= 0.95) return "var(--status-success, #34d399)";
    if (v >= 0.9) return "var(--status-warning, #fbbf24)";
    return "var(--status-error, #f87171)";
  };

  return (
    <ErrorBoundary name="Time Series">
    <div
      style={{
        padding: "32px 40px",
        maxWidth: 1200,
        margin: "0 auto",
        color: "var(--text-primary)",
      }}
    >
      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <h1
          style={{
            fontSize: 22,
            fontWeight: 700,
            margin: "0 0 6px",
          }}
        >
          Análise de Séries Temporais
        </h1>
        <p
          style={{
            fontSize: 13,
            color: "var(--text-secondary)",
            margin: 0,
          }}
        >
          Previsão ARIMA, detecção de pontos de mudança, ajuste de decaimento
          exponencial e regressão log-linear sobre dados de sonda das simulações
          poroelásticas.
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
              <DrilldownSection title="O Conceito">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Durante uma simulação poroelástica, campos como pressão e deslocamento evoluem ao longo do tempo. Series temporais capturam essa evolução num ponto especifico da malha. Com dados historicos suficientes, podemos treinar modelos de previsão para antecipar o comportamento futuro — útil para planejar intervencoes no reservatório.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Modelos Usados">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  Esta implantação executa ARIMA (previsão estatística), detecção de pontos de mudança, ajuste de decaimento exponencial e regressão log-linear sobre os dados de sonda. Modelos neurais como LSTM e SARIMAX requerem o backend Python e aparecem abaixo como canais indisponíveis.
                </p>
              </DrilldownSection>
              <DrilldownSection title="Como Interpretar">
                <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>
                  A linha sólida é o dado real (ou histórico). A linha tracejada é a previsão. A área sombreada é o intervalo de confiança — quanto mais estreita, mais confiante o modelo está. Se a previsão sai do intervalo frequentemente, o modelo precisa ser retreinado.
                </p>
              </DrilldownSection>
            </>
          }
        >
          <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0 }}>
            Como funcionam as previsões de séries temporais
          </p>
        </Drilldown>
      </div>

      {/* Simulation selector */}
      <div style={{ marginBottom: 24 }}>
        <SimulationSelector
          value={selectedId}
          onChange={handleSelect}
          simulations={simulations}
        />
      </div>

      {/* Canais neurais que requerem backend Python */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 16,
          marginBottom: 24,
        }}
      >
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

      {/* Loading / error states */}
      {loading && (
        <Card>
          <div
            style={{
              textAlign: "center",
              padding: 40,
              color: "var(--text-secondary)",
              fontSize: 14,
            }}
          >
            Executando análise...
          </div>
        </Card>
      )}

      {error && (
        <Card
          style={{
            borderColor: "var(--status-error)",
            backgroundColor: "rgba(248,113,113,0.06)",
          }}
        >
          <div style={{ color: "var(--status-error)", fontSize: 13 }}>{error}</div>
        </Card>
      )}

      {/* Results */}
      {result && (
        <>
          {/* Metric cards row */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))",
              gap: 12,
              marginBottom: 24,
            }}
          >
            <MetricCard
              label={"R\u00B2 (ajuste exp)"}
              value={
                result?.exponential_fit?.r_squared != null
                  ? result.exponential_fit.r_squared.toFixed(4)
                  : "--"
              }
              icon={Target}
              color={r2Color(result?.exponential_fit?.r_squared)}
            />
            <MetricCard
              label="Tau (s)"
              value={
                result?.exponential_fit?.tau != null
                  ? result.exponential_fit.tau.toFixed(3)
                  : "--"
              }
              icon={Timer}
            />
            <MetricCard
              label="AIC"
              value={
                result?.arima?.aic != null
                  ? result.arima.aic.toFixed(1)
                  : "--"
              }
              icon={BarChart3}
            />
            <MetricCard
              label={"R\u00B2 (regress\u00E3o)"}
              value={
                result?.regression?.r_squared != null
                  ? result.regression.r_squared.toFixed(4)
                  : "--"
              }
              icon={Sigma}
              color={r2Color(result?.regression?.r_squared)}
            />
            <MetricCard
              label="cv ajustado"
              value={
                result?.exponential_fit?.cv_fitted != null
                  ? result.exponential_fit.cv_fitted.toExponential(2)
                  : "--"
              }
              icon={Gauge}
            />
            <MetricCard
              label="Ordem ARIMA"
              value={
                result?.arima?.order
                  ? `(${result.arima.order.join(",")})`
                  : "--"
              }
              icon={Activity}
            />
          </div>

          {/* Charts in 2-column grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 16,
            }}
          >
            <Drilldown
              expanded={expandedChart === "pressure-arima"}
              onToggle={() => setExpandedChart(expandedChart === "pressure-arima" ? null : "pressure-arima")}
              accentColor="var(--accent-primary)"
              detail={
                <DrilldownSection title="Detalhes da Previsão">
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 13 }}>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Modelo: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>ARIMA</span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Ordem: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.arima?.order ? `(${result.arima.order.join(",")})` : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>AIC: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.arima?.aic != null ? result.arima.aic.toFixed(2) : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>BIC: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.arima?.bic != null ? result.arima.bic.toFixed(2) : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Pontos de previsão: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.arima?.forecast?.length ?? 0}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Confiança: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>IC 95% (padrão)</span>
                    </div>
                  </div>
                  {result?.arima?.error && (
                    <div style={{ marginTop: 8, color: "var(--status-error)", fontSize: 12 }}>Erro: {result.arima.error}</div>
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
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 13 }}>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Modelo: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>PELT / Ruptures</span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>CPs de pressão: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.change_points?.pressure?.length ?? 0}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>CPs de deslocamento: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.change_points?.displacement?.length ?? 0}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Passos de tempo: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.time_series_data?.times?.length ?? 0}
                      </span>
                    </div>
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
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 13 }}>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Modelo: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>p(t) = p0 * exp(-t/tau)</span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>R²: </span>
                      <span style={{ color: r2Color(result?.exponential_fit?.r_squared), fontFamily: mono }}>
                        {result?.exponential_fit?.r_squared != null ? result.exponential_fit.r_squared.toFixed(6) : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>p0: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.exponential_fit?.p0 != null ? result.exponential_fit.p0.toExponential(3) : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Tau: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.exponential_fit?.tau != null ? result.exponential_fit.tau.toFixed(4) + "s" : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>cv analítico: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.exponential_fit?.cv_analytical != null ? result.exponential_fit.cv_analytical.toExponential(2) : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>cv ajustado: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.exponential_fit?.cv_fitted != null ? result.exponential_fit.cv_fitted.toExponential(2) : "--"}
                      </span>
                    </div>
                  </div>
                  {result?.exponential_fit?.error && (
                    <div style={{ marginTop: 8, color: "var(--status-error)", fontSize: 12 }}>Erro: {result.exponential_fit.error}</div>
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
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 13 }}>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Modelo: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>ln(p) = slope * t + intercept</span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>R²: </span>
                      <span style={{ color: r2Color(result?.regression?.r_squared), fontFamily: mono }}>
                        {result?.regression?.r_squared != null ? result.regression.r_squared.toFixed(6) : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Inclinação: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.regression?.slope != null ? result.regression.slope.toExponential(4) : "--"}
                      </span>
                    </div>
                    <div>
                      <span style={{ color: "var(--text-tertiary)" }}>Intercepto: </span>
                      <span style={{ color: "var(--text-primary)", fontFamily: mono }}>
                        {result?.regression?.intercept != null ? result.regression.intercept.toFixed(4) : "--"}
                      </span>
                    </div>
                  </div>
                  {result?.regression?.error && (
                    <div style={{ marginTop: 8, color: "var(--status-error)", fontSize: 12 }}>Erro: {result.regression.error}</div>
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
