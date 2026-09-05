import {describe,it,expect} from "vitest";
import {confinedConstants,confinedPoint,normalizedConsolidation,erfcPositive} from "@/lib/confined-consolidation";
import {computeTerzaghiAnalytical} from "@/lib/terzaghi-solver";
const material={young_modulus:14.4e9,poisson_ratio:.2,permeability:190e-15,biot_coefficient:.79,porosity:.21,fluid_viscosity:.001};
describe("confined Biot scientific verification",()=>{
 it("resolves the initial condition without Gibbs ringing or zeroing settlement",()=>{
  const c=confinedConstants(material),P=1e6,H=10;
  for(const z of [0,.0001,.1,.5,.999,1]){
   const r=confinedPoint(c,P,H,z,0);
   expect(r.p).toBeCloseTo(z===0?0:c.gamma*P,8);
   expect(r.uz).toBeCloseTo(H*(1-z)*(P-c.alpha*c.gamma*P)/c.Kv,14);
  }
 });
 it("matches libm erfc values and the overlap between series and heat kernels",()=>{
  const expected=[[0,1],[.1,.8875370839817152],[1,.15729920705028513],[1.5,.033894853524689274],[2,.004677734981047265],[5,1.5374597944280351e-12],[10,2.0884875837625446e-45]];
  for(const [x,y] of expected) expect(Math.abs(erfcPositive(x)-y)/y).toBeLessThan(3e-14);
  for(const z of [.001,.01,.1,.5,1]){
   const left=normalizedConsolidation(z,.001*(1-1e-10));
   const right=normalizedConsolidation(z,.001);
   expect(Math.abs(left.pressure-right.pressure)).toBeLessThan(1e-10);
   expect(Math.abs(left.integral-right.integral)).toBeLessThan(1e-10);
  }
 });
 it("obeys force balance, drainage, fixed top and the drained limit",()=>{
  const c=confinedConstants(material),P=1e6,H=10;
  for(const T of [1e-12,1e-6,.01,.5,100]){
   const t=T*H*H/c.cv;
   expect(confinedPoint(c,P,H,0,t).p).toBe(0);
   expect(confinedPoint(c,P,H,1,t).uz).toBe(0);
   for(const z of [.1,.5,.9]){
    const h=1e-5,r=confinedPoint(c,P,H,z,t);
    const strain=(confinedPoint(c,P,H,z+h,t).uz-confinedPoint(c,P,H,z-h,t).uz)/(2*h*H);
    expect(Math.abs((c.Kv*strain-c.alpha*r.p+P)/P)).toBeLessThan(1e-7);
    expect(r.vm).toBeCloseTo(Math.abs(2*c.G*strain),0);
   }
  }
  expect(confinedPoint(c,P,H,0,100*H*H/c.cv).uz).toBeCloseTo(P*H/c.Kv,14);
 });
 it("matches an independent backward-Euler finite-difference diffusion solve",()=>{
  // No analytical-series terms in this reference: solve p_T = p_zz,
  // p(0)=0, p_z(1)=0 by Thomas elimination at every time step.
  const n=160,steps=2000,T=.2,lambda=T/steps*n*n;
  let p=Array(n+1).fill(1);p[0]=0;
  for(let step=0;step<steps;step++){
   const upper=Array(n+1).fill(0),rhs=Array(n+1).fill(0);
   for(let j=1;j<=n;j++){
    const lower=j===n?-2*lambda:-lambda;
    const denom=1+2*lambda-lower*upper[j-1];
    upper[j]=(j===n?0:-lambda)/denom;
    rhs[j]=(p[j]-lower*rhs[j-1])/denom;
   }
   p=rhs;
   for(let j=n-1;j>=1;j--)p[j]-=upper[j]*p[j+1];
  }
  const error=Math.sqrt(p.reduce((s,v,j)=>s+(v-normalizedConsolidation(j/n,T).pressure)**2,0)/(n+1));
  expect(error).toBeLessThan(1e-4);
 });
 it("honours fluid compressibility, rejects invalid inputs and preserves tiny signals",async()=>{
  const water=confinedConstants(material),gas=confinedConstants({...material,fluid_bulk_modulus:1e7});
  expect(gas.gamma).toBeLessThan(water.gamma);
  expect(gas.cv).toBeLessThan(water.cv);
  expect(()=>confinedConstants({...material,poisson_ratio:.5})).toThrow();
  expect(()=>confinedConstants({...material,permeability:-1})).toThrow();
  await expect(computeTerzaghiAnalytical({solver:{time_steps:0}})).rejects.toThrow();
  const r=await computeTerzaghiAnalytical({material,load_magnitude:.001,solver:{time_steps:2,total_time:1e-10}});
  expect(r.mesh.time_steps).toEqual([0,5e-11,1e-10]);
  expect(r.mesh.fields.displacement[0].some(v=>v>0 && v<1e-9)).toBe(true);
  const stopped=await computeTerzaghiAnalytical({}, {shouldStop:()=>true});
  expect(stopped.status).toBe("stopped");
  expect(stopped.mesh.time_steps).toEqual([]);
 });
});

