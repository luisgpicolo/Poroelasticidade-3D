import { describe, expect, it } from "vitest";
import { buildReservoirPreview, projectReservoirPreview, sampleReservoirColumn } from "@/lib/reservoir-geometry";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { computeTerzaghiAnalytical } from "@/lib/terzaghi-solver";

describe("reservoir preview geometry",()=>{
  it("preserves the baked active footprint for every open-data model",()=>{
    const real=RESERVOIR_EXAMPLES.filter(r=>r.structure.heightmap);
    expect(real).toHaveLength(9);
    for(const r of real) {
      const map=r.structure.heightmap!;
      const preview=buildReservoirPreview(r.geometry,r.structure);
      expect(preview.activeCells).toBe(map.active!.flat().filter(v=>v>0).length);
      expect(preview.faces.length).toBeGreaterThan(preview.activeCells*2);
      expect(preview.faces.flatMap(f=>f.points.flat()).every(Number.isFinite)).toBe(true);
      const projected=projectReservoirPreview(preview,r.geometry,-35,4);
      expect(projected.every(f=>!f.path.includes("NaN"))).toBe(true);
    }
  });
  it("matches the solver top surface and thickness, including masked cells",async()=>{
    const structure={heightmap:{top:[[1,3,5],[2,4,6],[3,5,7]],thickness:[[2,4,6],[3,5,7],[4,6,8]],active:[[1,0],[1,1]]}};
    const geometry={length:12,width:8,height:5};
    const result=await computeTerzaghiAnalytical({geometry,structure,solver:{time_steps:1,total_time:1}});
    const vertices=result.mesh.vertices;
    const zs:number[]=[];
    for(let i=0;i<vertices.length;i+=3) if(vertices[i]===0 && vertices[i+1]===0) zs.push(vertices[i+2]);
    const column=sampleReservoirColumn(structure,geometry.height,0,0);
    expect(Math.max(...zs)-Math.min(...zs)).toBeCloseTo(column.thickness,8);
    expect(buildReservoirPreview(geometry,structure).activeCells).toBe(3);
  });
  it("updates the custom block dimensions without a reservoir preset",()=>{
    const model=buildReservoirPreview({length:4,width:3,height:12});
    expect(Math.max(...model.faces.flatMap(f=>f.points.map(p=>p[2])))-model.base).toBe(12);
    expect(sampleReservoirColumn(undefined,12,0.5,0.5)).toEqual({top:12,thickness:12});
  });
});
