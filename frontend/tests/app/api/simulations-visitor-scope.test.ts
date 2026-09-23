/**
 * Escopo da listagem pública de simulações.
 *
 * O visualizador envia a configuração da execução para
 * `POST /api/v1/simulations/[id]/mesh` (legítimo: é assim que o servidor
 * regenera a malha de um link compartilhado), mas essa configuração ia para o
 * MESMO mapa em memória que `GET /api/v1/simulations` lista. A auditoria abriu
 * o Dashboard num navegador limpo e viu "TOTAL SIMULATIONS 10" com execuções de
 * outra pessoa, e a contagem mudando entre recargas — 8 itens numa chamada, 9
 * na seguinte — porque cada instância serverless tem o seu próprio mapa.
 *
 * Contrato: a listagem devolve só os exemplos de referência semeados; execuções
 * de visitantes continuam acessíveis POR ID (link direto) e nunca entram na
 * lista de outra pessoa nem substituem um exemplo.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/app/api/v1/solver/_solver-store", () => ({
  solverStore: { getResults: vi.fn(() => undefined), setResults: vi.fn() },
}));

import { SEED_IDS, store } from "@/app/api/_store";
import { GET as listSimulations, POST as createSimulation } from "@/app/api/v1/simulations/route";
import { POST as postMesh } from "@/app/api/v1/simulations/[id]/mesh/route";
import { GET as getSimulation } from "@/app/api/v1/simulations/[id]/route";
import { hasValidBoundaryConditions } from "@/lib/boundary-conditions";
import { isColumnGeometry } from "@/lib/geometry-type";
import type { Simulation } from "@/types/simulation";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const visitorRun = (id: string): Simulation => ({
  id,
  name: "FEM Solver — TET10",
  description: "",
  status: "completed",
  progress: 100,
  current_step: 50,
  total_steps: 50,
  geometry_type: "block",
  geometry_parameters: { length: 1, width: 1, height: 10 },
  material_properties: {
    young_modulus: 14.4e9,
    poisson_ratio: 0.2,
    permeability: 1.9e-13,
    biot_coefficient: 0.79,
    porosity: 0.21,
    fluid_viscosity: 1e-3,
  },
  boundary_conditions: { displacement: [], pressure: [] },
  solver_settings: { time_steps: 50, total_time: 10, convergence_tolerance: 1e-8, solver_type: "analytical_terzaghi" },
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
} as unknown as Simulation);

function meshRequest(body: unknown) {
  return new Request("http://localhost/api/v1/simulations/x/mesh", {
    method: "POST",
    body: JSON.stringify(body),
  }) as never;
}

beforeEach(() => {
  for (const id of Array.from(store.keys())) if (!SEED_IDS.has(id)) store.delete(id);
});

describe("GET /api/v1/simulations — public catalogue only", () => {
  it("lists exactly the seeded reference examples, before and after a visitor run", async () => {
    const before = await (await listSimulations()).json();
    expect(before).toHaveLength(SEED_IDS.size);
    expect(before.every((s: Simulation) => SEED_IDS.has(s.id))).toBe(true);

    const accepted = await postMesh(meshRequest({ simulation: visitorRun("fem-1790099572829") }), ctx("fem-1790099572829"));
    expect(accepted.status).toBe(200);

    const after = await (await listSimulations()).json();
    expect(after.map((s: Simulation) => s.id).sort()).toEqual(before.map((s: Simulation) => s.id).sort());
    expect(after.some((s: Simulation) => s.id === "fem-1790099572829")).toBe(false);
  });

  it("keeps the visitor's own run reachable by id", async () => {
    await postMesh(meshRequest({ simulation: visitorRun("fem-shared-link") }), ctx("fem-shared-link"));

    const response = await getSimulation(new Request("http://localhost/x") as never, ctx("fem-shared-link"));
    expect(response.status).toBe(200);
    expect((await response.json()).id).toBe("fem-shared-link");
  });

  it("refuses to overwrite a seeded reference example", async () => {
    const seeded = Array.from(SEED_IDS)[0];
    const original = store.get(seeded);

    const response = await postMesh(meshRequest({ simulation: visitorRun(seeded) }), ctx(seeded));

    expect(response.status).toBe(409);
    expect(store.get(seeded)).toBe(original);
  });

  it("does not list a configuration created through POST /simulations either", async () => {
    const created = await createSimulation(new Request("http://localhost/api/v1/simulations", {
      method: "POST",
      body: JSON.stringify({
        name: "Someone else's case",
        geometry_parameters: { length: 1, width: 1, height: 10 },
        material_properties: { young_modulus: 1 },
        solver_settings: { time_steps: 10 },
      }),
    }) as never);
    expect(created.status).toBe(201);
    const id = (await created.json()).id as string;

    const listed = await (await listSimulations()).json();
    expect(listed.some((s: Simulation) => s.id === id)).toBe(false);
    expect(store.has(id)).toBe(true);
  });

  /**
   * NEW-2 — o registro criado guardava `boundary_conditions: undefined` quando
   * o corpo não trazia a chave. Esse registro passava adiante e só falhava
   * depois: 422 do backend na criação, e recusa da física analítica ao pedir
   * malha ou série temporal. O que se cria aqui já nasce completo.
   */
  it("stores usable boundary conditions even when the body omits them", async () => {
    const created = await createSimulation(new Request("http://localhost/api/v1/simulations", {
      method: "POST",
      body: JSON.stringify({
        name: "No boundary conditions in the body",
        geometry_parameters: { length: 1, width: 1, height: 10 },
        material_properties: { young_modulus: 1 },
        solver_settings: { time_steps: 10 },
      }),
    }) as never);
    expect(created.status).toBe(201);

    const body = await created.json();
    expect(hasValidBoundaryConditions(body.boundary_conditions)).toBe(true);
    expect(isColumnGeometry(body.geometry_type)).toBe(true);
    expect(hasValidBoundaryConditions(store.get(body.id)?.boundary_conditions)).toBe(true);
  });
});
