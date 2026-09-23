/**
 * Vocabulário de `geometry_type` compartilhado por TODOS os consumidores de um
 * registro de simulação.
 *
 * FE-A-02 — o defeito que este módulo fecha: a página do solver persiste
 * `geometry_type: "block"` (`app/solver/run-controls.tsx`), os exemplos
 * semeados nascem com `"cube"` (`app/api/_store.ts`) e a rota de criação
 * gravava `"cube"` por omissão, enquanto `lib/analytical-simulation.ts` só
 * aceitava a palavra `"cube"`. Resultado observado na auditoria: a execução
 * recém-rodada no navegador recebia HTTP 422 em `POST /api/v1/timeseries/<id>`
 * ("Confined consolidation supports a block or heightmap columns only") e
 * `GET /api/v1/simulations/<id>/mesh` respondia 422 para execuções de preset
 * abertas num navegador novo — só os demos semeados funcionavam.
 *
 * A física é a mesma nos três casos (consolidação confinada, 1-D em z, por
 * coluna): o que muda é a palavra que descreve o domínio, não o domínio. Uma
 * única lista, um único teste de pertinência.
 */

/**
 * Tipos de geometria resolvidos por colunas verticais — os que a consolidação
 * confinada sabe calcular.
 *
 * - `block`  — bloco escrito pela página do solver (execução única e lote);
 * - `cube`   — grafia histórica dos exemplos semeados e da rota de criação;
 * - `box`    — grafia herdada de registros antigos gravados no navegador;
 * - `heightmap` — bloco cuja espessura vem de uma grade publicada (presets de
 *   reservatório real); a coluna continua sendo vertical.
 */
export const COLUMN_GEOMETRY_TYPES = ["block", "cube", "box", "heightmap"] as const;

export type ColumnGeometryType = (typeof COLUMN_GEOMETRY_TYPES)[number];

/** Grafia canônica gravada por tudo o que é escrito de agora em diante. */
export const DEFAULT_GEOMETRY_TYPE: ColumnGeometryType = "block";

/** Normaliza para comparação: espaços e caixa não mudam o que a palavra diz. */
export function normalizeGeometryType(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** `true` quando o domínio pode ser resolvido por colunas verticais. */
export function isColumnGeometry(value: unknown): boolean {
  return (COLUMN_GEOMETRY_TYPES as readonly string[]).includes(normalizeGeometryType(value));
}

/** Mensagem única (inglês) para quem recusar um domínio não suportado. */
export function unsupportedGeometryMessage(value: unknown): string {
  const seen = normalizeGeometryType(value);
  return (
    `Confined consolidation supports ${COLUMN_GEOMETRY_TYPES.join(", ")} domains only` +
    (seen ? `; this simulation declares "${seen}".` : "; this simulation declares no geometry type.")
  );
}
