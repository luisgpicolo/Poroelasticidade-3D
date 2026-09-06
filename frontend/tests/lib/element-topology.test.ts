import { describe, expect, it } from "vitest";
import { buildElementTopology, resolveElementType, surfaceEdges, ELEMENT_IDS } from "@/lib/element-topology";
import { computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";

const cube=[0,0,0,1,0,0,1,1,0,0,1,0,0,0,1,1,0,1,1,1,1,0,1,1];
const hex=[[0,1,2,3,4,5,6,7]];
describe("finite element display topology",()=>{
  it("preserves selected types and recovers legacy demo suffixes",()=>{
    for(const type of ELEMENT_IDS) expect(resolveElementType(undefined,`demo-terzaghi-${type}`)).toBe(type);
    expect(resolveElementType("tet10","demo-hex8")).toBe("tet10");
  });
  it("constructs true 4/10/8/27-node connectivity with shared quadratic nodes",()=>{
    for(const [type,size,count,nodes] of [["tet4",4,6,8],["tet10",10,6,27],["hex8",8,1,8],["hex27",27,1,27]] as const) {
      const vertices=[...cube];
      const mesh=buildElementTopology(vertices,hex,type);
      expect(mesh.elements).toHaveLength(count);
      expect(mesh.elements.every(e=>e.length===size && new Set(e).size===size)).toBe(true);
      expect(vertices.length/3).toBe(nodes);
      expect(mesh.edges.every(i=>Number.isInteger(i)&&i>=0&&i<nodes)).toBe(true);
    }
    const tet=buildElementTopology([...cube],hex,"tet4");
    const hexa=buildElementTopology([...cube],hex,"hex8");
    expect(tet.edges.length).toBeGreaterThan(hexa.edges.length);
    expect(hexa.edges).toHaveLength(24);
  });
  it("retains triangular diagonals in legacy surface payloads",()=>{
    expect(surfaceEdges([3,0,1,2,3,0,2,3])).toHaveLength(10);
  });
  it("exports the selected topology and a field sample for every node",async()=>{
    for(const type of ELEMENT_IDS) {
      const result=await computeTerzaghiAnalytical({element_type:type,geometry:{length:1,width:1,height:10},solver:{time_steps:2,total_time:1}});
      expect(result.mesh.element_type).toBe(type);
      expect(result.mesh.elements?.[0]).toHaveLength(Number(type.replace(/\D/g,"")));
      for(const steps of Object.values(result.mesh.fields)) expect(steps.every(row=>row.length===result.mesh.vertices.length/3&&row.every(Number.isFinite))).toBe(true);
      expect(result.probes.probe_lines[0].timesteps).toHaveLength(3);
    }
  });
  it("retains every time in both the animation and probe history",async()=>{
    const result=await computeTerzaghiAnalytical({solver:{time_steps:120,total_time:12}});
    expect(result.mesh.time_steps).toHaveLength(121);
    expect(result.mesh.time_steps).toEqual(result.probes.probe_lines[0].timesteps.map(t => t.time));
    expect(result.probes.probe_lines[0].timesteps).toHaveLength(121);
    expect(result.probes.probe_lines[0].timesteps.at(-1)?.time).toBe(12);
  });
  it("keeps quadratic-node fields inside the column on warped thin formations",async()=>{
    const structure={heightmap:{top:[[0,100,0],[40,0,100],[0,60,0]],thickness:[[1,2,1],[2,1,2],[1,2,1]]}};
    for(const element_type of ["tet10","hex27"]) {
      const result=await computeTerzaghiAnalytical({geometry:{length:1000,width:1000,height:2},structure,element_type,solver:{time_steps:2,total_time:1}});
      for(const values of result.mesh.fields.displacement) {
        expect(Math.min(...values)).toBeGreaterThanOrEqual(-1e-8);
        expect(Math.max(...values)).toBeLessThan(1e-3);
      }
    }
  });
});
