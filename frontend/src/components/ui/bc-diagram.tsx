import { type SVGProps } from "react";

interface BcDiagramProps {
  loadMagnitude?: number;
  className?: string;
}

function BcDiagram({ loadMagnitude, className }: BcDiagramProps) {
  const magnitude: number =
    typeof loadMagnitude === "number" && Number.isFinite(loadMagnitude)
      ? loadMagnitude
      : 0;
  const normalized: number = Math.min(1, Math.max(0, magnitude / 1e7));
  const arrowLength: number = 14 + normalized * 12;
  const arrowStroke: number = 1.5 + normalized * 1;

  const columnLeft = 34;
  const columnRight = 86;
  const columnTop = 24;
  const columnBottom = 120;
  const arrowXs: readonly number[] = [46, 60, 74];
  const arrowBaseY: number = columnBottom + 32;
  const arrowTipY: number = arrowBaseY - arrowLength;

  const label: SVGProps<SVGTextElement> = {
    fontFamily: "var(--font-mono, monospace)",
    fontSize: 9,
    fill: "var(--text-tertiary, #8a8aa3)",
  };

  return (
    // 140 de largura, não 120: os rótulos começam em x=98 e vão até 125, e
    // no viewBox antigo "z = H" / "z = 0" / "p = 0" apareciam cortados em "z =".
    <svg
      viewBox="0 0 140 160"
      width={140}
      height={160}
      role="img"
      aria-label="Poroelastic column diagram: fixed top, roller sides, loaded and drained base"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <pattern
          id="bc-hatch"
          width={6}
          height={6}
          patternTransform="rotate(45)"
          patternUnits="userSpaceOnUse"
        >
          <line
            x1={0}
            y1={0}
            x2={0}
            y2={6}
            stroke="var(--status-error, #f87171)"
            strokeWidth={1.5}
          />
        </pattern>
      </defs>

      <rect
        x={columnLeft}
        y={columnTop}
        width={columnRight - columnLeft}
        height={columnBottom - columnTop}
        fill="var(--bg-viewport, #000000)"
        stroke="var(--border-subtle, #0e0e12)"
        strokeWidth={1}
        rx={2}
      />

      <rect
        x={columnLeft}
        y={columnTop - 8}
        width={columnRight - columnLeft}
        height={8}
        fill="url(#bc-hatch)"
      />
      <line
        x1={columnLeft - 2}
        y1={columnTop}
        x2={columnRight + 2}
        y2={columnTop}
        stroke="var(--status-error, #f87171)"
        strokeWidth={2}
      />

      {[0.25, 0.5, 0.75].map((f) => {
        const y = columnTop + (columnBottom - columnTop) * f;
        return (
          <g key={`roller-${f}`}>
            <circle
              cx={columnLeft - 4}
              cy={y}
              r={2.5}
              fill="none"
              stroke="var(--accent-primary, #2dd4bf)"
              strokeWidth={1.25}
            />
            <circle
              cx={columnRight + 4}
              cy={y}
              r={2.5}
              fill="none"
              stroke="var(--accent-primary, #2dd4bf)"
              strokeWidth={1.25}
            />
          </g>
        );
      })}
      <line
        x1={columnLeft - 7}
        y1={columnTop + 4}
        x2={columnLeft - 7}
        y2={columnBottom - 4}
        stroke="var(--accent-primary, #2dd4bf)"
        strokeWidth={1}
      />
      <line
        x1={columnRight + 7}
        y1={columnTop + 4}
        x2={columnRight + 7}
        y2={columnBottom - 4}
        stroke="var(--accent-primary, #2dd4bf)"
        strokeWidth={1}
      />

      <line
        x1={columnLeft}
        y1={columnBottom}
        x2={columnRight}
        y2={columnBottom}
        stroke="var(--accent-warm, #fbbf24)"
        strokeWidth={1.5}
      />
      {arrowXs.map((x) => (
        <g key={`drain-${x}`}>
          <line
            x1={x}
            y1={columnBottom + 3}
            x2={x}
            y2={columnBottom + 7}
            stroke="var(--accent-primary, #2dd4bf)"
            strokeWidth={1}
          />
        </g>
      ))}

      {arrowXs.map((x) => (
        <g key={`load-${x}`}>
          <line
            x1={x}
            y1={arrowBaseY}
            x2={x}
            y2={arrowTipY}
            stroke="var(--accent-warm, #fbbf24)"
            strokeWidth={arrowStroke}
          />
          <path
            d={`M ${x - 3} ${arrowTipY + 5} L ${x} ${arrowTipY} L ${x + 3} ${arrowTipY + 5}`}
            fill="none"
            stroke="var(--accent-warm, #fbbf24)"
            strokeWidth={arrowStroke}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>
      ))}

      <text x={columnRight + 12} y={columnTop + 3} {...label}>
        z = H
      </text>
      <text x={columnRight + 12} y={columnBottom + 3} {...label}>
        z = 0
      </text>
      <text x={columnRight + 12} y={columnBottom + 14} {...label}>
        p = 0
      </text>
    </svg>
  );
}

export { BcDiagram };
export type { BcDiagramProps };
