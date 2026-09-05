import { describe, expect, it } from "vitest";
import { nearestProbeStep, probeHistory, probeCsv } from "@/lib/probe-analysis";
import type { ProbeSeries } from "@/lib/resample";

const probe: ProbeSeries={positions:[0,1],timesteps:[
  {time:0,step:0,displacement_z:[0,0],pressure:[10,20],von_mises:[NaN,NaN]},
  {time:2,step:1,displacement_z:[1,2],pressure:[6,12],von_mises:[NaN,NaN]},
  {time:10,step:2,displacement_z:[2,4],pressure:[NaN,4],von_mises:[NaN,NaN]},
]};
describe("probe analysis",()=>{
  it("synchronizes by physical time rather than array index",()=>{
    expect(nearestProbeStep(probe,1.9)).toBe(1);
    expect(nearestProbeStep(probe,9)).toBe(2);
  });
  it("calculates sample statistics and derivatives using actual dt",()=>{
    const h=probeHistory(probe,"pressure");
    expect(h[0]).toEqual({time:0,min:10,max:20,mean:15,rate:null});
    expect(h[1].rate).toBeCloseTo(Math.sqrt(10));
    expect(h[2]).toEqual({time:10,min:4,max:4,mean:4,rate:1});
  });
  it("keeps missing fields and non-positive time intervals absent",()=>{
    expect(probeHistory(probe,"von_mises").every(t=>t.mean===null && t.rate===null)).toBe(true);
    expect(probeHistory({...probe,timesteps:[probe.timesteps[1],probe.timesteps[0]]},"pressure")[1].rate).toBeNull();
  });
  it("exports every time and field without invented zeros for gaps",()=>{
    const csv=probeCsv(probe);
    expect(csv.split("\n")).toHaveLength(7);
    expect(csv).toContain("10,0,2,,");
    expect(csv).not.toMatch(/NaN|undefined/);
  });
});
