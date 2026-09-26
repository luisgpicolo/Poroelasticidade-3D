import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  MESH_CACHE_BUDGET_BYTES,
  MESH_CACHE_SCHEMA,
  REPLAYABLE_SOLVER_TYPE,
  canReplay,
  describeMeshCacheOutcome,
  forgetRecipes,
  isUsableMeshPayload,
  matchesRecipeFootprint,
  meshCacheKey,
  readMeshFromCache,
  readRecipe,
  recipeCacheKey,
  recipeFromSimulation,
  rememberRecipe,
  replayMesh,
  resolveMesh,
  saveMeshToCache,
  type MeshPayload,
  type MeshRecipe,
} from "@/lib/mesh-store";
import { ANALYTICAL_SOLVER_TYPE, computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";
import { hostedFetch } from "../hosted-fetch";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";

/* ── Fixtures ──────────────────────────────────────────────────────────── */

/** Malha mínima e válida — pequena o bastante para caber no cache. */
function tinyMesh(scale = 1): MeshPayload {
  return {
    vertices: [0, 0, 0, scale, 0, 0, scale, scale, 0, 0, scale, 0],
    cells: [0, 1, 2, 0, 2, 3],
    edges: [0, 1, 1, 2, 2, 3, 3, 0],
    time_steps: [0, 1],
    fields: {
      displacement: [
        [0, 0, 0, 0],
        [1, 1, 1, 1],
      ],
      pressure: [
        [1, 1, 1, 1],
        [0, 0, 0, 0],
      ],
    },
  };
}

/** Objeto `Simulation` no formato que `run-controls` grava. */
function storedSimulation(over: Record<string, unknown> = {}) {
  return {
    id: "fem-1",
    name: "FEM Solver — TET10",
    status: "completed",
    geometry_type: "block",
    geometry_parameters: { length: 6000, width: 4000, height: 200 },
    material_properties: {
      young_modulus: 14.4e9,
      poisson_ratio: 0.2,
      permeability: 1.9e-13,
      biot_coefficient: 0.79,
      porosity: 0.21,
      fluid_viscosity: 1e-3,
    },
    solver_settings: {
      time_steps: 8,
      total_time: 100,
      convergence_tolerance: 1e-8,
      solver_type: ANALYTICAL_SOLVER_TYPE,
      element_type: "tet10",
      load_magnitude: 1e6,
    },
    _savedAt: Date.now(),
    ...over,
  };
}

/** Escritor de cache que sempre aceita (o `lsSetWithEviction` feliz). */
const acceptingWriter = (key: string, value: string) => {
  localStorage.setItem(key, value);
  return true;
};

/** Escritor que sempre estoura a cota (o `lsSetWithEviction` esgotado). */
const rejectingWriter = () => false;

beforeEach(() => {
  vi.stubGlobal("fetch", hostedFetch);
  localStorage.clear();
  forgetRecipes();
});

afterEach(() => vi.unstubAllGlobals());

/* ═══════════════════════════════════════════════════════════════════════════
   O contrato com o solver
   ═══════════════════════════════════════════════════════════════════════════ */

describe("contrato com o solver analítico", () => {
  it("o tipo refazível é exatamente o que o solver emite", () => {
    // `mesh-store` repete o literal para não arrastar o solver ao pacote
    // compartilhado; esta asserção é o que impede a divergência silenciosa.
    expect(REPLAYABLE_SOLVER_TYPE).toBe(ANALYTICAL_SOLVER_TYPE);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Cache: mede antes de escrever, e nunca cala
   ═══════════════════════════════════════════════════════════════════════════ */

describe("saveMeshToCache", () => {
  it("guarda uma malha que cabe e a devolve intacta", () => {
    const mesh = tinyMesh();
    const outcome = saveMeshToCache("fem-1", JSON.stringify(mesh), acceptingWriter);

    expect(outcome.kind).toBe("stored");
    expect(describeMeshCacheOutcome(outcome)).toBeNull();
    expect(readMeshFromCache("fem-1")).toEqual(mesh);
  });

  it("recusa uma malha acima do teto SEM tocar no armazenamento", () => {
    // A execução anterior tem de sobreviver: o laço de despejo antigo apagava
    // até 30 entradas tentando enfiar 10 MB numa cota de 5 MB — e falhava.
    saveMeshToCache("fem-antiga", JSON.stringify(tinyMesh()), acceptingWriter);

    const huge = "x".repeat(MESH_CACHE_BUDGET_BYTES + 1);
    const writer = vi.fn(acceptingWriter);
    const outcome = saveMeshToCache("fem-gigante", huge, writer);

    expect(outcome.kind).toBe("too-large");
    expect(writer).not.toHaveBeenCalled();
    expect(localStorage.getItem(meshCacheKey("fem-gigante"))).toBeNull();
    // A execução anterior continua lá.
    expect(readMeshFromCache("fem-antiga")).not.toBeNull();
  });

  it("relata a cota estourada em vez de engolir o erro", () => {
    const outcome = saveMeshToCache("fem-1", JSON.stringify(tinyMesh()), rejectingWriter);

    expect(outcome.kind).toBe("quota-exceeded");
    expect(describeMeshCacheOutcome(outcome)).toMatch(/domain quota exhausted/);
  });

  it("toda falha tem frase em PT-BR; só o sucesso é mudo", () => {
    expect(describeMeshCacheOutcome({ kind: "stored", bytes: 10 })).toBeNull();
    for (const outcome of [
      { kind: "too-large", bytes: 9e6, budget: MESH_CACHE_BUDGET_BYTES } as const,
      { kind: "quota-exceeded", bytes: 9e6 } as const,
      { kind: "unavailable" } as const,
    ]) {
      expect(describeMeshCacheOutcome(outcome)).toBeTruthy();
    }
  });
});

describe("readMeshFromCache", () => {
  it("rejeita um payload truncado (vértices sem campos)", () => {
    localStorage.setItem(
      meshCacheKey("fem-trunc"),
      JSON.stringify({ vertices: [0, 0, 0], cells: [0], _savedAt: Date.now() }),
    );
    expect(readMeshFromCache("fem-trunc")).toBeNull();
  });

  it("descarta uma entrada vencida", () => {
    localStorage.setItem(
      meshCacheKey("fem-velha"),
      JSON.stringify({ ...tinyMesh(), _savedAt: Date.now() - 25 * 60 * 60 * 1000 }),
    );
    expect(readMeshFromCache("fem-velha")).toBeNull();
  });

  it("não explode com JSON inválido", () => {
    localStorage.setItem(meshCacheKey("fem-lixo"), "{nao é json");
    expect(readMeshFromCache("fem-lixo")).toBeNull();
  });
});

describe("isUsableMeshPayload", () => {
  it("aceita a malha completa e recusa as incompletas", () => {
    expect(isUsableMeshPayload(tinyMesh())).toBe(true);
    expect(isUsableMeshPayload(null)).toBe(false);
    expect(isUsableMeshPayload({ vertices: [], cells: [1], fields: {} })).toBe(false);
    expect(isUsableMeshPayload({ vertices: [1], cells: [], fields: {} })).toBe(false);
    expect(isUsableMeshPayload({ vertices: [1], cells: [1], fields: {} })).toBe(false);
    expect(
      isUsableMeshPayload({ vertices: [1], cells: [1], fields: { p: [] } }),
    ).toBe(false);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Receita
   ═══════════════════════════════════════════════════════════════════════════ */

describe("recipeFromSimulation", () => {
  it("extrai a receita completa do objeto que o solver grava", () => {
    const recipe = recipeFromSimulation("fem-1", storedSimulation());
    expect(recipe).not.toBeNull();
    expect(recipe!.geometry).toEqual({ length: 6000, width: 4000, height: 200 });
    expect(recipe!.elementType).toBe("tet10");
    expect(recipe!.timeSteps).toBe(8);
    expect(recipe!.loadMagnitude).toBe(1e6);
    expect(canReplay(recipe)).toBe(true);
  });

  it("recusa uma simulação sem as três dimensões — meia receita erraria a geometria", () => {
    expect(
      recipeFromSimulation("fem-1", storedSimulation({ geometry_parameters: { length: 10 } })),
    ).toBeNull();
    expect(recipeFromSimulation("fem-1", null)).toBeNull();
  });

  it("não é refazível quando o resultado veio do solver FEM real", () => {
    const recipe = recipeFromSimulation(
      "fem-1",
      storedSimulation({
        solver_settings: {
          ...storedSimulation().solver_settings,
          solver_type: "fenicsx_biot",
        },
      }),
    );
    expect(canReplay(recipe)).toBe(false);
  });

  it("preserva o mapa de elevação real do preset", () => {
    const volve = RESERVOIR_EXAMPLES.find((r) => r.id === "volve")!;
    const recipe = recipeFromSimulation(
      "fem-1",
      storedSimulation({
        geometry_parameters: { ...volve.geometry, structure: volve.structure },
      }),
    );
    expect(recipe!.structure?.heightmap?.top.length).toBe(
      volve.structure.heightmap!.top.length,
    );
  });

  it("descarta uma estrutura de formato desconhecido em vez de inventar forma", () => {
    const recipe = recipeFromSimulation(
      "fem-1",
      storedSimulation({
        geometry_parameters: {
          length: 10,
          width: 10,
          height: 10,
          structure: { heightmap: { top: "nao é grade" } },
        },
      }),
    );
    expect(recipe).toBeNull();
  });
});

describe("readRecipe", () => {
  it("lê a receita gravada em poro3d_sim_<id>", () => {
    localStorage.setItem(recipeCacheKey("fem-1"), JSON.stringify(storedSimulation()));
    expect(readRecipe("fem-1")!.geometry.length).toBe(6000);
  });

  it("usa a receita da sessão quando o localStorage está cheio", () => {
    const recipe = recipeFromSimulation("fem-1", storedSimulation())!;
    rememberRecipe(recipe);
    // Nada foi gravado no localStorage — a sessão ainda sabe refazer a malha.
    expect(localStorage.getItem(recipeCacheKey("fem-1"))).toBeNull();
    expect(readRecipe("fem-1")).toEqual(recipe);
  });

  it("devolve null quando não há receita", () => {
    expect(readRecipe("fem-inexistente")).toBeNull();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   O defeito: cubo no lugar do reservatório
   ═══════════════════════════════════════════════════════════════════════════ */

describe("matchesRecipeFootprint", () => {
  const recipe = recipeFromSimulation("fem-1", storedSimulation())!;

  it("reconhece o bloco 1x1x1 que a rota fabrica como NÃO sendo o reservatório", () => {
    const cube: MeshPayload = {
      ...tinyMesh(1),
      vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
    };
    expect(matchesRecipeFootprint(cube, recipe)).toBe(false);
  });

  it("aceita a malha com a planta da simulação", () => {
    const real: MeshPayload = {
      ...tinyMesh(),
      vertices: [0, 0, 0, 6000, 0, 0, 6000, 4000, 0, 0, 4000, 0],
    };
    expect(matchesRecipeFootprint(real, recipe)).toBe(true);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Resolução
   ═══════════════════════════════════════════════════════════════════════════ */

describe("resolveMesh", () => {
  it("prefere o cache e nem chama a rota de API", async () => {
    const mesh = tinyMesh();
    saveMeshToCache("fem-1", JSON.stringify(mesh), acceptingWriter);
    const api = vi.fn();

    const res = await resolveMesh("fem-1", api);

    expect(res.source).toBe("cache");
    expect(res.mesh).toEqual(mesh);
    expect(api).not.toHaveBeenCalled();
  });

  it("regenera a malha a partir da receita quando o cache está vazio", async () => {
    localStorage.setItem(recipeCacheKey("fem-1"), JSON.stringify(storedSimulation()));
    const api = vi.fn();

    const res = await resolveMesh("fem-1", api);

    expect(res.source).toBe("replay");
    expect(api).not.toHaveBeenCalled();
    // A planta regenerada é a da simulação, não a de um bloco genérico.
    expect(matchesRecipeFootprint(res.mesh, readRecipe("fem-1")!)).toBe(true);
    // 8 passos de solver + o estado inicial t=0, como o solver sempre emite.
    // Regenerar devolve a série de tempo INTEIRA: a poda de cota, que nos
    // presets reais cortava 20 quadros para 6, deixa de existir neste caminho.
    expect(res.mesh.time_steps.length).toBe(9);
  });

  it("recusa o bloco genérico da rota e falha com o motivo", async () => {
    localStorage.setItem(recipeCacheKey("fem-1"), JSON.stringify(storedSimulation()));
    // Receita de execução FEM real: não é refazível, então cai na rota — e a
    // rota, com o store vazio, devolve o cubo de 1 m.
    localStorage.setItem(
      recipeCacheKey("fem-fem"),
      JSON.stringify(
        storedSimulation({
          solver_settings: {
            ...storedSimulation().solver_settings,
            solver_type: "fenicsx_biot",
          },
        }),
      ),
    );
    const cube: MeshPayload = {
      ...tinyMesh(),
      vertices: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
    };

    await expect(resolveMesh("fem-fem", async () => cube)).rejects.toThrow(
      /generic block, not this reservoir/,
    );
  });

  it("aceita a malha da rota quando ela é mesmo desta simulação", async () => {
    localStorage.setItem(
      recipeCacheKey("fem-fem"),
      JSON.stringify(
        storedSimulation({
          solver_settings: {
            ...storedSimulation().solver_settings,
            solver_type: "fenicsx_biot",
          },
        }),
      ),
    );
    const real: MeshPayload = {
      ...tinyMesh(),
      vertices: [0, 0, 0, 6000, 0, 0, 6000, 4000, 0, 0, 4000, 0],
    };

    const res = await resolveMesh("fem-fem", async () => real);
    expect(res.source).toBe("api");
  });

  it("sem receita, a malha da rota é aceita (link compartilhado)", async () => {
    const mesh = tinyMesh();
    const res = await resolveMesh("fem-sem-receita", async () => mesh);
    expect(res.source).toBe("api");
  });

  it("rejeita com o rastro do que foi tentado quando nada funciona", async () => {
    await expect(
      resolveMesh("fem-nada", async () => {
        throw new Error("HTTP 500");
      }),
    ).rejects.toThrow(/browser cache.*configuration.*was not found.*HTTP 500/s);
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
   Regressão medida sobre os 10 presets do banco
   ═══════════════════════════════════════════════════════════════════════════ */

async function runPreset(id: string, timeSteps = 20) {
  const r = RESERVOIR_EXAMPLES.find((x) => x.id === id)!;
  const result = await computeTerzaghiAnalytical(
    {
      geometry: r.geometry,
      structure: r.structure,
      material: r.material,
      solver: { time_steps: timeSteps, total_time: 100 },
      load_magnitude: 1e6,
      element_type: "tet10",
    },
    { simId: `fem-${id}` },
  );
  return result.mesh as MeshPayload;
}

/** Quantas cotas Z distintas — mede se a geometria é relevo ou caixa plana. */
function distinctZ(mesh: MeshPayload): number {
  const zs = new Set<number>();
  for (let i = 2; i < mesh.vertices.length; i += 3) zs.add(mesh.vertices[i]);
  return zs.size;
}

const PARAMETRICOS = ["ekofisk", "lula-tupi", "ghawar-arab-d", "prudhoe-bay", "forties"];
const REAIS = ["groningen", "norne", "volve", "namorado-unisim", "johansen"];

describe("presets paramétricos — continuam cabendo no cache", () => {
  // A malha vai INTEIRA para o cache: a poda de quadros saiu do caminho
  // regenerável (ver `run-controls.persistResultsToLocalStorage`). Medido, ela
  // já era inócua nestes cinco — o orçamento do solver entrega 51 quadros e a
  // poda tolerava 60 —, então o payload aqui é byte a byte o de antes.
  it.each(PARAMETRICOS)("%s cabe no orçamento e é guardado", async (id) => {
    const mesh = await runPreset(id, 50);
    const outcome = saveMeshToCache(`fem-${id}`, JSON.stringify(mesh), acceptingWriter);

    expect(outcome.kind).toBe("stored");
    expect(readMeshFromCache(`fem-${id}`)).not.toBeNull();
  }, 30_000);
});

/** Receita de um preset real, com o mapa de elevação medido. */
function realPresetRecipe(id: string, timeSteps: number): MeshRecipe {
  const r = RESERVOIR_EXAMPLES.find((x) => x.id === id)!;
  return recipeFromSimulation(
    `fem-${id}`,
    storedSimulation({
      geometry_parameters: { ...r.geometry, structure: r.structure },
      material_properties: r.material,
      solver_settings: { ...storedSimulation().solver_settings, time_steps: timeSteps },
    }),
  )!;
}

describe("presets de geometria real — não cabem, mas a geometria não se perde", () => {
  // Dois passos bastam: a prova abaixo é sobre a GEOMETRIA, que não depende do
  // número de passos. Rodar 20 passos aqui só queimaria CPU.
  it.each(REAIS)(
    "%s: o resultado completo nao cabe e preserva a execucao vizinha",
    async (id) => {
      saveMeshToCache("fem-vizinha", JSON.stringify(tinyMesh()), acceptingWriter);

      const mesh = await runPreset(id, 2);

      // Quadratic topology now respects a node budget. Check the actual
      // complete payload instead of assuming a fixed tessellation size.
      expect(JSON.stringify(mesh).length).toBeGreaterThan(MESH_CACHE_BUDGET_BYTES);

      const outcome = saveMeshToCache(`fem-${id}`, JSON.stringify(mesh), acceptingWriter);
      expect(outcome.kind).toBe("too-large");
      expect(readMeshFromCache("fem-vizinha")).not.toBeNull();
    },
    60_000,
  );

  it(
    "a malha do Volve é refeita com o relevo real, não como caixa",
    async () => {
      const recipe = realPresetRecipe("volve", 2);

      const replayed = await replayMesh(recipe);

      // Geologia, não caixa: milhares de cotas Z distintas.
      expect(replayed.vertices.length / 3).toBeGreaterThan(20_000);
      expect(replayed.vertices.length / 3).toBeLessThanOrEqual(60_000);
      expect(distinctZ(replayed)).toBeGreaterThan(5_000);
      // E é a planta do campo, não o cubo de 1 m da rota.
      expect(matchesRecipeFootprint(replayed, recipe)).toBe(true);
      // Não caberia no cache — por isso a regeneração é o caminho.
      expect(JSON.stringify(replayed).length).toBeGreaterThan(MESH_CACHE_BUDGET_BYTES);
    },
    60_000,
  );

  it(
    "regenerar é determinístico: mesma receita, mesma geometria e mesmos campos",
    async () => {
      const recipe = realPresetRecipe("volve", 2);

      const a = await replayMesh(recipe);
      const b = await replayMesh(recipe);

      expect(a.vertices).toEqual(b.vertices);
      expect(a.cells).toEqual(b.cells);
      expect(a.fields.pressure).toEqual(b.fields.pressure);
    },
    60_000,
  );
});

describe("regeneration shared by the page and the 3D stage", () => {
  it("two simultaneous resolutions of the same run send ONE hosted request", async () => {
    localStorage.setItem(recipeCacheKey("fem-1"), JSON.stringify(storedSimulation()));
    const spy = vi.fn(hostedFetch);
    vi.stubGlobal("fetch", spy);
    const api = vi.fn();

    const [page, stage] = await Promise.all([resolveMesh("fem-1", api), resolveMesh("fem-1", api)]);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(page.source).toBe("replay");
    expect(stage.mesh.time_steps).toEqual(page.mesh.time_steps);
    expect(page.mesh.time_steps).toHaveLength(9);
    // Once answered, the request is not a result cache: a later visit asks again.
    await resolveMesh("fem-1", api);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("a current-schema cache entry with fewer frames than requested loses to regeneration", async () => {
    localStorage.setItem(recipeCacheKey("fem-1"), JSON.stringify(storedSimulation()));
    // 2 frames for 8 requested steps, stamped with the current schema.
    localStorage.setItem(meshCacheKey("fem-1"), JSON.stringify({ ...tinyMesh(), _schema: MESH_CACHE_SCHEMA, _savedAt: Date.now() }));

    const res = await resolveMesh("fem-1", vi.fn());

    expect(res.source).toBe("replay");
    expect(res.mesh.time_steps).toHaveLength(9);
  });
});
