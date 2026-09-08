import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("@/app/api/v1/solver/_backend-proxy", () => ({
  proxyJson: vi.fn(async () => null),
  proxyToBackend: vi.fn(async () => null),
}));
import { store } from "@/app/api/_store";
import { solverStore } from "@/app/api/v1/solver/_solver-store";
import { POST as create } from "@/app/api/v1/simulations/route";
import { POST as run } from "@/app/api/v1/simulations/[id]/run/route";
import { POST as runFem } from "@/app/api/v1/solver/run/route";
import { GET as series } from "@/app/api/v1/timeseries/[id]/route";
import { analyticalSimulation } from "@/lib/analytical-simulation";
import { computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { sobolTerzaghi } from "@/lib/analytical-metrics";
import { GET as getMesh } from '@/app/api/v1/simulations/[id]/mesh/route';
import { GET as getSolverMesh } from '@/app/api/v1/solver/mesh/[id]/route';
import { isUsableMeshPayload } from '@/lib/mesh-store';

const material = { young_modulus: 1e9, poisson_ratio: 0.25, permeability: 1e-14,
  biot_coefficient: 1, porosity: 0.2, fluid_viscosity: 0.001 };
const config = { name:"Integrity test", geometry_type:"cube",
  geometry_parameters:{length:1,width:1,height:1}, material_properties:material,
  solver_settings:{solver_type:"analytical_terzaghi",element_type:"hex27",
    time_steps:4,total_time:0.5,load_magnitude:0} };
const boundedFemConfig = {
  geometry: { length: 1, width: 1, height: 1 },
  material: { ...material, fluid_bulk_modulus: 2.2e9 },
  element_type: "hex27",
  solver: { time_steps: 4, total_time: 1, tolerance: 1e-8, element_size: 0.5 },
  load_magnitude: 0,
};
const request = (body:unknown) => new NextRequest("http://localhost/api", {
  method:"POST",body:JSON.stringify(body),headers:{"Content-Type":"application/json"},
});
const ctx=(id:string)=>({params:Promise.resolve({id})});

describe("scientific result integrity", () => {
  beforeEach(()=>vi.clearAllMocks());
  it("creation is pending; completion follows an awaited calculation and zero load stays zero",async()=>{
    const response=await create(request(config));
    const sim=await response.json();
    expect(response.status).toBe(201);
    expect(sim.status).toBe("pending");
    expect(sim.completed_at).toBeUndefined();
    expect(solverStore.getResults(sim.id)).toBeNull();
    const executed=await run(request({}),ctx(sim.id));
    expect(executed.status).toBe(200);
    const result=solverStore.getResults(sim.id);
    expect(store.get(sim.id)?.status).toBe("completed");
    for(const field of Object.values(result.mesh.fields) as number[][][])
      expect(field.flat().every(x=>x===0)).toBe(true);
    for (const endpoint of [getMesh, getSolverMesh]) {
      const mesh = await (await endpoint(request({}), ctx(sim.id))).json();
      expect(isUsableMeshPayload(mesh)).toBe(true);
      expect(mesh.time_steps).toHaveLength(5);
      expect(mesh.fields.pressure).toHaveLength(5);
      expect(mesh.fields.pressure[1].length).toBe(mesh.vertices.length / 3);
      expect(mesh.fields.pressure[1].every((v: number) => v === 0)).toBe(true);
    }
    const ts=await (await series(request({}),ctx(sim.id))).json();
    expect(ts.time_series_data.times).toEqual(result.probes.probe_lines[0].timesteps.map((s:{time:number})=>s.time));
    expect(ts.time_series_data.displacement.every((x:number)=>x===0)).toBe(true);
    expect(ts.exponential_fit.tau).toBeNull();
  });
  it("unsupported FEM never receives analytical data or a completed response",async()=>{
    const sim=await (await create(request({...config,
      solver_settings:{...config.solver_settings,solver_type:"fenicsx_biot"}}))).json();
    expect((await run(request({}),ctx(sim.id))).status).toBe(422);
    expect(store.get(sim.id)?.status).toBe("failed");
    expect(solverStore.getResults(sim.id)).toBeNull();
    expect((await runFem(request(boundedFemConfig))).status).toBe(503);
  });
  it("rejects a different drainage problem instead of returning Terzaghi data",async()=>{
    const sim=store.get("demo-terzaghi-tet4")!;
    expect(()=>analyticalSimulation({...sim,boundary_conditions:{
      displacement:[{type:"displacement",face:"bottom",value:[0,0,0]}],
      pressure:[{type:"pressure",face:"left",value:0}],
    }})).toThrow("fixed top");
    expect(store.has("demo-mandel-tet4")).toBe(false);
    expect(store.has("demo-cryer-tet4")).toBe(false);
  });
  it("all nine published heightmaps compute finite fields without minimum-thickness substitution",async()=>{
    for(const reservoir of RESERVOIR_EXAMPLES.filter(r=>r.structure?.heightmap)) {
      const result=await computeTerzaghiAnalytical({
        geometry:reservoir.geometry, material:reservoir.material, structure:reservoir.structure,
        element_type:"hex8",solver:{time_steps:1,total_time:1},
      });
      for(const field of Object.values(result.mesh.fields))
        expect(field.every(frame=>frame.every(Number.isFinite)),reservoir.id).toBe(true);
    }
  },60000);
  it("changing the display element preserves the same monitoring point and history",async()=>{
    const reservoir=RESERVOIR_EXAMPLES.find(r=>r.id==="utsira-atlas")!;
    const results=[];
    for(const element_type of ["tet4","tet10","hex8","hex27"])
      results.push(await computeTerzaghiAnalytical({
        geometry:reservoir.geometry,material:reservoir.material,structure:reservoir.structure,
        element_type,solver:{time_steps:2,total_time:1},
      }));
    for(const result of results.slice(1)) expect(result.probes).toEqual(results[0].probes);
    expect(new Set(results.map(r=>r.mesh.elements![0].length))).toEqual(new Set([4,10,8,27]));
  },60000);
  it("Sobol intervals are reproducible sampling uncertainty and shrink with sample size",()=>{
    const small=sobolTerzaghi(64,123), repeat=sobolTerzaghi(64,123), large=sobolTerzaghi(1024,123);
    expect(small).toEqual(repeat);
    expect(small.nEvals).toBe(64*7);
    expect(small.perOutput.max_pressure.S1.permeability).toBe(0);
    expect(small.perOutput.max_displacement.ST.permeability).toBe(0);
    const sum=(r:typeof small)=>Object.values(r.avg).reduce((s,x)=>s+x.conf+x.ST_conf,0);
    expect(sum(large)).toBeLessThan(sum(small));
  });
});
