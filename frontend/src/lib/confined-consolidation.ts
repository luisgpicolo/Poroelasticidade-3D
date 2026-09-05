/** Confined Biot consolidation. SI units; compression P0 >= 0; z=0 drained,
 * z=H fixed and sealed. Independent vertical columns are not a 3D FEM solve.
 * See docs/scientific-audit.md for equations, tolerances and validation. */
export interface ConfinedMaterial {
  young_modulus: number;
  poisson_ratio: number;
  permeability: number;
  biot_coefficient: number;
  porosity: number;
  fluid_viscosity: number;
  fluid_bulk_modulus?: number;
  grain_bulk_modulus?: number;
}

export function confinedConstants(m: ConfinedMaterial) {
  const {young_modulus:E, poisson_ratio:nu, permeability:k,
    biot_coefficient:alpha, porosity:phi, fluid_viscosity:viscosity} = m;
  const Kf = m.fluid_bulk_modulus ?? 2.2e9;
  const Ks = m.grain_bulk_modulus ?? 36e9;
  if (![E,nu,k,alpha,phi,viscosity,Kf,Ks].every(Number.isFinite) ||
      E <= 0 || nu <= -1 || nu >= 0.5 || k < 0 || alpha < 0 || alpha > 1 ||
      phi <= 0 || phi >= 1 || viscosity <= 0 || Kf <= 0 || Ks <= 0)
    throw new Error("Invalid poroelastic material: check SI units and physical ranges");
  const G = E / (2 * (1 + nu));
  const Kv = E * (1 - nu) / ((1 + nu) * (1 - 2 * nu));
  const inverseM = phi / Kf + (alpha - phi) / Ks;
  if (!(inverseM > 0)) throw new Error("Biot storage must be positive");
  const storage = inverseM + alpha * alpha / Kv;
  return { G, Kv, inverseM, storage, cv:k / (viscosity * storage),
    gamma:alpha / (Kv * inverseM + alpha * alpha), alpha, Kf, Ks };
}

// Complementary error function for x >= 0, evaluated through the regularized
// gamma series/continued fraction (a=1/2). Relative convergence 2e-15.
export function erfcPositive(x: number): number {
  if (x === 0) return 1;
  if (x > 27) return 0; // Below double-precision representability.
  const xx = x*x;
  const factor = Math.exp(-xx) * x / Math.sqrt(Math.PI);
  if (x < 1.5) {
    let term = 2, sum = term;
    for (let n=1;n<200;n++) {
      term *= xx / (n+0.5); sum += term;
      if (Math.abs(term) < Math.abs(sum)*2e-15) break;
    }
    return 1-factor*sum;
  }
  let b=xx+0.5, c=1e300, d=1/b, h=d;
  for (let n=1;n<200;n++) {
    const an=-n*(n-0.5); b+=2;
    d=an*d+b; c=b+an/c; d=1/d;
    const delta=d*c; h*=delta;
    if (Math.abs(delta-1)<2e-15) break;
  }
  return factor*h;
}

/** p/p_initial and integral_z^1(p/p_initial) ds.
 * The initial condition is exact. At T < 0.001, reflected heat kernels avoid
 * Fourier ringing; omitted images are < exp(-1000). At later times, the
 * Fourier tail is exponentially bounded (exp(-40) before coefficients). */
export function normalizedConsolidation(z: number, T: number) {
  if (!Number.isFinite(z) || !Number.isFinite(T) || T < 0 || z < -1e-12 || z > 1+1e-12)
    throw new Error("Point or time outside the consolidation domain");
  z = Math.min(1,Math.max(0,z)); // Only geometric floating-point roundoff.
  if (T === 0) return { pressure:z===0 ? 0 : 1, integral:1-z };
  if (T < 0.001) {
    const a=2*Math.sqrt(T);
    const correction=(s:number) => a/Math.sqrt(Math.PI)*Math.exp(-((s/a)**2))-s*erfcPositive(s/a);
    return {
      pressure:z===0 ? 0 : 1-erfcPositive(z/a)-erfcPositive((2-z)/a),
      integral:(1-z)+correction(2-z)-correction(z),
    };
  }
  let pressure=0, integral=0;
  const count=Math.ceil(Math.sqrt(40/T)/Math.PI)+1;
  for(let n=0;n<count;n++) {
    const M=(n+0.5)*Math.PI, decay=Math.exp(-M*M*T);
    pressure+=2/M*Math.sin(M*z)*decay;
    integral+=2/(M*M)*Math.cos(M*z)*decay;
  }
  return {pressure:z===0 ? 0 : pressure, integral:z===1 ? 0 : integral};
}

export function confinedPoint(c:ReturnType<typeof confinedConstants>, load:number, H:number, z:number, time:number) {
  const q=normalizedConsolidation(z,c.cv*time/(H*H));
  const p0=c.gamma*load, p=p0*q.pressure;
  const uz=H/c.Kv*(load*(1-z)-c.alpha*p0*q.integral);
  // Hydrostatic pore stress has zero deviator: total/effective von Mises agree.
  const vm=2*c.G/c.Kv*Math.abs(load-c.alpha*p);
  return {p,uz,vm};
}
