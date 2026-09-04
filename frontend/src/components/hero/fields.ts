/**
 * Os campos que a abertura sabe mostrar.
 *
 * **Só malha real.** `lib/reservoirs-database.ts` tem dez exemplos, mas apenas
 * cinco trazem `heightmap` — os outros cinco são paramétricos, domos gerados por
 * fórmula. Pôr um domo procedural girando na abertura, com leituras em mono
 * tabular ao lado, seria exibir geometria inventada com a tipografia de
 * medição: exatamente o que a seção 5 do DESIGN.md proíbe. Se um dia houver
 * grade real para eles, entram aqui e em nenhum outro lugar.
 *
 * O gerador de geometria já era genérico no dado (`buildVolveMesh` recebe a
 * grade), então trocar de campo é trocar o JSON de entrada — nenhuma geometria
 * nova foi escrita para isto.
 */

import groningen from "@/lib/reservoir-grids/groningen.json";
import johansen from "@/lib/reservoir-grids/johansen.json";
import namorado from "@/lib/reservoir-grids/namorado.json";
import norne from "@/lib/reservoir-grids/norne.json";
import volve from "@/lib/reservoir-grids/volve.json";

import type { ReservoirReadoutSource } from "./readouts";

/**
 * A grade com a identidade dela junto.
 *
 * `ReservoirReadoutSource` descreve só o que vira número em tela. A abertura
 * também mostra nome, crédito, licença e fonte — e eles têm de vir do MESMO
 * objeto que gerou a malha, senão um dia a silhueta de um campo aparece com o
 * crédito de outro. Cada uma das cinco grades tem dono e licença distintos
 * (Equinor, NAM/TNO, SINTEF, UNICAMP/CEPETRO), então isso não é detalhe.
 */
export interface HeroGrid extends ReservoirReadoutSource {
  name: string;
  credit: string;
  license: string;
  source_url: string;
}

export interface HeroField {
  /** Mesmo identificador de `RESERVOIR_EXAMPLES` — para não haver dois nomes. */
  id: "volve" | "norne" | "groningen" | "namorado-unisim" | "johansen";
  /** Nome curto, tirado do próprio JSON. Nada digitado à mão. */
  name: string;
  grid: HeroGrid;
}

/**
 * Volve primeiro: é o campo que a abertura sempre mostrou, e manter a ordem
 * estável evita que a página inicial abra num campo diferente a cada refactor.
 */
export const HERO_FIELDS: readonly HeroField[] = [
  { id: "volve", name: volve.name, grid: volve },
  { id: "norne", name: norne.name, grid: norne },
  { id: "groningen", name: groningen.name, grid: groningen },
  { id: "namorado-unisim", name: namorado.name, grid: namorado },
  { id: "johansen", name: johansen.name, grid: johansen },
] as const;

export type HeroFieldId = HeroField["id"];

export const DEFAULT_HERO_FIELD: HeroFieldId = "volve";

/** Devolve o campo pedido, ou o padrão — nunca `undefined`. */
export function heroField(id: HeroFieldId): HeroField {
  return HERO_FIELDS.find((f) => f.id === id) ?? HERO_FIELDS[0];
}
