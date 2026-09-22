import { ELEMENT_IDS, type ElementType } from "@/lib/element-topology";

/**
 * Rótulo legível para uma simulação em seletores e listas.
 *
 * O defeito que isto corrige: quatro entradas escritas
 * "Terzaghi 1-D Consolidation (Benchmark)" são indistinguíveis, e um sufixo
 * `id.slice(-8)` produz lixo como "· ghi-tet4". O que distingue dois runs do
 * mesmo caso é o tipo de elemento finito e o instante em que rodaram — então é
 * isso que o rótulo mostra. Nada é inventado: quando a simulação não declara um
 * tipo de elemento (nem no `solver_settings`, nem no sufixo do id) ou não tem
 * `created_at` válido, a parte correspondente simplesmente não aparece.
 */

type LabelSource = {
  id: string;
  name?: string | null;
  created_at?: string | null;
  solver_settings?: { element_type?: string | null } | null;
};

const ELEMENT_LABELS: Record<ElementType, string> = {
  tet4: "Tet4",
  tet10: "Tet10",
  hex8: "Hex8",
  hex27: "Hex27",
};

/** Tipo de elemento declarado pela simulação, ou null — nunca um palpite. */
export function simulationElementLabel(simulation: LabelSource): string | null {
  const explicit =
    typeof simulation.solver_settings?.element_type === "string"
      ? simulation.solver_settings.element_type.toLowerCase()
      : "";
  const declared = ELEMENT_IDS.find((type) => type === explicit);
  if (declared) return ELEMENT_LABELS[declared];
  const fromId = ELEMENT_IDS.find((type) => simulation.id?.endsWith(`-${type}`));
  return fromId ? ELEMENT_LABELS[fromId] : null;
}

/** Data/hora curta em formato inglês, ou null quando a marca de tempo é inválida. */
export function simulationTimeLabel(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("en-US", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** Relógio já embutido no nome da execução ("… · TET10 · 15:33" ou "03:33 PM"). */
const CLOCK_IN_NAME = /\b\d{1,2}:\d{2}(\s?[AP]M)?\s*$/i;

/**
 * "Terzaghi 1-D Consolidation (Benchmark) — Tet10 · Sep 22, 15:33"
 *
 * Um qualificador que o próprio nome já traz NÃO é repetido: desde que
 * `runDisplayName` passou a gerar "FEM Solver — Volve · TET10 · 15:33", anexar
 * de novo elemento e hora produzia "… · TET10 · 15:33 — Tet10 · 22 Sep, 15:33".
 * Nomes vindos do backend ou dos exemplos semeados continuam recebendo os dois.
 */
export function formatSimulationLabel(simulation: LabelSource): string {
  const name = simulation.name?.trim() || simulation.id;
  const element = simulationElementLabel(simulation);
  const time = simulationTimeLabel(simulation.created_at);
  const qualifiers = [
    element && name.toLowerCase().includes(element.toLowerCase()) ? null : element,
    time && CLOCK_IN_NAME.test(name) ? null : time,
  ].filter((part): part is string => Boolean(part));
  return qualifiers.length > 0 ? `${name} — ${qualifiers.join(" · ")}` : name;
}
