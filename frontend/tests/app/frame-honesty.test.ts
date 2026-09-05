/**
 * Quadros de animação: o que foi PEDIDO contra o que EXISTE.
 *
 * O sintoma relatado: rodar o preset Volve com **50 passos** abre a simulação
 * mostrando `F 0/6 · 50 passos`. A tela afirma 50 e entrega 7 quadros, sem
 * dizer uma palavra — exatamente o que a seção "Dado honesto" do `DESIGN.md`
 * proíbe.
 *
 * Estes testes rodam o SOLVER DE VERDADE. Nenhum número aqui é inventado, e é
 * de propósito: a causa só aparece quando se mede quem corta os quadros.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  buildApiConfig,
  persistenceHeadline,
  persistResultsToLocalStorage,
  resolveMaterial,
} from "@/app/solver/run-controls";
import {
  MESH_CACHE_SCHEMA,
  forgetRecipes,
  meshCacheKey,
  readRecipe,
  recipeCacheKey,
  replayMesh,
  resolveMesh,
} from "@/lib/mesh-store";
import { ANALYTICAL_SOLVER_TYPE, computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import type { SimConfig, SolverResults } from "@/types/solver";

const BASE_CONFIG: SimConfig = {
  length: 1,
  width: 1,
  height: 10,
  rockId: "berea-sandstone",
  fluidId: "pure-water",
  elementType: "tet10",
  timeSteps: 50,
  totalTime: 100,
  tolerance: 1e-8,
  elementSize: 0.5,
  loadMagnitude: 1e6,
};

function realReservoirConfig(reservoirId: string, timeSteps: number): SimConfig {
  const r = RESERVOIR_EXAMPLES.find((x) => x.id === reservoirId)!;
  return {
    ...BASE_CONFIG,
    reservoirId,
    timeSteps,
    length: r.geometry.length,
    width: r.geometry.width,
    height: r.geometry.height,
  };
}

async function solve(cfg: SimConfig, simId: string): Promise<SolverResults> {
  return computeTerzaghiAnalytical(buildApiConfig(cfg), { simId });
}

/** Reaplica a poda de quadros que `run-controls` aplicava em TODA execução. */
function podaAntiga(frames: number, nodes: number): number {
  const MAX_VIZ_STEPS = Math.max(12, Math.min(60, Math.floor(220_000 / (3 * nodes))));
  const stride = Math.max(1, Math.ceil(frames / MAX_VIZ_STEPS));
  const keep: number[] = [];
  for (let i = 0; i < frames; i += stride) keep.push(i);
  if (frames > 0 && keep[keep.length - 1] !== frames - 1) keep.push(frames - 1);
  return keep.length;
}

beforeEach(() => {
  localStorage.clear();
  forgetRecipes();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Volve: animacao amostrada e historico completo", () => {
  it(
    "o solver amostra a animacao e preserva os tempos inicial e final",
    async () => {
      const cfg = realReservoirConfig("volve", 50);
      const results = await solve(cfg, "fem-volve-50");

      const nodes = Math.floor(results.mesh.vertices.length / 3);
      const doSolver = results.mesh.time_steps.length;

      // O que a tela mostra: `F 0/{doSolver - 1}` — o `6` do relato.
      expect(doSolver).toBeGreaterThan(2);
      expect(results.mesh.time_steps[0]).toBe(0);
      expect(results.mesh.time_steps.at(-1)).toBe(cfg.totalTime);
      expect(results.probes.probe_lines[0].timesteps).toHaveLength(cfg.timeSteps+1);
      // Uma execução completa teria 51 quadros (50 passos + o instante t=0).
      expect(doSolver).toBeLessThan(cfg.timeSteps + 1);

      // A hipótese do enunciado era o registro podado. Medido: a poda de
      // `run-controls` é INÓCUA aqui — o orçamento do próprio solver já cortou
      // 51 para 7, e 7 está abaixo do piso de 12 quadros da poda.
      expect(podaAntiga(doSolver, nodes)).toBe(doSolver);
    },
    120_000,
  );

  it(
    "a regeneracao devolve os mesmos quadros do solver",
    async () => {
      const cfg = realReservoirConfig("volve", 50);
      const results = await solve(cfg, "fem-volve-replay");
      persistResultsToLocalStorage("fem-volve-replay", results, cfg);

      const recipe = readRecipe("fem-volve-replay");
      expect(recipe).not.toBeNull();
      const refeita = await replayMesh(recipe!);

      // Mesma função, mesma entrada: a regeneração não recupera quadro nenhum,
      // porque quem cortou foi o orçamento de amostras do solver.
      expect(refeita.time_steps).toEqual(results.mesh.time_steps);
      expect(refeita.time_steps.length).toBeLessThan(cfg.timeSteps+1);
    },
    180_000,
  );
});

describe("poda de quadros do cache", () => {
  it(
    "execução regenerável guarda TODOS os quadros que o solver produziu",
    async () => {
      // Malha minúscula (54 nós, ~90 KB) com muitos passos: é o único regime em
      // que a poda de `run-controls` realmente cortava — e é justamente onde
      // não existe pressão de cota nenhuma. Ela derrubava 61 quadros para 31.
      const cfg: SimConfig = { ...BASE_CONFIG, timeSteps: 119 };
      const results = await solve(cfg, "fem-denso-em-tempo");
      const nodes = Math.floor(results.mesh.vertices.length / 3);
      const doSolver = results.mesh.time_steps.length;

      // Tet10 includes midside nodes, unlike the old 54-corner display.
      expect(nodes).toBe(275);
      expect(doSolver).toBe(61);
      expect(podaAntiga(doSolver, nodes)).toBe(31); // o corte que existia

      const outcome = persistResultsToLocalStorage("fem-denso-em-tempo", results, cfg);

      expect(outcome.replayable).toBe(true);
      expect(outcome.frames.fromSolver).toBe(61);
      expect(outcome.frames.stored).toBe(61);
      expect(outcome.mesh.kind).toBe("stored");
    },
    120_000,
  );

  it(
    "execução NÃO regenerável continua podada — e o veredito diz em voz alta",
    async () => {
      const cfg: SimConfig = { ...BASE_CONFIG, timeSteps: 119 };
      const analitico = await solve(cfg, "fem-fenicsx");
      // Mesma malha, outro produtor: `fenicsx_biot` não é refeito no navegador,
      // então o cache é a única cópia durável e a poda ainda vale a pena.
      const results: SolverResults = { ...analitico, solver_type: "fenicsx_biot" };

      const outcome = persistResultsToLocalStorage("fem-fenicsx", results, cfg);

      expect(outcome.replayable).toBe(false);
      expect(outcome.frames.fromSolver).toBe(61);
      expect(outcome.frames.stored).toBe(31);
      expect(outcome.warning).toContain("31");
      expect(outcome.warning).toContain("61");
      // A malha FOI guardada — só que menor. O painel não pode dizer o
      // contrário só porque existe um aviso.
      expect(outcome.mesh.kind).toBe("stored");
      expect(persistenceHeadline(outcome)).toBe(
        "Animation reduced to fit in browser storage.",
      );
    },
    120_000,
  );

  it(
    "quando nada foi guardado, o painel continua dizendo exatamente isso",
    async () => {
      const cfg = realReservoirConfig("volve", 50);
      const results = await solve(cfg, "fem-volve-titulo");
      const outcome = persistResultsToLocalStorage("fem-volve-titulo", results, cfg);

      expect(outcome.mesh.kind).toBe("too-large");
      expect(persistenceHeadline(outcome)).toBe("Result was not saved in browser storage.");
    },
    120_000,
  );

  it(
    "presets paramétricos continuam sendo guardados, agora com a animação inteira",
    async () => {
      for (const id of ["ekofisk", "lula-tupi", "ghawar-arab-d", "prudhoe-bay", "forties"]) {
        const cfg = realReservoirConfig(id, 50);
        const results = await solve(cfg, `fem-${id}`);
        const outcome = persistResultsToLocalStorage(`fem-${id}`, results, cfg);

        expect(outcome.mesh.kind, id).toBe("stored");
        expect(outcome.frames.stored, id).toBe(outcome.frames.fromSolver);
        expect(outcome.warning, id).toBeNull();
      }
    },
    180_000,
  );

  it(
    "os benchmarks (Terzaghi 100 passos, Mandel 200) continuam cabendo e íntegros",
    async () => {
      // Geometria e contagem de passos dos presets de `lib/scenario-presets`.
      const casos: Array<[string, SimConfig]> = [
        ["terzaghi", { ...BASE_CONFIG, length: 1, width: 1, height: 10, timeSteps: 100 }],
        ["mandel", { ...BASE_CONFIG, length: 10, width: 2, height: 1, timeSteps: 200 }],
        ["cryer", { ...BASE_CONFIG, length: 1, width: 1, height: 1, timeSteps: 100 }],
      ];
      for (const [nome, cfg] of casos) {
        const results = await solve(cfg, `fem-${nome}`);
        const outcome = persistResultsToLocalStorage(`fem-${nome}`, results, cfg);

        expect(outcome.mesh.kind, nome).toBe("stored");
        expect(outcome.frames.stored, nome).toBe(outcome.frames.fromSolver);
        expect(outcome.warning, nome).toBeNull();
      }
    },
    180_000,
  );

  it(
    "o registro gravado guarda os passos PEDIDOS, não a contagem de quadros",
    async () => {
      const cfg = realReservoirConfig("volve", 50);
      const results = await solve(cfg, "fem-volve-registro");
      persistResultsToLocalStorage("fem-volve-registro", results, cfg);

      const raw = localStorage.getItem("poro3d_sim_fem-volve-registro");
      expect(raw).not.toBeNull();
      const sim = JSON.parse(raw!) as {
        total_steps: number;
        current_step: number;
        solver_settings: { time_steps: number };
      };
      // `/simulations` rotula esse par como "passos". Escrever 7 ali era
      // chamar quadro de passo — a mesma mentira, em outra tela.
      expect(sim.total_steps).toBe(50);
      expect(sim.current_step).toBe(50);
      expect(sim.solver_settings.time_steps).toBe(50);
    },
    120_000,
  );
});

/* ═══════════════════════════════════════════════════════════════════════════
   Rodada de conserto 1 — o cache escrito pelo código ANTIGO
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Malha exatamente como a poda REMOVIDA a gravava: sem carimbo de esquema.
 * É o que está no `localStorage` de quem rodou o app antes deste conserto.
 */
function plantarCacheLegado(simId: string, results: SolverResults): number {
  const m = results.mesh;
  const nodes = Math.floor(m.vertices.length / 3);
  const MAX_VIZ_STEPS = Math.max(12, Math.min(60, Math.floor(220_000 / (3 * nodes))));
  const stride = Math.max(1, Math.ceil(m.time_steps.length / MAX_VIZ_STEPS));
  const keep: number[] = [];
  for (let i = 0; i < m.time_steps.length; i += stride) keep.push(i);
  if (keep[keep.length - 1] !== m.time_steps.length - 1) keep.push(m.time_steps.length - 1);
  const fields: Record<string, number[][]> = {};
  for (const nome of Object.keys(m.fields)) {
    fields[nome] = keep.map((i) => (m.fields[nome] as number[][])[i]);
  }
  localStorage.setItem(
    meshCacheKey(simId),
    JSON.stringify({
      vertices: m.vertices,
      cells: m.cells,
      edges: m.edges,
      time_steps: keep.map((i) => m.time_steps[i]),
      fields,
      _savedAt: Date.now(), // sem `_schema`: é a marca da entrada legada
    }),
  );
  return keep.length;
}

/** Receita gravada como o solver grava, com o tipo de solver escolhido. */
function plantarReceita(simId: string, cfg: SimConfig, solverType: string): void {
  localStorage.setItem(
    recipeCacheKey(simId),
    JSON.stringify({
      id: simId,
      geometry_parameters: { length: cfg.length, width: cfg.width, height: cfg.height },
      material_properties: resolveMaterial(cfg),
      solver_settings: {
        time_steps: cfg.timeSteps,
        total_time: cfg.totalTime,
        solver_type: solverType,
        element_type: cfg.elementType,
        load_magnitude: cfg.loadMagnitude,
      },
    }),
  );
}

describe("cache podado pelo código antigo não pode vencer a regeneração", () => {
  // 1×1×10 com hex8 dá 81 nós; 119 passos dão 61 quadros do solver, e a poda
  // REMOVIDA guardava 31. É o cenário que a revisão executou.
  const CFG_LEGADO: SimConfig = {
    ...BASE_CONFIG,
    elementType: "hex8",
    length: 1,
    width: 1,
    height: 10,
    timeSteps: 119,
  };

  it(
    "execução regenerável: a entrada sem esquema é recusada e a malha é refeita inteira",
    async () => {
      const results = await solve(CFG_LEGADO, "fem-legado");
      expect(Math.floor(results.mesh.vertices.length / 3)).toBe(81);
      expect(results.mesh.time_steps.length).toBe(61);

      const guardados = plantarCacheLegado("fem-legado", results);
      expect(guardados).toBe(31); // o corte da poda morta, congelado no storage
      plantarReceita("fem-legado", CFG_LEGADO, ANALYTICAL_SOLVER_TYPE);

      const resolvida = await resolveMesh("fem-legado", async () => {
        throw new Error("a rota não deveria ser chamada");
      });

      expect(resolvida.source).toBe("replay");
      expect(resolvida.mesh.time_steps.length).toBe(61);
    },
    180_000,
  );

  it(
    "execução NÃO regenerável: a entrada legada continua valendo — é a única cópia",
    async () => {
      const results = await solve(CFG_LEGADO, "fem-legado-fenicsx");
      plantarCacheLegado("fem-legado-fenicsx", results);
      plantarReceita("fem-legado-fenicsx", CFG_LEGADO, "fenicsx_biot");

      const resolvida = await resolveMesh("fem-legado-fenicsx", async () => {
        throw new Error("a rota não deveria ser chamada");
      });

      expect(resolvida.source).toBe("cache");
      expect(resolvida.mesh.time_steps.length).toBe(31);
    },
    180_000,
  );

  it(
    "cache escrito por ESTE código carrega o esquema e continua sendo preferido",
    async () => {
      const results = await solve(CFG_LEGADO, "fem-atual");
      const outcome = persistResultsToLocalStorage("fem-atual", results, CFG_LEGADO);
      expect(outcome.mesh.kind).toBe("stored");

      const bruto = JSON.parse(localStorage.getItem(meshCacheKey("fem-atual"))!) as {
        _schema?: number;
      };
      expect(bruto._schema).toBe(MESH_CACHE_SCHEMA);

      const resolvida = await resolveMesh("fem-atual", async () => {
        throw new Error("a rota não deveria ser chamada");
      });
      expect(resolvida.source).toBe("cache");
      expect(resolvida.mesh.time_steps.length).toBe(61);
    },
    180_000,
  );

  it(
    "se a regeneração falhar, a entrada legada ainda é melhor que a rota genérica",
    async () => {
      const results = await solve(CFG_LEGADO, "fem-legado-sem-replay");
      plantarCacheLegado("fem-legado-sem-replay", results);
      // Receita sem as três dimensões: `recipeFromSimulation` devolve `null`,
      // então não há regeneração possível.
      localStorage.setItem(
        recipeCacheKey("fem-legado-sem-replay"),
        JSON.stringify({ id: "fem-legado-sem-replay", solver_settings: {} }),
      );

      const resolvida = await resolveMesh("fem-legado-sem-replay", async () => {
        throw new Error("rota fora do ar");
      });

      expect(resolvida.source).toBe("cache");
      expect(resolvida.mesh.time_steps.length).toBe(31);
    },
    180_000,
  );
});
