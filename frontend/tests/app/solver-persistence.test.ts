/**
 * A ponta a ponta do defeito: rodar um reservatório REAL, guardar o resultado
 * e voltar a pedir a malha.
 *
 * O sintoma relatado era "rodo a simulação e vejo um cubo". A cadeia que o
 * produzia: a malha (8 a 12 MB) não cabia na cota do `localStorage` (~5 MB), a
 * gravação falhava EM SILÊNCIO, o cache ficava vazio e a única fonte restante
 * era a rota de API — que, sem parâmetros no seu store, fabrica um bloco de
 * 1×1×1 m. Estes testes prendem os dois lados: a falha de gravação vira estado
 * dito em voz alta, e a malha volta com a geometria real de qualquer forma.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { persistResultsToLocalStorage } from "@/app/solver/run-controls";
import {
  MESH_CACHE_BUDGET_BYTES,
  forgetRecipes,
  matchesRecipeFootprint,
  readMeshFromCache,
  readRecipe,
  recipeCacheKey,
  resolveMesh,
} from "@/lib/mesh-store";
import { computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { buildApiConfig } from "@/app/solver/run-controls";
import type { SimConfig, SolverResults } from "@/types/solver";
import { hostedOrEmptyFetch } from "../hosted-fetch";

const BASE_CONFIG: SimConfig = {
  length: 1,
  width: 1,
  height: 10,
  rockId: "berea-sandstone",
  fluidId: "pure-water",
  elementType: "tet10",
  timeSteps: 2,
  totalTime: 100,
  tolerance: 1e-8,
  elementSize: 0.5,
  loadMagnitude: 1e6,
};

/** Configuração apontando para um preset de geometria real do banco. */
function realReservoirConfig(reservoirId: string): SimConfig {
  const r = RESERVOIR_EXAMPLES.find((x) => x.id === reservoirId)!;
  return {
    ...BASE_CONFIG,
    reservoirId,
    length: r.geometry.length,
    width: r.geometry.width,
    height: r.geometry.height,
  };
}

/** Roda o solver de verdade — nada de malha inventada nestes testes. */
async function solve(cfg: SimConfig, simId: string): Promise<SolverResults> {
  return computeTerzaghiAnalytical(buildApiConfig(cfg), { simId });
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  forgetRecipes();
  // Mesh regeneration calls the hosted analytical ROUTE; a blanket
  // `Response("{}")` made it fail as "incomplete result". The bridge runs the
  // real handler in-process and answers every other URL with an empty 200, so
  // the mirroring POST to /api/v1/simulations/{id}/mesh stays observable here.
  fetchSpy = vi.fn(hostedOrEmptyFetch);
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("persistResultsToLocalStorage — simulação pequena (o que já funcionava)", () => {
  it(
    "guarda malha e configuração, sem aviso, e espelha a malha no servidor",
    async () => {
      const results = await solve(BASE_CONFIG, "fem-pequena");

      const outcome = persistResultsToLocalStorage("fem-pequena", results, BASE_CONFIG);

      expect(outcome.recipeStored).toBe(true);
      expect(outcome.mesh.kind).toBe("stored");
      expect(outcome.replayable).toBe(true);
      expect(outcome.warning).toBeNull();
      expect(readMeshFromCache("fem-pequena")).not.toBeNull();
      expect(readRecipe("fem-pequena")).not.toBeNull();
      // A malha coube, então continua sendo espelhada na rota como antes.
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/v1/simulations/fem-pequena/mesh",
        expect.objectContaining({ method: "POST" }),
      );
    },
    30_000,
  );

  it(
    "o cache é a fonte da malha e a rota de API nem é consultada",
    async () => {
      const results = await solve(BASE_CONFIG, "fem-pequena");
      persistResultsToLocalStorage("fem-pequena", results, BASE_CONFIG);

      const api = vi.fn();
      const res = await resolveMesh("fem-pequena", api);

      expect(res.source).toBe("cache");
      expect(api).not.toHaveBeenCalled();
    },
    30_000,
  );
});

describe("persistResultsToLocalStorage — reservatório real (o defeito)", () => {
  it(
    "diz que a malha não coube, e diz o porquê, em vez de calar",
    async () => {
      const cfg = realReservoirConfig("volve");
      const results = await solve(cfg, "fem-volve");

      const outcome = persistResultsToLocalStorage("fem-volve", results, cfg);

      // A malha não coube — e isso é DITO.
      expect(outcome.mesh.kind).toBe("too-large");
      expect(outcome.warning).toBeTruthy();
      expect(outcome.warning).toMatch(/was not saved/);
      // ...junto com o que acontece a seguir: a geometria real é refeita.
      expect(outcome.warning).toMatch(/regenerated from configuration/);
      expect(readMeshFromCache("fem-volve")).toBeNull();

      // A receita, essa sim, coube — é o que refaz a malha.
      expect(outcome.recipeStored).toBe(true);
      expect(outcome.replayable).toBe(true);
      expect(localStorage.getItem(recipeCacheKey("fem-volve"))).not.toBeNull();

      // E nada de empurrar 10 MB por `fetch` para um handler que os recusa.
      expect(fetchSpy).not.toHaveBeenCalled();
    },
    60_000,
  );

  it(
    "a malha volta com a geometria REAL do campo — nunca o cubo da rota",
    async () => {
      const cfg = realReservoirConfig("volve");
      const results = await solve(cfg, "fem-volve");
      persistResultsToLocalStorage("fem-volve", results, cfg);

      // A rota responderia o bloco sintético de 1×1×1 m que o store vazio
      // fabrica: é exatamente o cubo que o dono do projeto via na tela.
      const cuboDaRota = vi.fn(async () => ({
        vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
        cells: [0, 1, 2],
        time_steps: [0],
        fields: { pressure: [[0, 0, 0, 0]] },
      }));

      const res = await resolveMesh("fem-volve", cuboDaRota);

      expect(res.source).toBe("replay");
      expect(cuboDaRota).not.toHaveBeenCalled();

      const recipe = readRecipe("fem-volve")!;
      expect(matchesRecipeFootprint(res.mesh, recipe)).toBe(true);

      // Geologia medida, não caixa: dezenas de milhares de vértices e milhares
      // de cotas Z distintas.
      const zs = new Set<number>();
      for (let i = 2; i < res.mesh.vertices.length; i += 3) zs.add(res.mesh.vertices[i]);
      expect(res.mesh.vertices.length / 3).toBeGreaterThan(20_000);
      expect(res.mesh.vertices.length / 3).toBeLessThanOrEqual(60_000);
      expect(zs.size).toBeGreaterThan(5_000);
      expect(JSON.stringify(res.mesh).length).toBeGreaterThan(MESH_CACHE_BUDGET_BYTES);
    },
    60_000,
  );

  it(
    "executar um reservatório real NÃO apaga a execução anterior",
    async () => {
      const pequena = await solve(BASE_CONFIG, "fem-pequena");
      persistResultsToLocalStorage("fem-pequena", pequena, BASE_CONFIG);
      expect(readMeshFromCache("fem-pequena")).not.toBeNull();

      const cfg = realReservoirConfig("volve");
      const grande = await solve(cfg, "fem-volve");
      persistResultsToLocalStorage("fem-volve", grande, cfg);

      // Antes, o laço de despejo apagava até 30 execuções tentando abrir espaço
      // para 10 MB que nunca caberiam — e falhava mesmo assim.
      expect(readMeshFromCache("fem-pequena")).not.toBeNull();
      expect(readRecipe("fem-pequena")).not.toBeNull();
    },
    60_000,
  );
});
