"use client";

import { useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ProbeSeries } from "@/lib/resample";
import { PROBE_FIELDS, probeHistory } from "@/lib/probe-analysis";
import {
  axisProps,
  gridProps,
  formatCompactTick,
  formatSciTick,
  seriesColor,
} from "@/components/charts/theme";

type Probe = ProbeSeries & { id: string; label: string };
export function ProbeTimeHistories({
  probes,
  time,
  loading = false,
}: {
  probes: Probe[] | null;
  time: number;
  /** Carregando não é ausente: sem isto o painel afirmava "No probe history
   *  available" enquanto as amostras ainda estavam a caminho. */
  loading?: boolean;
}) {
  const [probeId, setProbeId] = useState("");
  const probe = probes?.find((p) => p.id === probeId) ?? probes?.[0];
  const histories = useMemo(
    () =>
      PROBE_FIELDS.map((field) =>
        probe ? probeHistory(probe, field.key) : [],
      ),
    [probe],
  );
  return (
    <section
      aria-label="Pressure, displacement and von Mises over time"
      className="min-w-0 p-3"
    >
      <h2 className="text-sm font-semibold text-primary">Simulation history</h2>
      <p className="mb-3 mt-1 text-[length:var(--text-2xs)] text-secondary">
        All available times · line probe samples
      </p>
      <select
        aria-label="History probe"
        className="analysis-select w-full"
        value={probe?.id ?? ""}
        onChange={(e) => setProbeId(e.target.value)}
      >
        {probes?.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
      <div className="my-3 flex flex-wrap gap-3 text-[length:var(--text-2xs)] text-secondary">
        {["Min", "Mean", "Max"].map((name, i) => (
          <span key={name} className="inline-flex items-center gap-1">
            <span
              className="h-0.5 w-3"
              style={{ background: seriesColor(i) }}
            />
            {name}
          </span>
        ))}
      </div>
      {!probe ? (
        <p className="py-4 text-xs text-secondary">
          {loading ? "Loading probe samples…" : "No probe history available."}
        </p>
      ) : (
        PROBE_FIELDS.map((field, index) => (
          <figure
            key={field.key}
            className="mb-3 min-w-0"
            aria-label={`${field.label} over time`}
          >
            <figcaption className="text-xs font-semibold text-primary">
              {field.label}{" "}
              <span className="font-mono font-normal text-tertiary">
                ({field.unit})
              </span>
            </figcaption>
            <div className="mt-2 h-[110px] min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={histories[index]}
                  margin={{ top: 4, right: 8, bottom: 14, left: 8 }}
                >
                  <CartesianGrid {...gridProps} />
                  <XAxis
                    {...axisProps}
                    dataKey="time"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    tickCount={3}
                    tickFormatter={formatCompactTick}
                    label={{ value: "Time (s)", position: "insideBottom", offset: -5, fill: "var(--text-tertiary)", fontSize: 8 }}
                  />
                  <YAxis
                    {...axisProps}
                    width={61}
                    tickCount={3}
                    tickFormatter={formatSciTick}
                    label={{ value: field.unit, angle: -90, position: "insideLeft", offset: 2, fill: "var(--text-tertiary)", fontSize: 8 }}
                  />
                  <Tooltip
                    formatter={(v) => Number(v).toExponential(3)}
                    labelFormatter={(v) =>
                      `t = ${formatCompactTick(Number(v))} s`
                    }
                    contentStyle={{
                      background: "#000",
                      border: "1px solid #333",
                      fontSize: 11,
                    }}
                  />
                  <ReferenceLine
                    x={time}
                    stroke="var(--accent-primary)"
                    strokeDasharray="3 3"
                  />
                  {["min", "mean", "max"].map((key, i) => (
                    <Line
                      key={key}
                      name={key}
                      dataKey={key}
                      stroke={seriesColor(i)}
                      strokeWidth={key === "mean" ? 2 : 1}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                      type="linear"
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-right font-mono text-[10px] text-tertiary">
              Time (s)
            </p>
          </figure>
        ))
      )}
    </section>
  );
}
