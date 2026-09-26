import { hydrateAnalyticalFrames } from './analytical-frames';
import type { AnalyticalFrames } from '@/lib/analytical-frames';
import { resolveElementType } from "./element-topology";
/**
 * Fonte de verdade da malha exibida — cache, receita e regeneração.
 *
 * ── O defeito que este módulo existe para fechar ────────────────────────────
 * A malha de um reservatório REAL não cabe no `localStorage`. Medido com o
 * solver de verdade (`computeTerzaghiAnalytical`, 20 passos, tet10), já DEPOIS
 * da poda de quadros que `run-controls` aplica:
 *
 *   johansen         51.005 vértices → 11,68 MB   (só a geometria: 4,73 MB)
 *   norne            48.320 vértices → 10,41 MB   (só a geometria: 3,84 MB)
 *   volve            46.965 vértices →  9,67 MB   (só a geometria: 3,29 MB)
 *   groningen        38.885 vértices →  8,40 MB   (só a geometria: 3,39 MB)
 *   namorado-unisim  36.865 vértices →  7,81 MB   (só a geometria: 2,79 MB)
 *   ekofisk             612 vértices →  0,33 MB
 *   lula-tupi           748 vértices →  0,41 MB
 *   ghawar/prudhoe/forties  476 vértices → 0,26 MB
 *
 * A cota do `localStorage` é ~5 MB para o domínio INTEIRO. Os cinco presets de
 * geometria real pedem o dobro disso cada um — e nem guardar só a geometria
 * resolve (2,79 a 4,73 MB para um único registro). Não é ajuste de poda: é uma
 * ordem de grandeza.
 *
 * A gravação falhava, o cache ficava vazio, e a única outra fonte de malha era
 * a rota `/api/v1/simulations/[id]/mesh`, que, sem parâmetros no seu store em
 * memória, devolve um bloco 1×1×1 sintético — o CUBO que o dono do projeto
 * relatou. Os cinco presets paramétricos, que cabem no cache, nunca chegavam
 * nessa rota e por isso continuavam certos.
 *
 * ── A saída escolhida: regenerar, não guardar ───────────────────────────────
 * A malha é FUNÇÃO PURA da configuração. A configuração ocupa 15 a 35 KB (o
 * mapa de elevação do preset incluso) e já é gravada em `poro3d_sim_<id>`.
 * Guardar 10 MB de dado derivado para não recalcular 1,0 a 2,1 s de uma função
 * determinística é a troca errada quando esse dado simplesmente não cabe.
 * Regenerar preserva a geometria e todos os instantes calculados. Os campos
 * analíticos são avaliados sob demanda; só dois quadros ficam em memória.
 *
 * Ordem de resolução (`resolveMesh`):
 *   1. cache do `localStorage` — só existe quando a malha coube;
 *   2. regeneração determinística a partir da receita (execuções analíticas);
 *   3. rota de API — último recurso (link compartilhado, execução FEM real);
 *   4. erro honesto. Nunca um cubo genérico no lugar do reservatório.
 *
 * Regra do projeto: ausência de dado é travessão, nunca zero, e nunca silêncio
 * com cara de sucesso. Toda gravação aqui devolve um veredito explícito.
 */

import type { ReservoirStructure, TerzaghiConfig } from "@/lib/terzaghi-solver";

/** Formato da malha que o visualizador indexa (idêntico ao da rota de API). */
export interface MeshPayload {
  vertices: number[];
  cells: number[];
  edges?: number[];
  element_type?: string;
  elements?: number[][];
  node_indices?: number[];
  analytical_frames?: AnalyticalFrames;
  time_steps: number[];
  fields: Record<string, number[][]>;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Cache do navegador
   ═══════════════════════════════════════════════════════════════════════════ */

/** Chave da malha de uma execução no `localStorage`. */
export const meshCacheKey = (simId: string) => `poro3d_mesh_${simId}`;

/**
 * Versão do esquema das entradas de malha, gravada em `_schema`.
 *
 * ── Por que existe ──────────────────────────────────────────────────────────
 * Até a remoção da poda de quadros, o solver gravava aqui uma malha AMOSTRADA:
 * uma execução de 81 nós e 119 passos produzia 61 quadros e o cache guardava
 * 31. Essas entradas continuam no `localStorage` de quem usou o app antes, e
 * `resolveMesh` prefere o cache à regeneração — então a cópia mutilada vencia a
 * completa, e a tela ainda debitava os 30 quadros perdidos do orçamento de
 * amostras do solver, que não respondia por eles. Medição falsa com tipografia
 * de medição.
 *
 * Entrada **sem** `_schema` (ou com esquema anterior) é tratada como inválida
 * **no caminho regenerável**: refazer a malha é barato e é a única cópia
 * honesta. No caminho NÃO regenerável (`fenicsx_biot`) ela continua valendo —
 * ali o cache é a única cópia que existe, e recusá-la trocaria uma animação
 * curta por nenhuma.
 */
export const MESH_CACHE_SCHEMA = 5;
/** Chave da receita (objeto `Simulation`) de uma execução. */
export const recipeCacheKey = (simId: string) => `poro3d_sim_${simId}`;

/**
 * Teto por execução para o cache de malha, em unidades de código UTF-16 do
 * JSON (todo o payload é numérico/ASCII, então equivale a bytes).
 *
 * A cota do domínio é ~5 MB e é COMPARTILHADA: receitas (15–35 KB cada),
 * blobs de sonda, o índice de ids e as simulações de demonstração vivem no
 * mesmo orçamento. Uma única execução não pode reclamar mais que ~40% dele.
 *
 * Sem esse teto, `lsSetWithEviction` tentava enfiar 10 MB num espaço de 5 MB e,
 * a cada tentativa frustrada, APAGAVA a execução mais antiga — até 30 vezes.
 * Ou seja: rodar Volve destruía o histórico do usuário E falhava mesmo assim.
 * Medir antes de escrever é o que impede essa destruição inútil.
 */
export const MESH_CACHE_BUDGET_BYTES = 2 * 1024 * 1024;

/** Veredito de uma tentativa de gravar a malha. Nunca há caso "silêncio". */
export type MeshCacheOutcome =
  | { kind: "stored"; bytes: number }
  | { kind: "too-large"; bytes: number; budget: number }
  | { kind: "quota-exceeded"; bytes: number }
  | { kind: "unavailable" };

/**
 * Frase em PT-BR para a interface. `null` quando a malha foi gravada — só o
 * que deu errado vira texto na tela.
 */
export function describeMeshCacheOutcome(outcome: MeshCacheOutcome): string | null {
  const mb = (n: number) => `${(n / 1_048_576).toFixed(2)} MB`;
  switch (outcome.kind) {
    case "stored":
      return null;
    case "too-large":
      return (
        `The mesh occupies ${mb(outcome.bytes)}, while the per-run browser storage limit ` +
        `is ${mb(outcome.budget)} — it was not saved.`
      );
    case "quota-exceeded":
      return (
        `Browser storage rejected this ${mb(outcome.bytes)} mesh ` +
        `(domain quota exhausted) — it was not saved.`
      );
    case "unavailable":
      return "Browser storage is unavailable — the mesh was not saved.";
  }
}

function storageAvailable(): boolean {
  try {
    return typeof window !== "undefined" && !!window.localStorage;
  } catch {
    return false;
  }
}

/**
 * Uma entrada de cache só é aproveitável se trouxer TUDO que o visualizador vai
 * indexar — não só `vertices`.
 *
 * O que está no `localStorage` é JSON de origem desconhecida: pode ter sido
 * escrito por uma versão anterior do solver, ou truncado. Uma entrada com
 * `vertices` mas sem `fields` passava na validação antiga, chegava até
 * `SimulationMesh` e lançava `TypeError` ao indexar `fields[activeField]`
 * dentro do `<Canvas>` do layout raiz — derrubando o app inteiro.
 *
 * A checagem aqui é estrutural, sobre `unknown`: é a fronteira de
 * desserialização. A checagem equivalente sobre um `MeshData` já tipado vive em
 * `isRenderableMesh` (`@/hooks/use-stage-mesh`), que guarda a fronteira do
 * palco — a malha também chega pela rota de API, que não passa por aqui.
 */
export function isUsableMeshPayload(md: unknown): md is MeshPayload {
  if (!md || typeof md !== "object") return false;
  const m = md as Record<string, unknown>;
  if (!Array.isArray(m.vertices) || m.vertices.length === 0) return false;
  if (!Array.isArray(m.cells) || m.cells.length === 0) return false;
  if (!m.fields || typeof m.fields !== "object" || Array.isArray(m.fields)) return false;
  if (m.analytical_frames) {
    if ((m.analytical_frames as AnalyticalFrames).heights?.length !== m.vertices.length / 3) return false;
    try { hydrateAnalyticalFrames(m as unknown as MeshPayload); } catch { return false; }
  }
  // Pelo menos um campo com pelo menos um passo de tempo: é o que o viewer
  // indexa para colorir a superfície.
  return Object.values(m.fields as Record<string, unknown>).some(
    (steps) => Array.isArray(steps) && steps.length > 0 && Array.isArray(steps[0]),
  );
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** Malha guardada, acompanhada do esquema com que foi escrita. */
export interface MeshCacheEntry {
  mesh: MeshPayload;
  /** `_schema` da entrada; `1` para tudo que foi gravado antes do carimbo. */
  schema: number;
}

/**
 * Lê a entrada de cache com o seu esquema, ou `null` (ausente, truncada ou
 * vencida).
 *
 * Quem precisa decidir se uma entrada legada serve — só `resolveMesh` — usa
 * esta função; os demais chamadores continuam em `readMeshFromCache`.
 */
export function readMeshCacheEntry(simId: string): MeshCacheEntry | null {
  if (!storageAvailable()) return null;
  try {
    const raw = localStorage.getItem(meshCacheKey(simId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const wrapper = parsed as { data?: unknown; _savedAt?: number; _schema?: number };
    const md: unknown = wrapper.data ?? parsed;
    // Entrada malformada/truncada: cai fora do cache e deixa a regeneração ou a
    // rota de API responder. Não apagamos nada aqui — deletar dado do usuário é
    // outra tarefa; devolver `null` já impede o app de quebrar.
    if (!isUsableMeshPayload(md)) return null;
    const extras = md as MeshPayload & { _savedAt?: number; _schema?: number };
    const savedAt = wrapper._savedAt ?? extras._savedAt ?? 0;
    if (savedAt && Date.now() - savedAt > CACHE_TTL_MS) {
      localStorage.removeItem(meshCacheKey(simId));
      return null;
    }
    const declarado = wrapper._schema ?? extras._schema;
    // Ausência de carimbo é informação, não erro: identifica exatamente as
    // entradas escritas antes deste esquema — as que podem estar amostradas.
    const schema = typeof declarado === "number" && Number.isFinite(declarado) ? declarado : 1;
    return { mesh: md, schema };
  } catch {
    return null;
  }
}

/** Lê a malha guardada pelo solver, ou `null` (ausente, truncada ou vencida). */
export function readMeshFromCache(simId: string): MeshPayload | null {
  return readMeshCacheEntry(simId)?.mesh ?? null;
}

/**
 * Escritor injetado por quem tem a máquina de despejo (`run-controls`).
 * Devolve `false` quando a cota estourou mesmo após despejar execuções velhas.
 */
export type MeshCacheWriter = (key: string, value: string) => boolean;

/**
 * Grava a malha SE ela couber no orçamento — e diz o que aconteceu.
 *
 * Medir antes de escrever é o ponto: um payload que sabidamente não cabe nunca
 * entra no laço de despejo, então executar um reservatório real deixa de
 * destruir o histórico das execuções anteriores.
 */
export function saveMeshToCache(
  simId: string,
  serialized: string,
  write: MeshCacheWriter,
): MeshCacheOutcome {
  if (!storageAvailable()) return { kind: "unavailable" };
  const bytes = serialized.length;
  if (bytes > MESH_CACHE_BUDGET_BYTES) {
    return { kind: "too-large", bytes, budget: MESH_CACHE_BUDGET_BYTES };
  }
  return write(meshCacheKey(simId), serialized)
    ? { kind: "stored", bytes }
    : { kind: "quota-exceeded", bytes };
}

/* ═══════════════════════════════════════════════════════════════════════════
   Receita: a configuração que refaz a malha
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Tipo de solver cuja malha pode ser refeita no cliente.
 *
 * Repetido aqui como literal — e não importado de `@/lib/terzaghi-solver` —
 * para que este módulo, que `api-client` carrega em toda rota, não arraste o
 * solver inteiro para o pacote compartilhado; o solver entra por `import()`
 * dinâmico, só quando uma regeneração realmente acontece. A igualdade com
 * `ANALYTICAL_SOLVER_TYPE` é fixada por teste, então a divergência não passa.
 */
export const REPLAYABLE_SOLVER_TYPE = "analytical_terzaghi";

/** Tudo que `computeTerzaghiAnalytical` precisa para refazer a MESMA malha. */
export interface MeshRecipe {
  simId: string;
  /** Solver que produziu o resultado original. Só o analítico é refazível. */
  solverType: string;
  geometry: { length: number; width: number; height: number };
  /** Forma estrutural do preset real (mapa de elevação medido). */
  structure?: ReservoirStructure;
  material: {
    young_modulus?: number;
    poisson_ratio?: number;
    permeability?: number;
    biot_coefficient?: number;
    porosity?: number;
    fluid_viscosity?: number;
    fluid_bulk_modulus?: number;
    grain_bulk_modulus?: number;
  };
  totalTime: number;
  timeSteps: number;
  loadMagnitude: number;
  elementType: string;
}

/**
 * Receitas da sessão corrente, em memória.
 *
 * Existe para o caso em que nem a receita coube no `localStorage`: dentro da
 * mesma aba, a malha ainda é refeita com a geometria real em vez de virar
 * cubo. É cache de sessão, não persistência — recarregar a página cai para a
 * cópia do `localStorage`, que é o caminho durável.
 */
const sessionRecipes = new Map<string, MeshRecipe>();

/** Guarda a receita da execução recém-terminada para esta sessão. */
export function rememberRecipe(recipe: MeshRecipe): void {
  sessionRecipes.set(recipe.simId, recipe);
}

/** Esquece as receitas de sessão (usado em teste). */
export function forgetRecipes(): void {
  sessionRecipes.clear();
  replaysInFlight.clear();
}

function asFiniteNumber(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function asOptionalNumber(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * Estreita o `structure` cru do JSON para `ReservoirStructure`.
 *
 * Só aceita o que o solver realmente consome: ou um mapa de elevação com
 * `top`/`thickness` em grade, ou os parâmetros procedurais. Objeto de outro
 * formato vira `undefined` — malha de bloco plano é resposta honesta; malha
 * com forma inventada não seria.
 */
function narrowStructure(v: unknown): ReservoirStructure | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const s = v as Record<string, unknown>;
  const out: ReservoirStructure = {};

  const hm = s.heightmap;
  if (hm && typeof hm === "object" && !Array.isArray(hm)) {
    const h = hm as Record<string, unknown>;
    const isGrid = (g: unknown): g is number[][] =>
      Array.isArray(g) && g.length > 0 && Array.isArray(g[0]);
    if (isGrid(h.top) && isGrid(h.thickness)) {
      out.heightmap = {
        top: h.top,
        thickness: h.thickness,
        ...(isGrid(h.active) ? { active: h.active } : {}),
        ...(typeof h.credit === "string" ? { credit: h.credit } : {}),
      };
    }
  }

  const relief = asOptionalNumber(s.relief_m);
  const undulation = asOptionalNumber(s.undulation_m);
  const thinning = asOptionalNumber(s.flank_thinning);
  const seed = asOptionalNumber(s.seed);
  if (relief !== undefined) out.relief_m = relief;
  if (undulation !== undefined) out.undulation_m = undulation;
  if (thinning !== undefined) out.flank_thinning = thinning;
  if (seed !== undefined) out.seed = seed;

  const hasShape =
    !!out.heightmap ||
    (out.relief_m ?? 0) > 0 ||
    (out.undulation_m ?? 0) > 0 ||
    (out.flank_thinning ?? 0) > 0;
  return hasShape ? out : undefined;
}

/**
 * Lê a receita de um objeto `Simulation` cru (o que o solver gravou).
 *
 * Mesmos campos que a rota `/api/v1/simulations/[id]/mesh` já consome para
 * regenerar do lado do servidor — a diferença é que aqui isso acontece no
 * cliente, sem depender de nenhum store em memória sobreviver a um cold start.
 */
export function recipeFromSimulation(simId: string, raw: unknown): MeshRecipe | null {
  if (!raw || typeof raw !== "object") return null;
  const sim = raw as Record<string, unknown>;
  const geo = (sim.geometry_parameters ?? {}) as Record<string, unknown>;
  const mat = (sim.material_properties ?? {}) as Record<string, unknown>;
  const solver = (sim.solver_settings ?? {}) as Record<string, unknown>;

  const length = asFiniteNumber(geo.length ?? geo.outer_radius, 0);
  const width = asFiniteNumber(geo.width, 0);
  const height = asFiniteNumber(geo.height, 0);
  // Sem as três dimensões não há receita — e receita pela metade produziria
  // geometria errada com cara de certa, que é exatamente o defeito em conserto.
  if (length <= 0 || width <= 0 || height <= 0) return null;

  const structure = narrowStructure(geo.structure);
  if (geo.structure != null && !structure) return null;
  const solverType = typeof solver.solver_type === "string" ? solver.solver_type : "";

  return {
    simId,
    solverType,
    geometry: { length, width, height },
    structure,
    material: {
      young_modulus: asOptionalNumber(mat.young_modulus),
      poisson_ratio: asOptionalNumber(mat.poisson_ratio),
      permeability: asOptionalNumber(mat.permeability),
      biot_coefficient: asOptionalNumber(mat.biot_coefficient),
      porosity: asOptionalNumber(mat.porosity),
      fluid_viscosity: asOptionalNumber(mat.fluid_viscosity),
      fluid_bulk_modulus: asOptionalNumber(mat.fluid_bulk_modulus),
      grain_bulk_modulus: asOptionalNumber(mat.grain_bulk_modulus),
    },
    totalTime: asFiniteNumber(solver.total_time, 10),
    timeSteps: Math.max(1, Math.round(asFiniteNumber(solver.time_steps, 100))),
    loadMagnitude: asFiniteNumber(solver.load_magnitude, 1e6),
    elementType: resolveElementType(solver.element_type, simId),
  };
}

/** Receita da sessão, ou a gravada em `poro3d_sim_<id>`. */
export function readRecipe(simId: string): MeshRecipe | null {
  const remembered = sessionRecipes.get(simId);
  if (remembered) return remembered;
  if (!storageAvailable()) return null;
  try {
    const raw = localStorage.getItem(recipeCacheKey(simId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const wrapper = parsed as { data?: unknown };
    return recipeFromSimulation(simId, wrapper.data ?? parsed);
  } catch {
    return null;
  }
}

/**
 * A malha desta execução pode ser refeita byte a byte no cliente?
 *
 * Não é predicado de tipo de propósito: `false` aqui significa "não é
 * refazível", nunca "não é uma receita" — e quem chama precisa continuar
 * enxergando a receita para dizer POR QUE não deu.
 */
export function canReplay(recipe: MeshRecipe | null): boolean {
  return !!recipe && (recipe.solverType === REPLAYABLE_SOLVER_TYPE ||
    /^demo-(terzaghi|consolidation)-(tet4|tet10|hex8|hex27)$/.test(recipe.simId));
}

/**
 * Refaz a malha rodando o MESMO solver determinístico com a MESMA entrada.
 *
 * O solver entra por `import()` dinâmico: assim ele não pesa no pacote das
 * rotas que só leem malha do cache.
 */
/**
 * Regenerações em voo, por execução e receita.
 *
 * A página de resultado e o palco 3D resolvem a malha cada um por si, no mesmo
 * instante: sem isto, abrir um Volve que não coube no cache disparava DUAS
 * regenerações idênticas na rota hospedada (3,6 MB de resultado cada). As duas
 * chamadas agora esperam a mesma resposta. A entrada sai do mapa quando a
 * resposta chega — não é cache de resultado, só deduplicação do pedido.
 */
const replaysInFlight = new Map<string, Promise<Awaited<ReturnType<typeof runReplay>>>>();

export function replayResult(recipe: MeshRecipe) {
  const key = JSON.stringify(recipe);
  const inFlight = replaysInFlight.get(key);
  if (inFlight) return inFlight;
  const request = runReplay(recipe).finally(() => {
    if (replaysInFlight.get(key) === request) replaysInFlight.delete(key);
  });
  replaysInFlight.set(key, request);
  return request;
}

async function runReplay(recipe: MeshRecipe) {
  const config: TerzaghiConfig = {
    geometry: recipe.geometry,
    ...(recipe.structure ? { structure: recipe.structure } : {}),
    material: recipe.material,
    solver: { total_time: recipe.totalTime, time_steps: recipe.timeSteps },
    load_magnitude: recipe.loadMagnitude,
    element_type: recipe.elementType,
  };
  const { runHostedAnalytical } = await import("@/lib/hosted-analytical-client");
  const result = await runHostedAnalytical(config, { simId: recipe.simId });
  return result;
}

export async function replayMesh(recipe: MeshRecipe): Promise<MeshPayload> {
  return (await replayResult(recipe)).mesh;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Resolução
   ═══════════════════════════════════════════════════════════════════════════ */

export type MeshSource = "cache" | "replay" | "api";

export interface MeshResolution {
  mesh: MeshPayload;
  source: MeshSource;
}

/** Extensão em X e Y de uma malha (metros). */
function footprint(mesh: MeshPayload): { x: number; y: number } {
  let xMin = Infinity,
    xMax = -Infinity,
    yMin = Infinity,
    yMax = -Infinity;
  for (let i = 0; i + 1 < mesh.vertices.length; i += 3) {
    const x = mesh.vertices[i];
    const y = mesh.vertices[i + 1];
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) return { x: 0, y: 0 };
  return { x: xMax - xMin, y: yMax - yMin };
}

/**
 * A malha que a rota devolveu é mesmo desta simulação?
 *
 * Sem parâmetros no seu store, a rota `/api/v1/simulations/[id]/mesh` não
 * responde 404: ela fabrica um bloco de 1×1×1 m com valores-padrão. Para um
 * campo de 6.000 × 4.000 m isso é o CUBO do defeito relatado — e chega com o
 * status 200 de um resultado legítimo.
 *
 * A comparação é exata, não heurística: a receita diz a planta em metros, e a
 * malha traz os vértices. Divergência acima de 5% em qualquer eixo lateral
 * significa que aquilo não é este reservatório.
 */
export function matchesRecipeFootprint(mesh: MeshPayload, recipe: MeshRecipe): boolean {
  const { x, y } = footprint(mesh);
  const okX = Math.abs(x - recipe.geometry.length) <= 0.05 * recipe.geometry.length;
  const okY = Math.abs(y - recipe.geometry.width) <= 0.05 * recipe.geometry.width;
  return okX && okY;
}

/**
 * Devolve a malha da simulação e DIZ de onde ela veio.
 *
 * Ordem: cache → regeneração → rota de API. Falha honesta quando nenhuma das
 * três produz geometria desta simulação — nunca um bloco genérico desenhado
 * como se fosse o reservatório.
 *
 * A receita é lida ANTES do cache porque é ela que responde se uma entrada
 * legada (sem `_schema`, possivelmente amostrada pela poda removida) pode ser
 * descartada em favor da regeneração. Custa uma leitura de 15 a 35 KB.
 */
export async function resolveMesh(
  simId: string,
  fetchFromApi: (id: string) => Promise<unknown>,
): Promise<MeshResolution> {
  const tried: string[] = [];
  const recipe = readRecipe(simId);
  const replayable = canReplay(recipe);

  const entry = readMeshCacheEntry(simId);
  if (entry) {
    // Entrada do esquema corrente, ou execução que ninguém consegue refazer:
    // nos dois casos o cache é a melhor cópia que existe.
    // Uma execução refazível completa tem um quadro por passo pedido mais o
    // instante inicial; entrada com menos quadros é amostra e perde para a
    // regeneração, que devolve todos.
    const expectedFrames = recipe ? recipe.timeSteps + 1 : 0;
    const complete = entry.mesh.time_steps.length >= expectedFrames;
    if ((entry.schema >= MESH_CACHE_SCHEMA && complete) || !replayable) {
      return { mesh: entry.mesh, source: "cache" };
    }
    if (entry.schema >= MESH_CACHE_SCHEMA) tried.push(
      `browser cache (${entry.mesh.time_steps.length} of ${expectedFrames} frames — ` +
        `this run can be regenerated in full)`,
    );
    else tried.push(
      `browser cache (schema ${entry.schema} entry, from before frame pruning was removed — ` +
        `it may be sampled, and this run can be regenerated in full)`,
    );
  } else {
    tried.push("browser cache (empty or incomplete)");
  }

  if (recipe && replayable) {
    try {
      const mesh = await replayMesh(recipe);
      if (isUsableMeshPayload(mesh)) return { mesh, source: "replay" };
      tried.push("regeneration from configuration (incomplete result)");
    } catch (err) {
      tried.push(
        `regeneration from configuration (${
          err instanceof Error ? err.message : String(err)
        })`,
      );
    }
  } else if (recipe) {
    tried.push(
      `regeneration unavailable — the result came from the "${
        recipe.solverType || "unknown"
      }" solver, which cannot be rerun in the browser`,
    );
  } else {
    tried.push("regeneration unavailable — this run's configuration was not found");
  }

  // A regeneração não veio. Uma malha legada AMOSTRADA desta simulação ainda é
  // geometria de verdade — melhor que o bloco genérico da rota. Ela só foi
  // preterida enquanto havia esperança de refazê-la inteira.
  if (entry && !replayable) {
    tried.push("regeneration failed; falling back to the legacy cache entry");
    return { mesh: entry.mesh, source: "cache" };
  }

  try {
    const data = await fetchFromApi(simId);
    if (isUsableMeshPayload(data)) {
      if (recipe && !matchesRecipeFootprint(data, recipe)) {
        const { x, y } = footprint(data);
        tried.push(
          `API route returned a ${x.toFixed(1)} × ${y.toFixed(1)} m mesh, while this simulation is ` +
            `${recipe.geometry.length} × ${recipe.geometry.width} m (generic block, not this reservoir)`,
        );
      } else {
        return { mesh: data, source: "api" };
      }
    } else {
      tried.push("API route returned an incomplete mesh");
    }
  } catch (err) {
    tried.push(`API route (${err instanceof Error ? err.message : String(err)})`);
  }

  throw new Error(`Unable to obtain this simulation's mesh: ${tried.join("; ")}.`);
}
