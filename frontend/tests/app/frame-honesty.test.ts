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
} from "@/app/solver/run-controls";
import { forgetRecipes, readRecipe, replayMesh } from "@/lib/mesh-store";
import { computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";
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

describe("o sintoma: Volve com 50 passos abre em F 0/6", () => {
  it(
    "o solver entrega 7 quadros para 50 passos — e a poda de quadros NÃO é a causa",
    async () => {
      const cfg = realReservoirConfig("volve", 50);
      const results = await solve(cfg, "fem-volve-50");

      const nodes = Math.floor(results.mesh.vertices.length / 3);
      const doSolver = results.mesh.time_steps.length;

      // O que a tela mostra: `F 0/{doSolver - 1}` — o `6` do relato.
      expect(doSolver - 1).toBe(6);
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
    "a regeneração devolve exatamente os mesmos 7 quadros — não é o cache podado",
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
      expect(refeita.time_steps.length).toBe(7);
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

      expect(nodes).toBe(54);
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
        "Animação reduzida para caber no navegador.",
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
      expect(persistenceHeadline(outcome)).toBe("Resultado não guardado no navegador.");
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
