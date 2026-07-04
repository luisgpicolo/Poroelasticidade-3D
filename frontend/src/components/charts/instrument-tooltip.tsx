"use client";

import type { ReactElement } from "react";

/**
 * Tooltip "instrumento" único para todos os gráficos Recharts.
 * Uso: <Tooltip content={<InstrumentTooltip />} cursor={crosshairCursor} />
 * (cursores em ./theme — crosshairCursor para Line/Scatter, barCursor para Bar).
 * O Recharts injeta active/payload/label via cloneElement.
 */

export interface InstrumentTooltipEntry {
  name?: string | number;
  value?: number | string;
  color?: string;
  unit?: string | number;
  dataKey?: string | number;
}

export interface InstrumentTooltipProps {
  active?: boolean;
  payload?: InstrumentTooltipEntry[];
  label?: string | number;
  /** Formata o rótulo do eixo (ex.: tempo em s). */
  labelFormatter?: (label: string | number) => string;
  /** Formata o valor numérico de cada série (ex.: Pa em notação científica). */
  valueFormatter?: (value: number, entry: InstrumentTooltipEntry) => string;
}

function defaultValueFormat(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1e5 || abs < 1e-3) return value.toExponential(3);
  const text = value.toFixed(4);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

function formatEntryValue(
  entry: InstrumentTooltipEntry,
  valueFormatter?: (value: number, entry: InstrumentTooltipEntry) => string,
): string {
  if (typeof entry.value === "number") {
    return valueFormatter
      ? valueFormatter(entry.value, entry)
      : defaultValueFormat(entry.value);
  }
  return entry.value ?? "—";
}

export function InstrumentTooltip({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
}: InstrumentTooltipProps): ReactElement | null {
  if (!active || !payload?.length) return null;
  const entries = payload.filter((p) => p.value !== undefined && p.value !== null);
  if (!entries.length) return null;
  return (
    <div
      style={{
        backgroundColor: "var(--bg-elevated, #0a0a0c)",
        border: "1px solid var(--border-default, #161620)",
        borderRadius: "var(--radius-sm, 4px)",
        padding: "8px 10px",
        fontFamily: "var(--font-mono)",
        fontSize: 11,
        lineHeight: 1.5,
        minWidth: 120,
        boxShadow: "var(--shadow-md, 0 4px 16px rgba(0, 0, 0, 0.7))",
      }}
    >
      {label !== undefined && label !== null && label !== "" && (
        <div
          style={{
            color: "var(--text-tertiary, #707088)",
            textTransform: "uppercase",
            letterSpacing: "0.06em",
            fontSize: 10,
            marginBottom: 6,
          }}
        >
          {labelFormatter ? labelFormatter(label) : String(label)}
        </div>
      )}
      {entries.map((p, i) => (
        <div
          key={`${String(p.dataKey ?? p.name ?? i)}-${i}`}
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 16,
          }}
        >
          <span style={{ color: "var(--text-secondary, #b0b0c0)" }}>
            {p.name !== undefined ? String(p.name) : "—"}
          </span>
          <span
            style={{
              color: p.color || "var(--text-primary, #f0f0f2)",
              textAlign: "right",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {formatEntryValue(p, valueFormatter)}
            {p.unit !== undefined && p.unit !== "" && (
              <span
                style={{
                  color: "var(--text-tertiary, #707088)",
                  marginLeft: 4,
                  fontSize: 10,
                }}
              >
                {String(p.unit)}
              </span>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
