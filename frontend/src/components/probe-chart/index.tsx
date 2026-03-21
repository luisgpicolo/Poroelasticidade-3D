'use client';

import React, { useState, useMemo } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

/** Shape of a single probe line returned by the API */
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

/**
 * Props accepted by ProbeLineChart.
 *
 * Two calling conventions are supported:
 *   1. Legacy single-probe: pass `probeData` as a single ProbeLine, plus
 *      `activeField` and `onFieldChange`.
 *   2. Multi-probe (used by the simulation viewer page): pass `probeData`
 *      as an array of ProbeLine, `activeProbeId`, and `field`.
 */
interface ProbeLineChartProps {
  probeData: ProbeLine | ProbeLine[] | null;
  /** For multi-probe mode: which probe is active */
  activeProbeId?: string | null;
  /** For multi-probe mode: field name */
  field?: string;
  /** Legacy single-probe mode */
  activeField?: 'displacement_z' | 'pressure' | 'von_mises';
  currentStepIndex: number;
  onFieldChange?: (field: 'displacement_z' | 'pressure' | 'von_mises') => void;
}

type FieldKey = 'displacement_z' | 'pressure' | 'von_mises';

const FIELD_TABS: { key: FieldKey; label: string; unit: string }[] = [
  { key: 'displacement_z', label: 'Displacement', unit: 'm' },
  { key: 'pressure', label: 'Pressure', unit: 'Pa' },
  { key: 'von_mises', label: 'Von Mises', unit: 'Pa' },
];

function viridisColor(t: number): string {
  const r = Math.round(255 * Math.min(1, Math.max(0, -0.33 + 1.88 * t - 0.62 * t * t)));
  const g = Math.round(255 * Math.min(1, Math.max(0, 0.0 + 1.34 * t - 0.40 * t * t)));
  const b = Math.round(255 * Math.min(1, Math.max(0, 0.42 + 0.68 * t - 1.65 * t * t)));
  return `rgb(${r},${g},${b})`;
}

function formatScientific(value: number): string {
  if (value === 0) return '0';
  return value.toExponential(2);
}

/**
 * Select up to maxCurves indices from total using logarithmic spacing,
 * always including the first, last, and currentStepIndex.
 */
function selectTimestepIndices(
  total: number,
  currentStepIndex: number,
  maxCurves: number,
): number[] {
  if (total <= maxCurves) {
    return Array.from({ length: total }, (_, i) => i);
  }

  const indices = new Set<number>();
  indices.add(0);
  indices.add(total - 1);
  indices.add(Math.min(currentStepIndex, total - 1));

  const remaining = maxCurves - indices.size;
  if (remaining > 0) {
    for (let i = 0; i < remaining; i++) {
      const t = (i + 1) / (remaining + 1);
      const logIdx = Math.round(Math.pow(t, 1.5) * (total - 1));
      indices.add(Math.min(logIdx, total - 1));
    }
  }

  return Array.from(indices).sort((a, b) => a - b);
}

function getFieldLabel(field: FieldKey): string {
  const tab = FIELD_TABS.find((f) => f.key === field);
  if (!tab) return '';
  return `${tab.label} (${tab.unit})`;
}

export function ProbeLineChart(props: ProbeLineChartProps) {
  const {
    probeData: rawProbeData,
    activeProbeId,
    field,
    activeField: activeFieldProp,
    currentStepIndex,
    onFieldChange: onFieldChangeProp,
  } = props;

  // Resolve the active probe from array or single-probe mode
  const resolvedProbe: ProbeLine | null = useMemo(() => {
    if (!rawProbeData) return null;
    if (Array.isArray(rawProbeData)) {
      if (rawProbeData.length === 0) return null;
      if (activeProbeId) {
        const found = rawProbeData.find(
          (p) => (p.id ?? p.label) === activeProbeId || p.id === activeProbeId,
        );
        return found ?? rawProbeData[0];
      }
      return rawProbeData[0];
    }
    return rawProbeData;
  }, [rawProbeData, activeProbeId]);

  // Internal field state for when the parent doesn't control it
  const [internalField, setInternalField] = useState<FieldKey>('displacement_z');
  const activeField: FieldKey =
    (activeFieldProp as FieldKey) ?? (field as FieldKey) ?? internalField;
  const onFieldChange = onFieldChangeProp ?? setInternalField;

  const probeData = resolvedProbe;

  const { chartData, selectedIndices, colors } = useMemo(() => {
    if (!probeData || !probeData.timesteps || probeData.timesteps.length === 0) {
      return { chartData: [], selectedIndices: [] as number[], colors: {} as Record<string, string> };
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

    const data = probeData.positions.map((pos, posIdx) => {
      const point: Record<string, number> = { position: pos };
      indices.forEach((stepIdx) => {
        const ts = probeData.timesteps[stepIdx];
        if (ts) {
          point[`step_${stepIdx}`] = ts[activeField][posIdx];
        }
      });
      return point;
    });

    return { chartData: data, selectedIndices: indices, colors: colorMap };
  }, [probeData, activeField, currentStepIndex]);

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
          fontSize: 13,
          background: 'var(--bg-viewport, #0d0d12)',
        }}
      >
        No probe data selected
      </div>
    );
  }

  return (
    <div
      style={{
        width: '100%',
        minHeight: 250,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--bg-viewport, #0d0d12)',
        borderRadius: 6,
        overflow: 'hidden',
      }}
    >
      {/* Field tabs */}
      <div
        style={{
          display: 'flex',
          gap: 0,
          padding: '8px 12px 0',
          borderBottom: '1px solid var(--border-subtle, #1e1e2e)',
        }}
      >
        {FIELD_TABS.map((tab) => {
          const isActive = activeField === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => onFieldChange(tab.key)}
              style={{
                padding: '6px 14px',
                fontSize: 12,
                fontFamily: 'var(--font-mono, monospace)',
                fontWeight: isActive ? 600 : 400,
                color: isActive
                  ? 'var(--text-accent, #7c8aff)'
                  : 'var(--text-tertiary, #666)',
                background: isActive
                  ? 'var(--bg-elevated, #1a1a2e)'
                  : 'transparent',
                border: 'none',
                borderBottom: isActive
                  ? '2px solid var(--text-accent, #7c8aff)'
                  : '2px solid transparent',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                borderRadius: '4px 4px 0 0',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Chart area */}
      <div style={{ flex: 1, minHeight: 0, padding: '8px 4px 4px 0' }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={chartData}
            margin={{ top: 12, right: 16, bottom: 24, left: 16 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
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
                offset: -12,
                style: {
                  fontFamily: 'var(--font-mono, monospace)',
                  fontSize: 11,
                  fill: 'var(--text-tertiary, #666)',
                },
              }}
              tick={{
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 11,
                fill: 'var(--text-tertiary, #666)',
              }}
              stroke="var(--border-subtle, #1e1e2e)"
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
                  fontSize: 11,
                  fill: 'var(--text-tertiary, #666)',
                  textAnchor: 'middle',
                },
              }}
              tick={{
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 11,
                fill: 'var(--text-tertiary, #666)',
              }}
              stroke="var(--border-subtle, #1e1e2e)"
              width={72}
            />
            <Tooltip
              contentStyle={{
                background: 'var(--bg-elevated, #1a1a2e)',
                border: '1px solid var(--border-default, #2a2a3e)',
                borderRadius: 4,
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 11,
                color: 'var(--text-primary, #e0e0e0)',
              }}
              labelFormatter={(label: number) => `Position Z: ${formatScientific(label)} m`}
              formatter={(value: number, name: string) => {
                const stepIdx = parseInt(name.replace('step_', ''), 10);
                const ts = probeData.timesteps[stepIdx];
                const timeLabel = ts ? `t=${ts.time.toFixed(4)}s` : name;
                return [formatScientific(value), timeLabel];
              }}
              cursor={{
                stroke: 'var(--text-tertiary, #666)',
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
                  strokeOpacity={isCurrent ? 1 : 0.5}
                  dot={false}
                  activeDot={isCurrent ? { r: 4, strokeWidth: 0 } : false}
                  isAnimationActive={false}
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Legend */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '4px 12px',
          padding: '4px 12px 8px',
          fontFamily: 'var(--font-mono, monospace)',
          fontSize: 10,
          color: 'var(--text-tertiary, #666)',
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
                opacity: isCurrent ? 1 : 0.7,
                fontWeight: isCurrent ? 600 : 400,
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: colors[`step_${stepIdx}`],
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
              t={ts.time.toFixed(4)}s
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default ProbeLineChart;
