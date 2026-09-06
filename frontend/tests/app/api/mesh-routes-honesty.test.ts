import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Contrato de honestidade das rotas de malha e sondas.
 *
 * Antes, `GET /api/v1/simulations/[id]/mesh` (e `/probes`) com o armazenamento
 * vazio FABRICAVA uma simulação "completed" de 1×1×1 m e respondia HTTP 200
 * com a malha dela — um cubo indistinguível de resultado real. Foi o cubo que
 * o dono viu ao rodar reservatórios de geometria real. A regra do projeto é
 * que ausência de dado nunca vira dado; aqui isso significa 404 com motivo.
 */

vi.mock("@/app/api/_store", () => ({ store: new Map() }));
vi.mock("@/app/api/v1/solver/_solver-store", () => ({
  solverStore: { getResults: vi.fn() },
}));

import { store } from "@/app/api/_store";
import { solverStore } from "@/app/api/v1/solver/_solver-store";
import { GET as getMesh } from "@/app/api/v1/simulations/[id]/mesh/route";
import { GET as getProbes } from "@/app/api/v1/simulations/[id]/probes/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = new Request("http://localhost/x");

describe("rotas de malha/sondas — nunca fabricam resultado", () => {
  beforeEach(() => {
    (store as Map<string, unknown>).clear();
    vi.mocked(solverStore.getResults).mockReturnValue(undefined as never);
  });

  it("malha: id desconhecido → 404 com motivo, e SEM vértices no corpo", async () => {
    const res = await getMesh(req, ctx("nao-existe"));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.reason).toBe("not_found_on_this_instance");
    // O ponto central: nenhum cubo disfarçado de dado.
    expect(body.vertices).toBeUndefined();
  });

  it("sondas: id desconhecido → 404, sem série inventada", async () => {
    const res = await getProbes(req, ctx("nao-existe"));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.reason).toBe("not_found_on_this_instance");
    expect(body.probe_lines).toBeUndefined();
  });

  it("malha: resultado do solver em memória continua sendo servido (controle)", async () => {
    vi.mocked(solverStore.getResults).mockReturnValue({
      mesh: { vertices: [0, 0, 0], cells: [], edges: [], time_steps: [0], fields: {} },
    } as never);
    const res = await getMesh(req, ctx("fem-1"));
    expect(res.status).toBe(200);
    expect((await res.json()).vertices).toEqual([0, 0, 0]);
  });

  it("malha: simulação registrada SEM geometria → 422, não cubo unitário", async () => {
    (store as Map<string, unknown>).set("s1", { id: "s1", name: "x", status: "completed" });
    const res = await getMesh(req, ctx("s1"));
    expect(res.status).toBe(422);
    expect((await res.json()).reason).toBe("missing_geometry");
  });

  it("preserva o tipo escolhido e usa a mesma fisica na malha e nas sondas", async () => {
    for (const element of ["tet4", "tet10", "hex8", "hex27"]) {
      const id=`legacy-${element}`;
      (store as Map<string, unknown>).set(id, {
        id, status:"completed", geometry_type:"cube", geometry_parameters:{length:1,width:1,height:1},
        material_properties:{}, solver_settings:{time_steps:2,total_time:1,solver_type:"analytical_terzaghi",element_type:element},
      });
      const { hydrateAnalyticalFrames } = await import('@/lib/analytical-frames');
      const mesh=hydrateAnalyticalFrames(await (await getMesh(req,ctx(id))).json());
      expect(mesh.fields.pressure).toHaveLength(3);
      const probes=await (await getProbes(req,ctx(id))).json();
      expect(mesh.element_type).toBe(element);
      const node=mesh.vertices.findIndex((v:number,i:number)=>i%3===2 && v===0);
      const sample=probes.probe_lines[0].timesteps.at(-1);
      expect(sample.displacement_z[0]).toBeCloseTo(mesh.fields.displacement.at(-1)[Math.floor(node/3)],6);
      expect(sample.pressure[0]).toBeCloseTo(mesh.fields.pressure.at(-1)[Math.floor(node/3)],1);
      expect(sample.von_mises[0]).toBeCloseTo(mesh.fields.von_mises.at(-1)[Math.floor(node/3)],1);
    }
  });

  it("prefere resultados FEM existentes mesmo quando a receita tambem existe", async () => {
    (store as Map<string, unknown>).set("fem-existing",{id:"fem-existing"});
    const probes={probe_lines:[]};
    vi.mocked(solverStore.getResults).mockReturnValue({mesh:{vertices:[1,2,3],cells:[],fields:{},time_steps:[1]},probes});
    expect((await (await getMesh(req,ctx("fem-existing"))).json()).vertices).toEqual([1,2,3]);
    expect(await (await getProbes(req,ctx("fem-existing"))).json()).toEqual(probes);
  });
});
