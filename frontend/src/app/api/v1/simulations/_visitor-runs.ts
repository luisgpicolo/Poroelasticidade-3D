import { SEED_IDS, store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";

/**
 * Execuções de visitantes vs. catálogo público.
 *
 * ── O defeito que este módulo fecha ─────────────────────────────────────────
 * O visualizador envia a configuração da execução para
 * `POST /api/v1/simulations/[id]/mesh` — legítimo: assim o servidor consegue
 * regenerar a malha de um link compartilhado. O problema é que essa
 * configuração ia para o MESMO mapa em memória que `GET /api/v1/simulations`
 * lista. Resultado observado na auditoria: um navegador limpo abria o Dashboard
 * e via "TOTAL SIMULATIONS 10" com execuções de outra pessoa ("FEM Solver —
 * TET10"), e a contagem mudava entre recargas porque cada instância serverless
 * tem o seu próprio mapa (8 itens numa chamada, 9 na seguinte).
 *
 * ── A regra ─────────────────────────────────────────────────────────────────
 * Sem banco de dados, este servidor não tem como saber de quem é cada execução
 * — então ele não finge saber: a listagem pública devolve SOMENTE os exemplos
 * de referência que nascem com o processo (`SEED_IDS`), que são iguais para
 * todo mundo e estáveis entre recargas. As execuções de cada pessoa vêm do
 * `localStorage` do próprio navegador (`apiClient.getSimulations` junta as
 * duas fontes). O mapa do servidor continua sendo consultado POR ID — abrir um
 * link direto de uma execução segue funcionando —, mas é cache efêmero, com
 * teto de tamanho, e nunca aparece na lista de outra pessoa.
 */

/**
 * Teto de execuções de visitantes guardadas neste processo.
 *
 * Nada se perde de verdade quando uma sai: a fonte de uma execução é o
 * `localStorage` de quem a rodou, e o visualizador reenvia a configuração ao
 * abrir o resultado.
 */
export const MAX_VISITOR_RUNS = 200;

/** As simulações que qualquer visitante pode ver: só os exemplos semeados. */
export function publicCatalogue(): Simulation[] {
  return Array.from(store.values()).filter((simulation) => SEED_IDS.has(simulation.id));
}

/**
 * Guarda uma execução enviada por um navegador.
 *
 * Recusa ids de exemplos semeados: sem isso, um `POST .../mesh` com
 * `{ simulation }` no id `demo-terzaghi-tet4` substituía o exemplo de
 * referência para todos os visitantes daquela instância.
 *
 * Devolve `false` exatamente nesse caso.
 */
export function rememberVisitorRun(id: string, simulation: Simulation): boolean {
  if (SEED_IDS.has(id)) return false;
  store.delete(id);
  store.set(id, simulation);
  pruneVisitorRuns(id);
  return true;
}

/** Descarta as execuções de visitante mais antigas acima do teto. */
export function pruneVisitorRuns(keep?: string): void {
  const limit = MAX_VISITOR_RUNS + SEED_IDS.size;
  if (store.size <= limit) return;
  for (const key of Array.from(store.keys())) {
    if (store.size <= limit) return;
    if (SEED_IDS.has(key) || key === keep) continue;
    store.delete(key);
  }
}
