/** Tokens visuais do vídeo — espelham frontend/DESIGN.md. Fonte única: não redefinir cores nas cenas. */
export const color = {
  bg: "#000000",
  teal: "#2dd4bf",
  amber: "#fbbf24",
  text: "#f4f4f5",
  textDim: "#a1a1aa",
  grid: "#18181b",
  border: "#27272a",
  series3: "#f472b6", // só séries de gráfico
  series4: "#e4e4e7", // só séries de gráfico
} as const;

export const font = {
  sans: "'Space Grotesk', 'DejaVu Sans', sans-serif",
  mono: "'JetBrains Mono', 'DejaVu Sans Mono', monospace",
} as const;

export const FPS = 30;
/** Duração total: 72 s. */
export const TOTAL_FRAMES = 72 * FPS;

export const fmt = {
  /** pt-BR: vírgula decimal, espaço fino de milhar. */
  num: (v: number, digits = 2) =>
    v
      .toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })
      .replace(/\./g, " "),
  int: (v: number) => Math.round(v).toLocaleString("pt-BR").replace(/\./g, " "),
};

/** Easing cúbico — assinatura de movimento do vídeo. Nunca linear. */
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
