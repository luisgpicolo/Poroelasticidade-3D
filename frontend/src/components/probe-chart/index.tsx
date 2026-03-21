'use client';

import React, { useState, useMemo, useCallback } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

/* ─── Types ─────────────────────────────────────────────────────────── */

interface ProbeLine {
  id: string;
  label: string;
  positions: number[];
  timesteps: {
    time: number;
    step: number;
    displacement_z: number[];
    pressure: number[];
    von_mises: number[];
  }[];
  [key: string]: unknown;
}

type FieldKey = 'displacement_z' | 'pressure' | 'von_mises';

interface ProbeLineChartProps {
  probeData: any;
  activeProbeId?: string | null;
  field?: string;
  activeField?: FieldKey;
  currentStepIndex: number;
  onFieldChange?: (field: FieldKey) => void;
}

/* ─── Constants ─────────────────────────────────────────────────────── */

const FIELD_TABS: { key: FieldKey; label: string; unit: string }[] = [
  { key: 'displacement_z', label: 'Displacement', unit: 'm' },
  { key: 'pressure', label: 'Pressure', unit: 'Pa' },
  { key: 'von_mises', label: 'Von Mises', unit: 'Pa' },
];

/** Map mesh field names to probe field names (handles name mismatches). */
const FIELD_ALIAS: Record<string, FieldKey> = {
  displacement: 'displacement_z',
  displacement_x: 'displacement_z',
  displacement_y: 'displacement_z',
  displacement_z: 'displacement_z',
  pressure: 'pressure',
  von_mises: 'von_mises',
};

/** All valid probe field keys in priority order for fallback. */
const FIELD_KEYS: FieldKey[] = ['displacement_z', 'pressure', 'von_mises'];

function resolveFieldKey(raw: string | undefined | null): FieldKey | undefined {
  if (!raw) return undefined;
  return FIELD_ALIAS[raw];
}

/**
 * Given the desired field key and a timestep object, return the actual key
 * that exists on the timestep. This handles cases where the resolved field
 * key doesn't match any property on the data (e.g. stale alias mapping).
 */
function findBestFieldKey(desired: FieldKey, timestep: Record<string, unknown>): FieldKey | null {
  // Try the desired key first
  if (timestep[desired] != null) return desired;
  // Try resolving through alias (in case desired is a mesh-style name)
  const aliased = FIELD_ALIAS[desired];
  if (aliased && timestep[aliased] != null) return aliased;
  // Fallback: return the first available probe field key
  for (const k of FIELD_KEYS) {
    if (timestep[k] != null) return k;
  }
  return null;
}

/* ─── Viridis colormap (dark purple → teal → yellow) ────────────────── */

function viridisColor(t: number): string {
  // Attempt a more faithful viridis: dark indigo at 0, teal mid, yellow at 1
  const c = Math.max(0, Math.min(1, t));

  const r = Math.round(
    255 *
      Math.min(
        1,
        Math.max(0, 0.267 + 0.004 * c + 1.724 * c * c - 0.995 * c * c * c),
      ),
  );
  const g = Math.round(
    255 *
      Math.min(
        1,
        Math.max(0, 0.004 + 1.414 * c - 0.474 * c * c + 0.056 * c * c * c),
      ),
  );
  const b = Math.round(
    255 *
      Math.min(
        1,
        Math.max(0, 0.329 + 1.009 * c - 2.894 * c * c + 1.558 * c * c * c),
      ),
  );

  return `rgb(${r},${g},${b})`;
}

/* ─── Helpers ───────────────────────────────────────────────────────── */

function formatScientific(value: number): string {
  if (value === 0) return '0';
  return value.toExponential(2);
}

function selectTimestepIndices(
  total: number,
  currentStepIndex: number,
  maxCurves: number,
): number[] {
  if (total <= 1) return [0];
  if (total <= maxCurves) {
    return Array.from({ length: total }, (_, i) => i);
  }

  // Evenly spread indices across all timesteps, always include first, last, and current
  const indices = new Set<number>();
  indices.add(0);
  indices.add(total - 1);
  indices.add(Math.min(currentStepIndex, total - 1));

  // Fill remaining slots with evenly spaced indices
  const remaining = maxCurves - 3; // subtract first, last, current
  for (let i = 0; i < remaining; i++) {
    const frac = (i + 1) / (remaining + 1);
    const idx = Math.round(frac * (total - 1));
    indices.add(idx);
  }

  return Array.from(indices).sort((a, b) => a - b);
}

function getFieldLabel(field: FieldKey): string {
  const tab = FIELD_TABS.find((f) => f.key === field);
  if (!tab) return '';
  return `${tab.label} (${tab.unit})`;
}

/* ─── Glow filter as inline SVG def ─────────────────────────────────── */

const GlowFilter = () => (
  <defs>
    <filter id="probe-glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="3" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
);

/* ─── Custom tooltip ────────────────────────────────────────────────── */

function ChartTooltip({ active, payload, label, probeData }: any) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div
      style={{
        background: 'var(--bg-elevated, #1a1a2e)',
        border: '1px solid var(--border-subtle, #2a2a3e)',
        borderRadius: 6,
        padding: '8px 10px',
        fontFamily: 'var(--font-mono, monospace)',
        fontSize: 10,
        color: 'var(--text-primary, #e0e0e0)',
        boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
        lineHeight: 1.6,
      }}
    >
      <div
        style={{
          color: 'var(--text-tertiary, #666)',
          marginBottom: 4,
          fontSize: 9,
          letterSpacing: '0.02em',
        }}
      >
        Z = {formatScientific(label)} m
      </div>
      {payload.map((entry: any) => {
        const stepIdx = parseInt(entry.dataKey.replace('step_', ''), 10);
        const ts = probeData?.timesteps?.[stepIdx];
        const timeLabel = ts ? `t=${ts.time.toFixed(4)}s` : entry.dataKey;
        return (
          <div
            key={entry.dataKey}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: entry.color,
                flexShrink: 0,
              }}
            />
            <span style={{ color: 'var(--text-tertiary, #888)' }}>
              {timeLabel}
            </span>
            <span style={{ marginLeft: 'auto', paddingLeft: 12 }}>
              {formatScientific(entry.value)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Main component ────────────────────────────────────────────────── */

export function ProbeLineChart(props: ProbeLineChartProps) {
  const {
    probeData: rawProbeData,
    activeProbeId,
    field,
    activeField: activeFieldProp,
    currentStepIndex,
    onFieldChange: onFieldChangeProp,
  } = props;

  /* Resolve probe from array or single object */
  const resolvedProbe: ProbeLine | null = useMemo(() => {
    if (!rawProbeData) return null;
    if (Array.isArray(rawProbeData)) {
      if (rawProbeData.length === 0) return null;
      if (activeProbeId) {
        const found = rawProbeData.find(
          (p: any) =>
            (p.id ?? p.label) === activeProbeId || p.id === activeProbeId,
        );
        return found ?? rawProbeData[0];
      }
      return rawProbeData[0];
    }
    return rawProbeData as ProbeLine;
  }, [rawProbeData, activeProbeId]);

  /* Field state — the probe chart ALWAYS owns its own field state.
     Props are used only to initialise / sync, but we never fall through
     to a mesh-style key like "displacement" that doesn't exist on probe data. */
  const [internalField, setInternalField] = useState<FieldKey>(() => {
    // Initialise from prop if provided, resolving mesh aliases
    return resolveFieldKey(activeFieldProp) ?? resolveFieldKey(field) ?? 'displacement_z';
  });

  // If a parent passes a controlled field, resolve it through the alias map.
  // This ensures "displacement" becomes "displacement_z", etc.
  const activeField: FieldKey =
    (activeFieldProp != null ? resolveFieldKey(activeFieldProp) : undefined) ?? internalField;

  const onFieldChange = useCallback((f: FieldKey) => {
    setInternalField(f);
    onFieldChangeProp?.(f);
  }, [onFieldChangeProp]);

  const probeData = resolvedProbe;

  /* Build chart data */
  const { chartData, selectedIndices, colors } = useMemo(() => {
    if (
      !probeData ||
      !probeData.timesteps ||
      probeData.timesteps.length === 0
    ) {
      return {
        chartData: [],
        selectedIndices: [] as number[],
        colors: {} as Record<string, string>,
      };
    }

    const indices = selectTimestepIndices(
      probeData.timesteps.length,
      currentStepIndex,
      12,
    );

    const totalSteps = probeData.timesteps.length;
    const colorMap: Record<string, string> = {};
    indices.forEach((idx) => {
      const t = totalSteps > 1 ? idx / (totalSteps - 1) : 0;
      colorMap[`step_${idx}`] = viridisColor(t);
    });

    // Resolve the actual field key that exists on the probe timestep data.
    // This protects against mesh-style names ("displacement") that don't
    // exist as keys on the probe timestep objects.
    const sampleTs = probeData.timesteps[0] as Record<string, unknown> | undefined;
    const resolvedKey: FieldKey | null = sampleTs
      ? findBestFieldKey(activeField, sampleTs)
      : activeField;

    const data = probeData.positions.map((pos: number, posIdx: number) => {
      const point: Record<string, number> = { position: pos };
      indices.forEach((stepIdx) => {
        const ts = probeData.timesteps[stepIdx] as Record<string, unknown> | undefined;
        const fieldArr = resolvedKey && ts ? (ts[resolvedKey] as number[] | undefined) : undefined;
        if (fieldArr) {
          point[`step_${stepIdx}`] = fieldArr[posIdx];
        }
      });
      return point;
    });

    return { chartData: data, selectedIndices: indices, colors: colorMap };
  }, [probeData, activeField, currentStepIndex]);

  /* ── Empty state ─────────────────────────────────────────────────── */
  if (!probeData) {
    return (
      <div
        style={{
          width: '100%',
          minHeight: 250,
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-tertiary, #555)',
          fontFamily: 'var(--font-mono, monospace)',
          fontSize: 12,
          letterSpacing: '0.03em',
        }}
      >
        No probe data available
      </div>
    );
  }

  /* ── Render ───────────────────────────────────────────────────────── */
  return (
    <div
      style={{
        width: '100%',
        minHeight: 250,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* ── Segmented pill tabs ─────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          gap: 2,
          padding: '8px 12px',
          background: 'var(--bg-elevated, #141420)',
          borderRadius: 6,
          margin: '8px 12px 0',
          width: 'fit-content',
        }}
      >
        {FIELD_TABS.map((tab) => {
          const isActive = activeField === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => onFieldChange(tab.key)}
              style={{
                padding: '5px 14px',
                fontSize: 11,
                fontFamily: 'var(--font-mono, monospace)',
                fontWeight: isActive ? 600 : 400,
                color: isActive
                  ? 'var(--text-primary, #e0e0e0)'
                  : 'var(--text-tertiary, #666)',
                background: isActive
                  ? 'var(--bg-active, #252540)'
                  : 'transparent',
                border: 'none',
                borderRadius: 6,
                cursor: 'pointer',
                transition: 'all 150ms ease',
                lineHeight: 1.4,
                letterSpacing: '0.01em',
              }}
              onMouseEnter={(e) => {
                if (!isActive) {
                  (e.currentTarget as HTMLButtonElement).style.color =
                    'var(--text-secondary, #aaa)';
                }
              }}
              onMouseLeave={(e) => {
                if (!isActive) {
                  (e.currentTarget as HTMLButtonElement).style.color =
                    'var(--text-tertiary, #666)';
                }
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ── Chart ───────────────────────────────────────────────────── */}
      <div style={{ flex: 1, minHeight: 0, padding: '8px 4px 0 0' }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={chartData}
            margin={{ top: 16, right: 20, bottom: 28, left: 20 }}
          >
            <GlowFilter />

            <CartesianGrid
              strokeDasharray="4 4"
              stroke="var(--border-subtle, #1e1e2e)"
              horizontal
              vertical
            />

            <XAxis
              dataKey="position"
              type="number"
              domain={['dataMin', 'dataMax']}
              tickFormatter={(v: number) => formatScientific(v)}
              label={{
                value: 'Position Z (m)',
                position: 'insideBottom',
                offset: -14,
                style: {
                  fontFamily: 'var(--font-mono, monospace)',
                  fontSize: 10,
                  fill: 'var(--text-tertiary, #666)',
                },
              }}
              tick={{
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 10,
                fill: 'var(--text-tertiary, #666)',
              }}
              stroke="var(--border-subtle, #1e1e2e)"
              tickLine={{ stroke: 'var(--border-subtle, #1e1e2e)' }}
            />

            <YAxis
              tickFormatter={(v: number) => formatScientific(v)}
              label={{
                value: getFieldLabel(activeField),
                angle: -90,
                position: 'insideLeft',
                offset: 4,
                style: {
                  fontFamily: 'var(--font-mono, monospace)',
                  fontSize: 10,
                  fill: 'var(--text-tertiary, #666)',
                  textAnchor: 'middle',
                },
              }}
              tick={{
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 10,
                fill: 'var(--text-tertiary, #666)',
              }}
              stroke="var(--border-subtle, #1e1e2e)"
              tickLine={{ stroke: 'var(--border-subtle, #1e1e2e)' }}
              width={72}
            />

            <Tooltip
              content={<ChartTooltip probeData={probeData} />}
              cursor={{
                stroke: 'var(--text-tertiary, #555)',
                strokeDasharray: '4 4',
                strokeWidth: 1,
              }}
            />

            {selectedIndices.map((stepIdx) => {
              const isCurrent = stepIdx === currentStepIndex;
              return (
                <Line
                  key={`step_${stepIdx}`}
                  type="monotone"
                  dataKey={`step_${stepIdx}`}
                  stroke={colors[`step_${stepIdx}`]}
                  strokeWidth={isCurrent ? 3 : 1.5}
                  strokeOpacity={isCurrent ? 1 : 0.75}
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                  filter={isCurrent ? 'url(#probe-glow)' : undefined}
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* ── Legend ───────────────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '3px 10px',
          padding: '6px 12px 10px',
          fontFamily: 'var(--font-mono, monospace)',
          fontSize: 10,
          color: 'var(--text-tertiary, #666)',
          justifyContent: 'flex-end',
        }}
      >
        {selectedIndices.map((stepIdx) => {
          const ts = probeData.timesteps[stepIdx];
          if (!ts) return null;
          const isCurrent = stepIdx === currentStepIndex;
          return (
            <span
              key={stepIdx}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                opacity: isCurrent ? 1 : 0.6,
                fontWeight: isCurrent ? 600 : 400,
              }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: colors[`step_${stepIdx}`],
                  display: 'inline-block',
                  flexShrink: 0,
                  boxShadow: isCurrent
                    ? `0 0 6px ${colors[`step_${stepIdx}`]}`
                    : 'none',
                }}
              />
              t={ts.time.toFixed(4)}s
            </span>
          );
        })}
      </div>
      {/* ══════════════════════════════════════════════════════════════════
          SECOND CHART: Rate of Change (dField/dt) — Convergence Monitor
          Shows when variables stop changing (derivative → 0)
          ══════════════════════════════════════════════════════════════════ */}
      {probeData && probeData.timesteps && probeData.timesteps.length > 2 && (
        <>
          <div style={{
            borderTop: '1px solid var(--border-subtle, #1e1e2e)',
            margin: '4px 12px 0',
          }} />
          <div style={{
            padding: '8px 12px 2px',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--text-primary, #f5f5f7)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}>
            <span style={{ fontSize: 14 }}>📉</span>
            Taxa de Variação (convergência)
          </div>
          <div style={{
            padding: '0 12px 4px',
            fontSize: 10,
            color: 'var(--text-secondary, #c8c8d4)',
            lineHeight: 1.4,
          }}>
            Norma L2 da derivada temporal de cada campo no eixo central.
            Quando as curvas se aproximam de zero, a simulação atingiu o estado estacionário.
          </div>
          <ConvergenceChart probeData={probeData} currentStepIndex={currentStepIndex} />
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   Convergence Chart — dField/dt over time
   ═══════════════════════════════════════════════════════════════════════════ */

function ConvergenceChart({
  probeData,
  currentStepIndex,
}: {
  probeData: ProbeLine;
  currentStepIndex: number;
}) {
  const convergenceData = useMemo(() => {
    const ts = probeData.timesteps;
    if (!ts || ts.length < 2) return [];

    const data: { time: number; step: number; displacement: number; pressure: number; vonMises: number }[] = [];

    for (let i = 1; i < ts.length; i++) {
      const dt = ts[i].time - ts[i - 1].time;
      if (dt <= 0) continue;

      // Compute L2 norm of the change rate for each field
      let sumDu2 = 0, sumDp2 = 0, sumDv2 = 0;
      const n = probeData.positions.length;

      for (let j = 0; j < n; j++) {
        const du = ((ts[i].displacement_z?.[j] ?? 0) - (ts[i - 1].displacement_z?.[j] ?? 0)) / dt;
        const dp = ((ts[i].pressure?.[j] ?? 0) - (ts[i - 1].pressure?.[j] ?? 0)) / dt;
        const dv = ((ts[i].von_mises?.[j] ?? 0) - (ts[i - 1].von_mises?.[j] ?? 0)) / dt;
        sumDu2 += du * du;
        sumDp2 += dp * dp;
        sumDv2 += dv * dv;
      }

      data.push({
        time: ts[i].time,
        step: i,
        displacement: Math.sqrt(sumDu2 / n),
        pressure: Math.sqrt(sumDp2 / n),
        vonMises: Math.sqrt(sumDv2 / n),
      });
    }

    // Normalize each field to 0-100% (relative to its max rate)
    const maxD = Math.max(...data.map(d => d.displacement), 1e-30);
    const maxP = Math.max(...data.map(d => d.pressure), 1e-30);
    const maxV = Math.max(...data.map(d => d.vonMises), 1e-30);

    return data.map(d => ({
      ...d,
      displacement: (d.displacement / maxD) * 100,
      pressure: (d.pressure / maxP) * 100,
      vonMises: (d.vonMises / maxV) * 100,
    }));
  }, [probeData]);

  // Find the stabilization point (~5% threshold)
  const stabilizationTime = useMemo(() => {
    const threshold = 5; // 5% of max rate
    let stabTime: number | null = null;
    for (let i = convergenceData.length - 1; i >= 0; i--) {
      if (convergenceData[i].displacement > threshold ||
          convergenceData[i].pressure > threshold ||
          convergenceData[i].vonMises > threshold) {
        stabTime = convergenceData[i + 1]?.time ?? convergenceData[i].time;
        break;
      }
    }
    return stabTime;
  }, [convergenceData]);

  if (convergenceData.length === 0) return null;

  return (
    <div style={{ height: 180, padding: '4px 4px 0 0' }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={convergenceData} margin={{ top: 8, right: 16, bottom: 28, left: 16 }}>
          <CartesianGrid
            strokeDasharray="4 4"
            stroke="var(--border-subtle, #1e1e2e)"
          />
          <XAxis
            dataKey="time"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(v: number) => `${v.toFixed(1)}s`}
            label={{
              value: 'Tempo (s)',
              position: 'insideBottom',
              offset: -14,
              style: { fontFamily: 'var(--font-mono)', fontSize: 10, fill: 'var(--text-tertiary)' },
            }}
            tick={{ fontFamily: 'var(--font-mono)', fontSize: 10, fill: 'var(--text-tertiary)' }}
            stroke="var(--border-subtle)"
          />
          <YAxis
            domain={[0, 105]}
            tickFormatter={(v: number) => `${v.toFixed(0)}%`}
            label={{
              value: 'Taxa de variação (%)',
              angle: -90,
              position: 'insideLeft',
              offset: 4,
              style: { fontFamily: 'var(--font-mono)', fontSize: 10, fill: 'var(--text-tertiary)', textAnchor: 'middle' },
            }}
            tick={{ fontFamily: 'var(--font-mono)', fontSize: 10, fill: 'var(--text-tertiary)' }}
            stroke="var(--border-subtle)"
            width={52}
          />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const d = payload[0]?.payload;
              return (
                <div style={{
                  background: 'var(--bg-elevated, #16161e)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 6,
                  padding: '8px 10px',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  boxShadow: 'var(--shadow-md)',
                }}>
                  <div style={{ color: 'var(--text-primary)', fontWeight: 600, marginBottom: 4 }}>
                    t = {d?.time?.toFixed(3)}s (step {d?.step})
                  </div>
                  <div style={{ color: '#5b5bd6' }}>Displacement: {d?.displacement?.toFixed(1)}%</div>
                  <div style={{ color: '#30a46c' }}>Pressure: {d?.pressure?.toFixed(1)}%</div>
                  <div style={{ color: '#f5a623' }}>Von Mises: {d?.vonMises?.toFixed(1)}%</div>
                </div>
              );
            }}
            cursor={{ stroke: 'var(--text-tertiary)', strokeDasharray: '4 4' }}
          />

          {/* 5% threshold line — stabilization point */}
          <Line
            type="monotone"
            dataKey={() => 5}
            stroke="var(--status-error, #e5484d)"
            strokeWidth={1}
            strokeDasharray="6 3"
            dot={false}
            isAnimationActive={false}
            name="5% threshold"
          />

          <Line type="monotone" dataKey="displacement" stroke="#5b5bd6" strokeWidth={2} dot={false} isAnimationActive={false} name="Displacement" />
          <Line type="monotone" dataKey="pressure" stroke="#30a46c" strokeWidth={2} dot={false} isAnimationActive={false} name="Pressure" />
          <Line type="monotone" dataKey="vonMises" stroke="#f5a623" strokeWidth={2} dot={false} isAnimationActive={false} name="Von Mises" />
        </LineChart>
      </ResponsiveContainer>

      {/* Stabilization annotation */}
      {stabilizationTime !== null && (
        <div style={{
          padding: '4px 12px 8px',
          fontSize: 10,
          fontFamily: 'var(--font-mono)',
          color: 'var(--status-success, #30a46c)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}>
          <span style={{ fontSize: 14 }}>✅</span>
          Estado estacionário atingido em t ≈ {stabilizationTime.toFixed(2)}s
          <span style={{ color: 'var(--text-tertiary)', marginLeft: 4 }}>
            (taxa &lt; 5% do máximo — simulação pode ser encurtada)
          </span>
        </div>
      )}
    </div>
  );
}

export default ProbeLineChart;
