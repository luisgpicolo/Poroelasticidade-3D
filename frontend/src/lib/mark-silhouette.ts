/* GERADO por scripts/gerar-marca.mjs — não editar à mão.
 *
 * A marca do Poro3D é a silhueta real do campo de Volve: o contorno do
 * lobo principal da máscara de células ativas de
 * `src/lib/reservoir-grids/volve.json` (46×50, 931 células ativas =
 * 40,5% — os mesmos 40,5% que o herói mostra em tela).
 *
 * Crédito do dado: Volve (Equinor Open Data Licence) — via Volve2OPM
 *
 * O gerador aplica abertura morfológica de raio 1 (mata apêndices de até
 * 2 células, que a 18 px não existem), pega o maior componente 4-conexo
 * (828 células), traça o contorno externo (56 vértices) e simplifica por
 * Ramer–Douglas–Peucker com ε = 0,9 célula.
 *
 * Regerar: `node scripts/gerar-marca.mjs`. Conferir: `--check`.
 */

/** Lado do viewBox quadrado em que a silhueta foi normalizada. */
export const MARK_VIEW = 24;

/** Deslocamento vertical entre as camadas da extrusão, em unidades de viewBox. */
export const MARK_DEPTH = 2.4;

/** Vértices da silhueta, já em coordenadas de viewBox. */
export const MARK_POINTS: ReadonlyArray<readonly [number, number]> = [
  [22.5, 9.86],
  [21.98, 9.86],
  [21.98, 11.44],
  [21.45, 11.44],
  [21.45, 13.01],
  [19.88, 16.16],
  [5.7, 16.69],
  [5.7, 15.64],
  [4.13, 15.64],
  [3.6, 14.59],
  [3.6, 11.96],
  [1.5, 7.76],
  [1.5, 5.66],
  [4.65, 4.09],
  [6.75, 4.09],
  [6.75, 3.56],
  [15.15, 2.51],
  [16.73, 5.66],
  [20.4, 5.66],
  [20.93, 7.24],
  [22.5, 8.29],
];

/** `d` do `<path>` da face de topo. As outras camadas são este mesmo `d`
 *  transladado — uma extrusão, não três desenhos diferentes. */
export const MARK_PATH = "M22.5 9.86L21.98 9.86L21.98 11.44L21.45 11.44L21.45 13.01L19.88 16.16L5.7 16.69L5.7 15.64L4.13 15.64L3.6 14.59L3.6 11.96L1.5 7.76L1.5 5.66L4.65 4.09L6.75 4.09L6.75 3.56L15.15 2.51L16.73 5.66L20.4 5.66L20.93 7.24L22.5 8.29Z";

/** Caixa ocupada pela face de topo dentro do viewBox. As camadas de baixo
 *  descem `MARK_DEPTH` e `2 × MARK_DEPTH`, então o bloco inteiro vai de
 *  `y` a `y + height + 2 × MARK_DEPTH`. */
export const MARK_BOUNDS = {
  x: 1.5,
  y: 2.51,
  width: 21,
  height: 14.18,
} as const;

/** Opacidade da camada de sombra (a mais profunda). A lateral vai opaca. */
export const MARK_SHADOW_OPACITY = 0.45;

/** Faixa do Turbo do degradê do topo: raso → profundo, a mesma direção que
 *  `components/hero/volve-geometry.ts` dá à profundidade do herói. O
 *  componente gera as paradas com `interpolateTurbo` sobre esta faixa —
 *  nenhuma cor de dado é escrita à mão. */
export const MARK_TURBO_RANGE = { from: 0.32, to: 0.86 } as const;

/** Número de paradas do degradê (mesmo valor da legenda do HUD). */
export const MARK_GRADIENT_STOPS = 9;

/** Procedência, para quem for auditar o desenho. */
export const MARK_SOURCE = {
  field: "Volve",
  credit: "Volve (Equinor Open Data Licence) — via Volve2OPM",
  rows: 46,
  cols: 50,
  activeCells: 931,
  activeFraction: 0.4048,
  lobeCells: 828,
} as const;
