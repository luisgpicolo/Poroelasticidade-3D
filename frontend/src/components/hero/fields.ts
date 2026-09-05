/**
 * Os campos que a abertura sabe mostrar.
 *
 * **Só geometria publicada.** O catálogo inclui nove mapas estruturais reais
 * (cinco campos e quatro formações regionais com `heightmap`) — os outros cinco são paramétricos, domos gerados por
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
import utsira from "@/lib/reservoir-grids/utsira.json";
import skade from "@/lib/reservoir-grids/skade.json";
import gassum from "@/lib/reservoir-grids/gassum.json";
import statfjord from "@/lib/reservoir-grids/statfjord.json";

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
  id: "volve" | "norne" | "groningen" | "namorado-unisim" | "johansen" | "utsira-atlas" | "skade-atlas" | "gassum-atlas" | "statfjord-atlas";
  /** Nome curto, tirado do próprio JSON. Nada digitado à mão. */
  name: string;
  grid: HeroGrid;
}

/**
 * Volve primeiro: é o campo que a abertura sempre mostrou, e manter a ordem
 * estável evita que a página inicial abra num campo diferente a cada refactor.
 */
export const HERO_FIELDS: readonly HeroField[] = [
  { id: "volve", name: volve.name, grid: { ...volve, license: "Equinor Open Data Licence (attribution required; no resale)" } },
  { id: "norne", name: norne.name, grid: norne },
  { id: "groningen", name: groningen.name, grid: groningen },
  { id: "namorado-unisim", name: namorado.name, grid: { ...namorado, credit: "UNISIM-I-H (Namorado, Campos Basin) — UNICAMP/CEPETRO, ODbL 1.0" } },
  { id: "johansen", name: johansen.name, grid: johansen },
  { id: "utsira-atlas", name: utsira.name, grid: utsira },
  { id: "skade-atlas", name: skade.name, grid: skade },
  { id: "gassum-atlas", name: gassum.name, grid: gassum },
  { id: "statfjord-atlas", name: statfjord.name, grid: statfjord },
] as const;

export type HeroFieldId = HeroField["id"];

export const DEFAULT_HERO_FIELD: HeroFieldId = "volve";

/** Devolve o campo pedido, ou o padrão — nunca `undefined`. */
export function heroField(id: HeroFieldId): HeroField {
  return HERO_FIELDS.find((f) => f.id === id) ?? HERO_FIELDS[0];
}

/**
 * Próximo campo do ciclo. Depois do último volta ao primeiro.
 *
 * Cíclico e não "para no fim": o controle em tela é uma seta só, e uma seta que
 * deixa de funcionar no quinto clique, sem nada que explique por quê, lê como
 * defeito. O ciclo também é o que dispensa um segundo botão de "anterior".
 *
 * Identificador desconhecido cai no primeiro campo — a seta nunca trava.
 */
export function nextFieldId(id: HeroFieldId): HeroFieldId {
  const atual = HERO_FIELDS.findIndex((f) => f.id === id);
  if (atual < 0) return HERO_FIELDS[0].id;
  return HERO_FIELDS[(atual + 1) % HERO_FIELDS.length].id;
}
