/**
 * Tema "instrumento" compartilhado para os gráficos Recharts.
 * Fonte única de cores de série, grid, ticks e cursores (ver DESIGN.md §2/§4).
 */

/** Cores de série — máximo 5 séries por gráfico, sempre nesta ordem. */
export const SERIES = [
  "#2dd4bf", // teal — série primária (--accent-primary)
  "#fbbf24", // âmbar (--accent-warm)
  "#22d3ee", // ciano (--status-running)
  "#5eead4", // teal claro (--accent-hover)
  "#f87171", // vermelho — série negativa (--status-error)
] as const;

export type SeriesColor = (typeof SERIES)[number];

/** Cor da série pelo índice (cíclico, seguro para índice negativo). */
export function seriesColor(index: number): SeriesColor {
  const n = SERIES.length;
  return SERIES[((index % n) + n) % n];
}

export interface InstrumentGridProps {
  stroke: string;
  vertical: boolean;
}

/** Grid sólido quase invisível, só horizontal — espalhar em <CartesianGrid {...gridProps} />. */
export const gridProps: InstrumentGridProps = {
  stroke: "rgba(255, 255, 255, 0.05)",
  vertical: false,
};

export interface InstrumentAxisTickStyle {
  fill: string;
  fontSize: number;
  fontFamily: string;
}

/** Tick de eixo em mono 10px — passar como tick={axisTick} em XAxis/YAxis. */
export const axisTick: InstrumentAxisTickStyle = {
  fill: "var(--text-tertiary)",
  fontSize: 10,
  fontFamily: "var(--font-mono)",
};

export interface InstrumentAxisProps {
  axisLine: false;
  tickLine: false;
  tick: InstrumentAxisTickStyle;
}

/** Eixo sem linha e sem tick line — espalhar em <XAxis {...axisProps} />. */
export const axisProps: InstrumentAxisProps = {
  axisLine: false,
  tickLine: false,
  tick: axisTick,
};

export interface CrosshairCursorProps {
  stroke: string;
  strokeDasharray: string;
  strokeWidth: number;
}

/** Crosshair para Line/Scatter — passar como cursor={crosshairCursor} no <Tooltip />. */
export const crosshairCursor: CrosshairCursorProps = {
  stroke: "var(--accent-primary)",
  strokeDasharray: "2 3",
  strokeWidth: 1,
};

export interface BarCursorProps {
  fill: string;
}

/** Cursor de coluna para Bar — passar como cursor={barCursor} no <Tooltip />. */
export const barCursor: BarCursorProps = {
  fill: "rgba(45, 212, 191, 0.05)",
};

function trimTrailingZeros(text: string): string {
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

/** Notação científica compacta para ticks: 1.5e7, -2e-3. */
export function formatSciTick(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  const [mantissa, expoente] = value.toExponential(1).split("e");
  return `${trimTrailingZeros(mantissa)}e${Number(expoente)}`;
}

/** Leitura decimal compacta para ticks; extremos caem em notação científica. */
export function formatCompactTick(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1e5 || abs < 1e-3) return formatSciTick(value);
  return trimTrailingZeros(value.toFixed(abs < 1 ? 3 : 1));
}

export interface InstrumentTickFormatters {
  pa: (value: number) => string;
  s: (value: number) => string;
  m: (value: number) => string;
}

/** Formatadores por unidade para tickFormatter — Pa em notação científica; s e m com sufixo. */
export const tickFormatters: InstrumentTickFormatters = {
  pa: (value: number): string => formatSciTick(value),
  s: (value: number): string => `${formatCompactTick(value)}s`,
  m: (value: number): string => `${formatCompactTick(value)}m`,
};
