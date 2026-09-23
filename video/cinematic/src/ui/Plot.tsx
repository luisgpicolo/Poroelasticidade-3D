import React from "react";
import { color, font } from "../theme";

/** Escala 1-D: domínio de dados → pixels do SVG. */
export type Scale = ((v: number) => number) & { d0: number; d1: number; r0: number; r1: number };

export const linScale = (d0: number, d1: number, r0: number, r1: number): Scale => {
  const f = ((v: number) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0)) as Scale;
  f.d0 = d0;
  f.d1 = d1;
  f.r0 = r0;
  f.r1 = r1;
  return f;
};

export const logScale = (d0: number, d1: number, r0: number, r1: number): Scale => {
  const l0 = Math.log10(d0);
  const l1 = Math.log10(d1);
  const f = ((v: number) => r0 + ((Math.log10(v) - l0) / (l1 - l0)) * (r1 - r0)) as Scale;
  f.d0 = d0;
  f.d1 = d1;
  f.r0 = r0;
  f.r1 = r1;
  return f;
};

/** Caminho SVG a partir de séries paralelas; pontos não finitos quebram a linha (NaN do dado). */
export const line = (xs: number[], ys: number[], sx: Scale, sy: Scale): string => {
  let d = "";
  let pen = false;
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    const x = xs[i];
    const y = ys[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${sx(x).toFixed(2)} ${sy(y).toFixed(2)}`;
    pen = true;
  }
  return d;
};

const SUP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "-": "⁻",
};

/** Rótulo de década em potência de 10 com expoente sobrescrito: pow10(-15) → "10⁻¹⁵". */
export const pow10 = (e: number): string =>
  `10${String(Math.round(e))
    .split("")
    .map((c) => SUP[c] ?? c)
    .join("")}`;

/** Filtro de bloom discreto (opacidade do glow controlada pelo stroke). */
export const GlowDefs: React.FC<{ id: string; std?: number }> = ({ id, std = 6 }) => (
  <defs>
    <filter id={id} x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation={std} result="b" />
      <feMerge>
        <feMergeNode in="b" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
);

/** Grade da área de plotagem (linhas em #18181b) + moldura fraca. */
export const Grid: React.FC<{
  sx: Scale;
  sy: Scale;
  xs: number[];
  ys: number[];
  opacity?: number;
}> = ({ sx, sy, xs, ys, opacity = 1 }) => (
  <g opacity={opacity}>
    {xs.map((v) => (
      <line key={`gx${v}`} x1={sx(v)} x2={sx(v)} y1={sy.r0} y2={sy.r1} stroke={color.grid} strokeWidth={1.5} />
    ))}
    {ys.map((v) => (
      <line key={`gy${v}`} x1={sx.r0} x2={sx.r1} y1={sy(v)} y2={sy(v)} stroke={color.grid} strokeWidth={1.5} />
    ))}
    <rect
      x={Math.min(sx.r0, sx.r1)}
      y={Math.min(sy.r0, sy.r1)}
      width={Math.abs(sx.r1 - sx.r0)}
      height={Math.abs(sy.r1 - sy.r0)}
      fill="none"
      stroke={color.border}
      strokeWidth={1.5}
    />
  </g>
);

export type Tick = { v: number; label: string };

export const AxisX: React.FC<{
  sx: Scale;
  y: number;
  ticks: Tick[];
  label?: string;
  size?: number;
  opacity?: number;
}> = ({ sx, y, ticks, label, size = 22, opacity = 1 }) => (
  <g opacity={opacity}>
    <line x1={sx.r0} x2={sx.r1} y1={y} y2={y} stroke={color.border} strokeWidth={2} />
    {ticks.map((t) => (
      <g key={`tx${t.v}`}>
        <line x1={sx(t.v)} x2={sx(t.v)} y1={y} y2={y + 9} stroke={color.border} strokeWidth={2} />
        <text
          x={sx(t.v)}
          y={y + 12 + size}
          fill={color.textDim}
          fontFamily={font.mono}
          fontSize={size}
          textAnchor="middle"
        >
          {t.label}
        </text>
      </g>
    ))}
    {label ? (
      <text
        x={(sx.r0 + sx.r1) / 2}
        y={y + 26 + size * 2}
        fill={color.textDim}
        fontFamily={font.mono}
        fontSize={size}
        textAnchor="middle"
      >
        {label}
      </text>
    ) : null}
  </g>
);

export const AxisY: React.FC<{
  sy: Scale;
  x: number;
  ticks: Tick[];
  label?: string;
  size?: number;
  opacity?: number;
}> = ({ sy, x, ticks, label, size = 22, opacity = 1 }) => (
  <g opacity={opacity}>
    <line x1={x} x2={x} y1={sy.r0} y2={sy.r1} stroke={color.border} strokeWidth={2} />
    {ticks.map((t) => (
      <g key={`ty${t.v}`}>
        <line x1={x - 9} x2={x} y1={sy(t.v)} y2={sy(t.v)} stroke={color.border} strokeWidth={2} />
        <text
          x={x - 16}
          y={sy(t.v) + size * 0.36}
          fill={color.textDim}
          fontFamily={font.mono}
          fontSize={size}
          textAnchor="end"
        >
          {t.label}
        </text>
      </g>
    ))}
    {label ? (
      <text
        x={x}
        y={Math.min(sy.r0, sy.r1) - 24}
        fill={color.textDim}
        fontFamily={font.mono}
        fontSize={size}
        textAnchor="start"
      >
        {label}
      </text>
    ) : null}
  </g>
);

/**
 * Curva com escrita progressiva: `pathLength={1}` normaliza o traço, então
 * `strokeDasharray = "<progresso> 1"` revela a curva sem medir o DOM.
 */
export const DrawPath: React.FC<{
  d: string;
  stroke: string;
  progress: number;
  width?: number;
  opacity?: number;
  filter?: string;
  cap?: "butt" | "round";
}> = ({ d, stroke, progress, width = 4, opacity = 1, filter, cap = "round" }) => {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0) return null;
  return (
    <path
      d={d}
      fill="none"
      stroke={stroke}
      strokeWidth={width}
      strokeLinecap={cap}
      strokeLinejoin="round"
      opacity={opacity}
      filter={filter}
      pathLength={1}
      strokeDasharray={`${p} 1`}
    />
  );
};

/** Revelação por corte (para linhas tracejadas, onde o dasharray já é o traço). */
export const Reveal: React.FC<{
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  progress: number;
  axis?: "x" | "y";
  children: React.ReactNode;
}> = ({ id, x, y, w, h, progress, axis = "x", children }) => {
  const p = Math.max(0, Math.min(1, progress));
  return (
    <>
      <defs>
        <clipPath id={id}>
          <rect x={x} y={y} width={axis === "x" ? w * p : w} height={axis === "y" ? h * p : h} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>{children}</g>
    </>
  );
};

/** Ponto de série (aparece com pequeno overshoot de raio). */
export const Dot: React.FC<{
  cx: number;
  cy: number;
  r: number;
  fill: string;
  t: number;
  stroke?: string;
  filter?: string;
}> = ({ cx, cy, r, fill, t, stroke = color.bg, filter }) => {
  const k = Math.max(0, Math.min(1, t));
  if (k <= 0) return null;
  const rr = r * (1 + 0.28 * Math.sin(Math.PI * k)) * k;
  return <circle cx={cx} cy={cy} r={rr} fill={fill} stroke={stroke} strokeWidth={2} filter={filter} />;
};
