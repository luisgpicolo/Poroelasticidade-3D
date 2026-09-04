/**
 * Leituras do reservatório — a camada de dado das sobreposições do herói.
 *
 * Vive fora do componente de propósito: `reservoir-hero.tsx` arrasta R3F, drei e
 * three, que não sobem em jsdom. Com a construção das leituras aqui, um teste
 * consegue afirmar **de onde cada número vem** sem montar a cena.
 *
 * O que este módulo protege está em `activeCellPercent`: a leitura de células
 * ativas sai da máscara `active` que vira geometria, e **nunca** do campo
 * `active_fraction` do JSON. Ver o comentário desse campo abaixo.
 */

import { countActiveCells, type VolveGrid } from "./volve-geometry";

export interface ReservoirReadoutSource extends VolveGrid {
  mean_thickness_m: number;
  /**
   * Fração ativa da grade 3D ORIGINAL do Volve (108×100×63).
   *
   * **Não use isto nas leituras da tela.** A malha que o herói desenha vem da
   * máscara 2D reamostrada (46×50), cuja proporção é outra: 40,5 % contra os
   * 36,5 % deste campo — quase 4 pontos percentuais de diferença. Como a
   * leitura fica encostada no objeto que descreve, exibir este campo faria o
   * número contradizer o sólido ao lado dele. Está declarado aqui só para
   * documentar por que é preterido; `tests/components/hero-readouts.test.ts`
   * falha se alguém voltar a usá-lo.
   */
  active_fraction: number;
}

export interface Readout {
  label: string;
  value: string;
  unit?: string;
}

/**
 * Rótulo da leitura de células ativas.
 *
 * "% de células ativas" e não "Células ativas": rótulo de contagem com valor
 * percentual embaixo obriga o leitor a inferir qual das duas coisas está vendo.
 * Com o "%" no rótulo, a unidade sai do valor — o número fica curto (`40,5`) e
 * a linha não diz "%" duas vezes.
 */
export const ACTIVE_CELLS_LABEL = "Active cells";

/** English display formatting. The export name is retained for callers. */
export function ptBR(value: number, digits: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/**
 * Percentual de células da máscara `active` que viram sólido.
 *
 * Deriva da mesma varredura que o `buildVolveMesh` usa, então a leitura e a
 * geometria não podem divergir.
 */
export function activeCellPercent(grid: Pick<VolveGrid, "active">): number {
  const { activeCells, totalCells } = countActiveCells(grid);
  return totalCells > 0 ? (activeCells / totalCells) * 100 : 0;
}

/** Monta as quatro leituras. Todo número é derivado do dado, nunca digitado. */
export function buildReadouts(grid: ReservoirReadoutSource): Readout[] {
  return [
    {
      label: "Footprint",
      value: `${ptBR(grid.length_m, 0)} × ${ptBR(grid.width_m, 0)}`,
      unit: "m",
    },
    { label: "Top relief", value: ptBR(grid.relief_m, 1), unit: "m" },
    {
      label: "Mean thickness",
      value: ptBR(grid.mean_thickness_m, 1),
      unit: "m",
    },
    { label: ACTIVE_CELLS_LABEL, value: ptBR(activeCellPercent(grid), 1), unit: "%" },
  ];
}
