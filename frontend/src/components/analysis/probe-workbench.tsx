"use client";

import { useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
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
import { Download } from "lucide-react";
import type { ProbeSeries } from "@/lib/resample";
import {
  finiteValue,
  nearestProbeStep,
  probeCsv,
  probeHistory,
  PROBE_FIELDS,
  type ProbeField,
} from "@/lib/probe-analysis";
import {
  axisProps,
  gridProps,
  formatCompactTick,
  formatSciTick,
  seriesColor,
} from "@/components/charts/theme";
import { SpaceTimePlate } from "./space-time-plate";
import { useStageStore } from "@/lib/stores/stage";

type Probe = ProbeSeries & { id: string; label: string };
const fmt = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) ? "—" : v.toExponential(3);
const trigger = "workbench-tab";

export function ProbeWorkbench({
  probes,
  time,
  loading,
  error,
  onTimeChange,
  frameTimes,
  compact = false,
}: {
  compact?: boolean;
  probes: Probe[] | null;
  time: number;
  frameTimes?: number[];
  loading?: boolean;
  error?: string | null;
  onTimeChange?: (time: number) => void;
}) {
  const [probeId, setProbeId] = useState("");
  const stageField = useStageStore((s) => s.field);
  const setStageField = useStageStore((s) => s.setField);
  const field: ProbeField =
    stageField === "displacement"
      ? "displacement_z"
      : stageField === "vonMises"
        ? "von_mises"
        : "pressure";
  const setField = (value: ProbeField) =>
    setStageField(
      value === "displacement_z"
        ? "displacement"
        : value === "von_mises"
          ? "vonMises"
          : "pressure",
    );
  const probe = probes?.find((p) => p.id === probeId) ?? probes?.[0];
  const meta = PROBE_FIELDS.find((f) => f.key === field)!;
  const current = probe ? nearestProbeStep(probe, time) : 0;
  const snapshot = probe?.timesteps[current];
  const indices = useMemo(
    () =>
      probe
        ? [
            ...new Set([
              0,
              Math.floor((probe.timesteps.length - 1) / 2),
              current,
              probe.timesteps.length - 1,
            ]),
          ]
            .filter((i) => i >= 0)
            .sort((a, b) => a - b)
        : [],
    [probe, current],
  );
  const profiles = useMemo(
    () =>
      probe?.positions.map((z, i) =>
        Object.fromEntries([
          ["z", z],
          ...indices.map((n) => [
            `s${n}`,
            finiteValue(probe.timesteps[n]?.[field]?.[i]),
          ]),
        ]),
      ) ?? [],
    [probe, indices, field],
  );
  const history = useMemo(
    () => (probe ? probeHistory(probe, field) : []),
    [probe, field],
  );
  function download() {
    if (!probe) return;
    const url = URL.createObjectURL(
      new Blob([probeCsv(probe)], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${probe.id}-probe.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section aria-label="Simulation analysis" className="min-w-0">
      <Tabs.Root defaultValue="curves">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle p-3">
          <Tabs.List
            aria-label="Analysis views"
            className="flex flex-wrap gap-1"
          >
            <Tabs.Trigger className={trigger} value="curves">
              Curves
            </Tabs.Trigger>
            <Tabs.Trigger className={trigger} value="plate">
              Space-time
            </Tabs.Trigger>
            <Tabs.Trigger className={trigger} value="data">
              Data
            </Tabs.Trigger>
          </Tabs.List>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <select
              aria-label="Analysis probe"
              value={probe?.id ?? ""}
              onChange={(e) => setProbeId(e.target.value)}
              className="analysis-select"
            >
              {probes?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Analysis field"
              value={field}
              onChange={(e) => setField(e.target.value as ProbeField)}
              className="analysis-select"
            >
              {PROBE_FIELDS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label} ({f.unit})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="preview-control gap-2 px-3"
              disabled={!probe}
              onClick={download}
            >
              <Download size={14} />
              CSV
            </button>
          </div>
        </div>
        {loading && !probe ? (
          <p className="p-6 text-secondary" role="status">
            Loading probe samples…
          </p>
        ) : error && !probe ? (
          <p className="p-6 text-error" role="alert">
            Probe data unavailable: {error}
          </p>
        ) : !probe || !snapshot ? (
          <p className="p-6 text-secondary">
            No probe samples available for this simulation.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-3 gap-y-1 border-b border-subtle px-3 py-2 font-mono text-[length:var(--text-xs)] text-secondary">
              <span>
                Sample t ={" "}
                <strong className="text-accent">
                  {formatCompactTick(snapshot.time)} s
                </strong>
              </span>
              <span>
                {probe.positions.length} positions · {probe.timesteps.length}{" "}
                times
              </span>
            </div>
            <Tabs.Content value="curves" className="p-4">
              <div
                className={
                  compact
                    ? "grid min-w-0 grid-cols-1 gap-5"
                    : "grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2"
                }
              >
                <Chart
                  title={`${meta.label} · spatial profiles`}
                  subtitle={`X: position Z (m) · Y: ${meta.unit}`}
                >
                  <LineChart
                    data={profiles}
                    margin={{ top: 8, right: 14, bottom: 4, left: 0 }}
                  >
                    <CartesianGrid {...gridProps} />
                    <XAxis
                      {...axisProps}
                      dataKey="z"
                      type="number"
                      domain={["dataMin", "dataMax"]}
                      tickFormatter={formatCompactTick}
                      label={{ value: "Z (m)", position: "insideBottom", offset: -2, fill: "var(--text-tertiary)", fontSize: 10 }}
                    />
                    <YAxis
                      {...axisProps}
                      width={68}
                      tickFormatter={formatSciTick}
                      label={{ value: meta.unit, angle: -90, position: "insideLeft", offset: 4, fill: "var(--text-tertiary)", fontSize: 10 }}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#000",
                        border: "1px solid #333",
                        fontSize: 11,
                      }}
                      formatter={(v) => fmt(Number(v))}
                      labelFormatter={(v) =>
                        `Z = ${formatCompactTick(Number(v))} m`
                      }
                    />
                    {indices.map((n, i) => (
                      <Line
                        key={n}
                        dataKey={`s${n}`}
                        name={`t = ${formatCompactTick(probe.timesteps[n].time)} s`}
                        stroke={seriesColor(i)}
                        strokeWidth={n === current ? 2.5 : 1.25}
                        dot={false}
                        connectNulls={false}
                        isAnimationActive={false}
                        type="linear"
                      />
                    ))}
                  </LineChart>
                </Chart>
                <Chart
                  title="Rate of change"
                  subtitle={`RMS temporal derivative · ${meta.unit}/s · no solver residual implied`}
                >
                  <LineChart
                    data={history}
                    margin={{ top: 8, right: 14, bottom: 4, left: 0 }}
                  >
                    <CartesianGrid {...gridProps} />
                    <XAxis
                      {...axisProps}
                      dataKey="time"
                      type="number"
                      domain={["dataMin", "dataMax"]}
                      tickFormatter={formatCompactTick}
                      label={{ value: "Time (s)", position: "insideBottom", offset: -2, fill: "var(--text-tertiary)", fontSize: 10 }}
                    />
                    <YAxis
                      {...axisProps}
                      width={68}
                      tickFormatter={formatSciTick}
                      label={{ value: `${meta.unit}/s`, angle: -90, position: "insideLeft", offset: 4, fill: "var(--text-tertiary)", fontSize: 10 }}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#000",
                        border: "1px solid #333",
                        fontSize: 11,
                      }}
                      formatter={(v) => fmt(Number(v))}
                      labelFormatter={(v) =>
                        `t = ${formatCompactTick(Number(v))} s`
                      }
                    />
                    <ReferenceLine
                      x={snapshot.time}
                      stroke="var(--text-tertiary)"
                      strokeDasharray="3 3"
                    />
                    <Line
                      dataKey="rate"
                      name={`RMS (${meta.unit}/s)`}
                      stroke="var(--accent-primary)"
                      strokeWidth={2}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                      type="linear"
                    />
                  </LineChart>
                </Chart>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {indices.map((n, i) => (
                  <button
                    key={n}
                    type="button"
                    className="preview-control gap-2 px-3 font-mono"
                    aria-pressed={n === current}
                    onClick={() => onTimeChange?.(probe.timesteps[n].time)}
                  >
                    <svg width="16" height="6" aria-hidden="true">
                      <path
                        d="M0 3 H16"
                        stroke={seriesColor(i)}
                        strokeWidth={2}
                      />
                    </svg>
                    t = {formatCompactTick(probe.timesteps[n].time)} s
                  </button>
                ))}
              </div>
            </Tabs.Content>
            <Tabs.Content value="plate" className="p-4">
              <p className="mb-3 text-[length:var(--text-xs)] text-secondary">
                Map colors follow the 3D field selector. Drag the cursor to
                change the displayed time.
              </p>
              <div className="h-[360px] min-w-0">
                <SpaceTimePlate probe={probe} frameTimes={frameTimes} />
              </div>
            </Tabs.Content>
            <Tabs.Content value="data" className="p-4">
              <div className="max-h-[350px] overflow-auto rounded-lg border border-subtle">
                <table className="w-full text-left font-mono text-[length:var(--text-xs)]">
                  <thead className="sticky top-0 bg-elevated text-secondary">
                    <tr>
                      {[
                        "Z (m)",
                        "Displacement Z (m)",
                        "Pressure (Pa)",
                        "Von Mises (Pa)",
                      ].map((h) => (
                        <th
                          key={h}
                          className="whitespace-nowrap p-3 font-medium"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {probe.positions.map((z, i) => (
                      <tr
                        key={i}
                        className="border-t border-subtle text-primary"
                      >
                        <td className="p-3">{formatCompactTick(z)}</td>
                        {PROBE_FIELDS.map((f) => (
                          <td key={f.key} className="p-3">
                            {fmt(snapshot[f.key]?.[i])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[length:var(--text-xs)] text-tertiary">
                Table: nearest available probe time. CSV: all times and fields.
                Missing samples stay empty.
              </p>
            </Tabs.Content>
          </>
        )}
      </Tabs.Root>
    </section>
  );
}

function Chart({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactElement;
}) {
  return (
    <figure className="min-w-0">
      <figcaption className="text-[length:var(--text-sm)] font-semibold text-primary">
        {title}
      </figcaption>
      <p className="mb-3 mt-1 min-h-8 text-[length:var(--text-2xs)] leading-normal text-tertiary">
        {subtitle}
      </p>
      <div className="h-[170px] min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
