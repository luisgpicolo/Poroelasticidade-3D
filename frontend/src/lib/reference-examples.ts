/**
 * Exemplos de referência semeados no servidor.
 *
 * NEW-1 — o defeito que esta função fecha: a página de resultado semeava o
 * servidor com o registro da execução (`POST /api/v1/simulations/<id>/mesh`)
 * em TODA visita, inclusive nos ids dos exemplos semeados. O servidor recusa
 * sobrescrevê-los (409, `app/api/v1/simulations/_visitor-runs.ts`) — a recusa
 * está certa; o pedido é que não deveria existir. Cada abertura de
 * /simulations/demo-terzaghi-tet4 gastava um POST para receber um conflito
 * previsível e deixar "Failed to load resource: 409 (Conflict)" no console.
 *
 * Os ids semeados são fixos e todos começam por `demo-` (ver `SEED_IDS` em
 * `app/api/_store.ts`); esta é a versão que o NAVEGADOR pode consultar sem
 * importar o store do servidor para o bundle.
 */
const REFERENCE_ID = /^demo-/;

export function isReferenceExampleId(id: string | undefined | null): boolean {
  return typeof id === "string" && REFERENCE_ID.test(id);
}
