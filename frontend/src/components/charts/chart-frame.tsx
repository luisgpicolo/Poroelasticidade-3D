"use client";

import type { ReactElement, ReactNode } from "react";

/**
 * Moldura padrão de gráfico: header com título + unidade e revelação
 * da esquerda para a direita na primeira montagem (classe .chart-reveal,
 * desativada sob prefers-reduced-motion).
 */

export interface ChartFrameProps {
  title: string;
  /** Unidade da grandeza plotada, exibida em mono à direita (ex.: "Pa", "s", "—"). */
  unit?: string;
  children: ReactNode;
}

export function ChartFrame({
  title,
  unit,
  children,
}: ChartFrameProps): ReactElement {
  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 12,
        }}
      >
        <h3
          style={{
            fontSize: 13,
            fontWeight: 600,
            fontFamily: "var(--font-sans)",
            color: "var(--text-primary, #f0f0f2)",
            margin: 0,
          }}
        >
          {title}
        </h3>
        {unit !== undefined && unit !== "" && (
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              color: "var(--text-tertiary, #707088)",
              whiteSpace: "nowrap",
            }}
          >
            {unit}
          </span>
        )}
      </div>
      <div className="chart-reveal">{children}</div>

      {/* Keyframe — injetado uma vez, inofensivo se duplicado */}
      <style>{`
        @keyframes chart-reveal {
          from {
            clip-path: inset(0 100% 0 0);
          }
          to {
            clip-path: inset(0 0 0 0);
          }
        }
        .chart-reveal {
          animation: chart-reveal 500ms var(--ease-out-instrument, cubic-bezier(0.22, 1, 0.36, 1)) both;
        }
        @media (prefers-reduced-motion: reduce) {
          .chart-reveal {
            animation: none;
          }
        }
      `}</style>
    </div>
  );
}
