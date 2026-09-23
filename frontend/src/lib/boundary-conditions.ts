import type { BoundaryConditions } from "@/types/simulation";

/**
 * Condições de contorno da consolidação confinada — uma definição, um lugar.
 *
 * NEW-2: `POST /api/v1/simulations/` do FastAPI passou a EXIGIR
 * `boundary_conditions` (BE-R-02). Um corpo sem essa chave, que antes criava a
 * simulação, agora volta 422 com `{"type":"missing","loc":["body",
 * "boundary_conditions"]}`. O acordo com o backend é que a omissão volte a ser
 * aceita com padrões, mas o frontend não pode depender disso: quem cria uma
 * simulação daqui manda as condições sempre, explicitamente.
 *
 * O conjunto abaixo é exatamente o que a física analítica deste produto
 * resolve (topo engastado, laterais em roller, base drenada e comprimida) — o
 * mesmo dos exemplos semeados em `app/api/_store.ts` e o único que
 * `lib/analytical-simulation.ts` aceita sem reclamar.
 */

/** Carga de compressão padrão na base, em Pa (σ_zz = −1 MPa). */
export const DEFAULT_LOAD_MAGNITUDE = 1e6;

/**
 * Topo engastado (u = 0), laterais confinadas, base drenada (p = 0) e
 * comprimida; faces impermeáveis (fluxo nulo) em todo o resto.
 */
export function confinedConsolidationBoundaryConditions(
  loadMagnitude: number = DEFAULT_LOAD_MAGNITUDE,
): BoundaryConditions {
  const magnitude = Number.isFinite(loadMagnitude) ? Math.abs(loadMagnitude) : DEFAULT_LOAD_MAGNITUDE;
  return {
    displacement: [
      { type: "displacement", face: "top", value: [0, 0, 0] },
      { type: "roller", face: "left", value: 0 },
      { type: "roller", face: "right", value: 0 },
      { type: "roller", face: "front", value: 0 },
      { type: "roller", face: "back", value: 0 },
      { type: "traction", face: "bottom", value: -magnitude },
    ],
    pressure: [
      { type: "pressure", face: "bottom", value: 0 },
      { type: "flux", face: "top", value: 0 },
      { type: "flux", face: "left", value: 0 },
      { type: "flux", face: "right", value: 0 },
      { type: "flux", face: "front", value: 0 },
      { type: "flux", face: "back", value: 0 },
    ],
  };
}

/**
 * `true` quando o objeto tem as duas listas exigidas pelo contrato da API e
 * cada entrada traz tipo, face e valor. Não julga a física — isso é papel de
 * `analytical-simulation.ts`; julga apenas se há o que enviar.
 */
export function hasValidBoundaryConditions(value: unknown): value is BoundaryConditions {
  if (!value || typeof value !== "object") return false;
  const bc = value as Partial<BoundaryConditions>;
  const lists = [bc.displacement, bc.pressure];
  if (!lists.every((list) => Array.isArray(list) && list.length > 0)) return false;
  return lists.every((list) =>
    list!.every(
      (entry) =>
        !!entry &&
        typeof entry.type === "string" &&
        typeof entry.face === "string" &&
        (typeof entry.value === "number" || Array.isArray(entry.value)),
    ),
  );
}

/**
 * Devolve as condições do chamador quando elas são utilizáveis, e o conjunto
 * padrão quando não são — para que NENHUM pedido saia daqui sem elas.
 */
export function ensureBoundaryConditions(
  value: unknown,
  loadMagnitude?: number,
): BoundaryConditions {
  return hasValidBoundaryConditions(value) ? value : confinedConsolidationBoundaryConditions(loadMagnitude);
}
