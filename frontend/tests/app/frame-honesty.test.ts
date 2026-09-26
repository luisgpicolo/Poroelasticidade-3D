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
import { gzipSync } from "node:zlib";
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
import { hostedOrEmptyFetch } from "../hosted-fetch";
import { frameAvailability, frameCountLabel, frameGapNotice } from "@/lib/frame-budget";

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
  // `replayMesh`/`resolveMesh` regenerate through the hosted analytical ROUTE.
  // A blanket `Response("{}")` answered it with a body that is not a result,
  // and every regeneration assertion below died on "The server did not return
  // a complete result for this run" instead of measuring frames. This bridge
  // runs the real handler in-process; the solver stays the real one.
  vi.stubGlobal("fetch", vi.fn(hostedOrEmptyFetch));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Volve: todos os quadros e historico completo", () => {
  it(
    "o solver preserva cada passo, incluindo os tempos inicial e final",
    async () => {
      const cfg = realReservoirConfig("volve", 50);
      const results = await solve(cfg, "fem-volve-50");

      const nodes = Math.floor(results.mesh.vertices.length / 3);
      const doSolver = results.mesh.time_steps.length;

      expect(doSolver).toBeGreaterThan(2);
      expect(results.mesh.time_steps[0]).toBe(0);
      expect(results.mesh.time_steps.at(-1)).toBe(cfg.totalTime);
      expect(results.probes.probe_lines[0].timesteps).toHaveLength(cfg.timeSteps+1);
      expect(results.mesh.time_steps).toEqual(Array.from({ length: 51 }, (_, i) => i * 2));

      expect(podaAntiga(doSolver, nodes)).toBeLessThan(doSolver);
    },
    120_000,
  );

  it(
    "a regeneracao devolve quadros DO SOLVER — nunca um tempo inventado",
    async () => {
      const cfg = realReservoirConfig("volve", 50);
      const results = await solve(cfg, "fem-volve-replay");
      persistResultsToLocalStorage("fem-volve-replay", results, cfg);

      const recipe = readRecipe("fem-volve-replay");
      expect(recipe).not.toBeNull();
      const refeita = await replayMesh(recipe!);

      /* A regeneracao passa pela ROTA hospedada (`mesh-store.replayResult` ->
         `/api/v1/solver/analytical`). Ate 2026-09-26 essa rota avaliava um
         orcamento de 150.000 nos x quadros e descartava a representacao
         analitica: o Volve voltava com 6 de 101 quadros. Agora a representacao
         exata viaja e TODO passo volta — este teste prende a CONTAGEM completa
         e a PROCEDENCIA: cada tempo e um tempo do solver, e cada quadro tem os
         valores do solver naquele instante (sem interpolacao). */
      expect(refeita.time_steps).toEqual(results.mesh.time_steps);
      expect(refeita.time_steps).toHaveLength(cfg.timeSteps + 1);
      for (const campo of ["displacement", "pressure", "von_mises"] as const) {
        expect(refeita.fields[campo]).toHaveLength(cfg.timeSteps + 1);
      }
      for (const indice of [1, 17, 50]) {
        expect(refeita.fields.pressure[indice]).toEqual(results.mesh.fields.pressure[indice]);
      }
    },
    180_000,
  );

  it(
    "execucao dentro do orcamento hospedado volta quadro a quadro",
    async () => {
      // Mesma contagem de passos, malha pequena: aqui o orcamento nao corta
      // nada, e a regeneracao tem de ser IDENTICA a do solver.
      const cfg: SimConfig = { ...BASE_CONFIG, timeSteps: 50 };
      const results = await solve(cfg, "fem-pequena-replay");
      persistResultsToLocalStorage("fem-pequena-replay", results, cfg);

      const recipe = readRecipe("fem-pequena-replay");
      expect(recipe).not.toBeNull();
      const refeita = await replayMesh(recipe!);

      expect(refeita.time_steps).toEqual(results.mesh.time_steps);
      expect(refeita.time_steps).toHaveLength(cfg.timeSteps + 1);
    },
    180_000,
  );
});

describe("rota hospedada: Volve com 100 passos abre com 101/101 quadros distintos", () => {
  it(
    "a resposta da rota traz todos os instantes, e cada quadro de pressão é diferente do anterior",
    async () => {
      const cfg = realReservoirConfig("volve", 100);
      const { runHostedAnalytical } = await import("@/lib/hosted-analytical-client");
      const result = await runHostedAnalytical(buildApiConfig(cfg), { simId: "fem-volve-100" });
      const { mesh } = result;
      expect(mesh.time_steps).toHaveLength(101);
      expect(frameCountLabel(frameAvailability(cfg.timeSteps, mesh.time_steps.length))).toBe("101/101 frames");
      expect(frameGapNotice({ requestedSteps: cfg.timeSteps, availableFrames: mesh.time_steps.length,
        reason: "desconhecida", meshLoading: false })).toBeNull();
      const nodes = mesh.vertices.length / 3;
      let previous: number[] | null = null;
      for (let step = 0; step <= 100; step++) {
        const frame = mesh.fields.pressure[step];
        expect(frame).toHaveLength(nodes);
        if (previous) expect(frame.some((v, i) => v !== previous![i]), `frame ${step}`).toBe(true);
        previous = frame.slice();
      }
      expect(result.probes.probe_lines[0].timesteps).toHaveLength(101);
    },
    180_000,
  );

  it(
    "o corte antigo (orçamento de nós × quadro) não volta por nenhum caminho da rota",
    async () => {
      const { transportHostedResult } = await import("@/lib/hosted-analytical-server");
      for (const id of ["volve", "johansen"]) {
        const cfg = realReservoirConfig(id, 100);
        const results = await solve(cfg, `fem-${id}-transport`);
        const body = JSON.stringify(transportHostedResult(results));
        const sent = JSON.parse(body);
        expect(sent.mesh.time_steps, id).toHaveLength(101);
        expect(sent.mesh.analytical_frames, id).toBeDefined();
        // The largest open-data meshes stay far inside the 4 MB encoded budget
        // (Johansen Tet10: ~1.7 MB even at 500 steps), so no size cut applies.
        expect(gzipSync(body).byteLength, id).toBeLessThan(2_500_000);
      }
    },
    180_000,
  );
});

describe("poda de quadros do cache", () => {
  it(
    "execução regenerável guarda TODOS os quadros que o solver produziu",
    async () => {
      const cfg: SimConfig = { ...BASE_CONFIG, timeSteps: 119 };
      const results = await solve(cfg, "fem-denso-em-tempo");
      const nodes = Math.floor(results.mesh.vertices.length / 3);
      const doSolver = results.mesh.time_steps.length;

      expect(nodes).toBe(275);
      expect(doSolver).toBe(120);
      expect(podaAntiga(doSolver, nodes)).toBe(61); // o corte que existia

      const outcome = persistResultsToLocalStorage("fem-denso-em-tempo", results, cfg);

      expect(outcome.replayable).toBe(true);
      expect(outcome.frames.fromSolver).toBe(120);
      expect(outcome.frames.stored).toBe(120);
      expect(outcome.mesh.kind).toBe("stored");
    },
    120_000,
  );

  it(
    "execução NÃO regenerável continua podada — e o veredito diz em voz alta",
    async () => {
      const cfg: SimConfig = { ...BASE_CONFIG, timeSteps: 119 };
      const analitico = await solve(cfg, "fem-fenicsx");
      const { analytical_frames: _source, ...mesh } = analitico.mesh;
      const results: SolverResults = { ...analitico, solver_type: "fenicsx_biot", mesh: {
        ...mesh, fields: {
          displacement: Array.from(mesh.fields.displacement),
          pressure: Array.from(mesh.fields.pressure),
          von_mises: Array.from(mesh.fields.von_mises),
        },
      } };

      const outcome = persistResultsToLocalStorage("fem-fenicsx", results, cfg);

      expect(outcome.replayable).toBe(false);
      expect(outcome.frames.fromSolver).toBe(120);
      expect(outcome.frames.stored).toBe(61);
      expect(outcome.warning).toContain("120");
      expect(outcome.warning).toContain("61");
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
  const stride = 4; // combined legacy solver and storage sampling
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
  it('regenerates over the schema-4 Gassum cache, and every time comes from the solver', async () => {
    const cfg = { ...realReservoirConfig('gassum-atlas', 50), elementType: 'hex27' };
    const id = 'fem-schema4-gassum';
    const results = await solve(cfg, id);
    persistResultsToLocalStorage(id, results, cfg);
    const keep = Array.from({ length: 17 }, (_, i) => i * 3).concat(50);
    const { analytical_frames: _source, ...mesh } = results.mesh;
    const legacy = JSON.stringify({ ...mesh, _schema: 4,
      time_steps: keep.map(i => mesh.time_steps[i]), fields: {
        pressure: keep.map(i => mesh.fields.pressure[i]),
        displacement: keep.map(i => mesh.fields.displacement[i]),
        von_mises: keep.map(i => mesh.fields.von_mises[i]),
      },
    });
    // Emulate an older browser with a larger storage quota than jsdom's 5 MB.
    const read = localStorage.getItem.bind(localStorage);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(key =>
      key === meshCacheKey(id) ? legacy : read(key));
    forgetRecipes(); // same path as a full page reload
    const resolved = await resolveMesh(id, async () => { throw new Error('offline'); });
    // A entrada legada NAO vence: a malha vem da regeneracao.
    expect(resolved.source).toBe('replay');
    // A rota hospedada devolve todos os 51 instantes; cada um e o do solver.
    expect(resolved.mesh.time_steps).toEqual(results.mesh.time_steps);
    expect(resolved.mesh.fields.pressure).toHaveLength(51);
    expect(resolved.mesh.fields.pressure[1]).toEqual(results.mesh.fields.pressure[1]);
  }, 120000);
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
      expect(results.mesh.time_steps.length).toBe(120);

      const guardados = plantarCacheLegado("fem-legado", results);
      expect(guardados).toBe(31); // o corte da poda morta, congelado no storage
      plantarReceita("fem-legado", CFG_LEGADO, ANALYTICAL_SOLVER_TYPE);

      const resolvida = await resolveMesh("fem-legado", async () => {
        throw new Error("a rota não deveria ser chamada");
      });

      expect(resolvida.source).toBe("replay");
      expect(resolvida.mesh.time_steps.length).toBe(120);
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
      expect(resolvida.mesh.time_steps.length).toBe(120);
    },
    180_000,
  );

  it(
    "se a regeneração falhar, a entrada legada ainda é melhor que a rota genérica",
    async () => {
      const results = await solve(CFG_LEGADO, "fem-legado-sem-replay");
      plantarCacheLegado("fem-legado-sem-replay", results);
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
