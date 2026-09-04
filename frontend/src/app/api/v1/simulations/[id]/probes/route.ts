import { NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import { solverStore } from "@/app/api/v1/solver/_solver-store";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/simulations/[id]/probes
 * Returns probe line data for 3D visualization.
 *
 * Generates a single vertical probe line at the centre of the domain
 * (x = 0.5·lx, y = 0.5·ly), sampled at 50 Z positions from 0 to H,
 * across 21 timesteps.
 *
 * Boundary conditions (same as mesh route):
 *   - Bottom face (z=0): compression σ_zz = -1 MPa, DRAINED (p=0)
 *   - Top face (z=H):    FIXED (no displacement), IMPERMEABLE
 *   - Lateral faces:      ROLLER + IMPERMEABLE
 *
 * Physics:
 *   Pressure:     p(z,t) = p₀ × Σ[(2/M) × sin(M×z/H) × exp(-M²T)]
 *                 p(0,t)=0 (drained), dp/dz(H,t)=0 (impermeable)
 *   Displacement: u_z(z,t) = maxSettlement × ((H-z)/H) × consolidationRatio
 *   Von Mises:    |dp/dz| proxy + deviatoric stress
 *
 * Response shape:
 *   probe_lines: Array<{
 *     id: string,
 *     label: string,
 *     direction: "z",
 *     fixed_coords: { x: number, y: number },
 *     positions: number[],          // 50 Z values
 *     timesteps: Array<{
 *       time: number,
 *       step: number,
 *       displacement_z: number[],
 *       pressure: number[],
 *       von_mises: number[],
 *     }>
 *   }>
 */
export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  const simulation = store.get(id);

  if (!simulation) {
    // Check for solver results in the in-memory store
    const solverResults = solverStore.getResults(id);
    if (solverResults?.probes) {
      return NextResponse.json(solverResults.probes);
    }

    // Sem registro NESTA instancia. Antes, aqui se fabricava uma simulacao
    // "completed" de 1x1x1 m e devolvia a malha dela com HTTP 200 — um cubo
    // indistinguivel de resultado real (foi o "cubo" que o dono viu nos
    // reservatorios reais). A motivacao original era legitima (na Vercel o
    // POST e o GET podem cair em lambdas diferentes), mas a resposta certa
    // e dizer a verdade: 404 com o motivo. O cliente (`resolveMesh`) ja
    // tenta cache e regeneracao pela receita ANTES de chegar aqui, entao
    // nada que existia deixa de funcionar — so deixa de aparecer dado inventado.
    return NextResponse.json(
      {
        error: "Simulacao nao encontrada nesta instancia",
        reason: "not_found_on_this_instance",
        hint: "Regenere a malha no cliente a partir da configuracao da execucao (receita).",
      },
      { status: 404 },
    );
  }

  // --- Geometry dimensions ---------------------------------------------------
  const geo = simulation.geometry_parameters ?? {
    length: 1,
    width: 1,
    height: 1,
  };
  const lx = geo.length ?? geo.outer_radius ?? 1;
  const ly = geo.width ?? 1;
  const lz = geo.height ?? 1;

  // --- Guard against degenerate geometry -------------------------------------
  const safeLz = Math.max(lz, 1e-12);
  const safeLx = Math.max(lx, 1e-12);

  // --- Time discretisation ---------------------------------------------------
  const solver = simulation.solver_settings ?? {
    total_time: 1.0,
    time_steps: 100,
  };
  const totalTime = Math.max(solver.total_time ?? 1.0, 1e-12);
  const solverSteps = solver.time_steps ?? 100;
  // Use the actual number of solver steps, but cap at 200 for payload size
  const numOutputSteps = Math.min(solverSteps, 200);
  const dt = totalTime / numOutputSteps;
  const timeSteps: number[] = [];
  for (let s = 0; s <= numOutputSteps; s++) {
    timeSteps.push(parseFloat((s * dt).toFixed(8)));
  }

  // --- Material properties (from user input) ---------------------------------
  const mat = simulation.material_properties ?? {};
  const E = mat.young_modulus ?? 14.4e9;
  const nu = mat.poisson_ratio ?? 0.2;
  const k_perm = mat.permeability ?? 190e-15;
  const alpha = mat.biot_coefficient ?? 0.79;
  const phi = mat.porosity ?? 0.21;
  const mu_f = mat.fluid_viscosity ?? 1e-3;

  // --- Derived poroelastic parameters (Biot theory) -------------------------
  const G = E / (2.0 * (1.0 + nu));
  const K_dr = E / (3.0 * (1.0 - 2.0 * nu));
  const K_f = 2.2e9;   // fluid bulk modulus (water)
  const K_s = 36.0e9;  // solid grain bulk modulus (quartz)
  const M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s);
  const S_e = (alpha * alpha) / K_dr + 1.0 / M_biot;
  const cv = k_perm / (mu_f * S_e);
  const mv = 1.0 / (K_dr + (4.0 * G) / 3.0);

  const p0 = 1e6; // initial uniform excess pore pressure (Pa)
  const H = safeLz; // drainage path length
  const maxSettlement = mv * p0 * H;

  // Fourier coefficients (20 terms for accuracy)
  const fourierTerms = 20;
  const Ms: number[] = [];
  for (let n = 0; n < fourierTerms; n++) {
    Ms.push(((2 * n + 1) * Math.PI) / 2);
  }

  // --- Probe line definition -------------------------------------------------
  const numZPoints = 50;
  const zPositions: number[] = [];
  for (let i = 0; i < numZPoints; i++) {
    zPositions.push(parseFloat(((i / (numZPoints - 1)) * safeLz).toFixed(6)));
  }

  // Single probe line at the exact centre of the domain
  const xFractions = [0.5];
  const yFixed = 0.5 * Math.max(ly, 1e-12);

  const probeLines = xFractions.map((xFrac, probeIdx) => {
    const xFixed = xFrac * safeLx;

    // Lateral variation factor (same formula as mesh route)
    const cx = safeLx / 2;
    const cy = Math.max(ly, 1e-12) / 2;
    const diag = Math.sqrt(cx ** 2 + cy ** 2);
    const rNorm = diag > 0
      ? Math.sqrt((xFixed - cx) ** 2 + (yFixed - cy) ** 2) / diag
      : 0;
    const lateralFactor = 1.0 - 0.3 * rNorm;

    // Compute fields for every timestep
    const timestepData = timeSteps.map((t, stepIdx) => {
      const T = (cv * t) / (H * H); // dimensionless time factor

      // Precompute degree of consolidation for displacement
      let uDegree = 0;
      for (let n = 0; n < fourierTerms; n++) {
        const M = Ms[n];
        uDegree += (2 / (M * M)) * Math.exp(-M * M * T);
      }
      const consolidationRatio = 1 - uDegree; // 0 at t=0, ~1 at t→∞

      const displacement_z: number[] = new Array(numZPoints);
      const pressure: number[] = new Array(numZPoints);
      const von_mises: number[] = new Array(numZPoints);

      for (let zi = 0; zi < numZPoints; zi++) {
        const z = zPositions[zi];
        const zNorm = H > 0 ? z / H : 0; // 0 at bottom, 1 at top

        // --- Pore pressure (Terzaghi series, drainage at z=0) ---
        // p(z,t) = p0 * sum [ (2/M) * sin(M*z/H) * exp(-M^2*T) ]
        // p(0,t) = 0 (drained base, sin(0)=0)
        // dp/dz(H,t) = 0 (impermeable top, cos(M_n)=0)
        // Pressure is highest near the top and dissipates over time.
        let pSeries = 0;
        let dpdzSeries = 0; // derivative for stress calculation
        for (let n = 0; n < fourierTerms; n++) {
          const M = Ms[n];
          const expTerm = Math.exp(-M * M * T);
          pSeries += (2 / M) * Math.sin(M * zNorm) * expTerm;
          dpdzSeries += (2 / H) * Math.cos(M * zNorm) * expTerm;
        }

        const pVal = Math.max(0, p0 * pSeries * lateralFactor);

        // --- Displacement Z ---
        // u_z = 0 at z = H (fixed top), maximum at z = 0 (settling bottom)
        // u_z(z,t) = maxSettlement × ((H-z)/H) × consolidationRatio
        const disp =
          maxSettlement *
          (1 - zNorm) *
          consolidationRatio *
          (1 + 0.15 * Math.sin((Math.PI * xFixed) / safeLx));

        // --- Von Mises stress (proxy from pressure gradient magnitude) ---
        const dpdzMag = Math.abs(p0 * dpdzSeries * lateralFactor);
        // Add a base deviatoric stress from settlement that grows over time
        const deviatoricBase =
          2e5 * consolidationRatio * (1 - zNorm) * (1 - 0.5 * (1 - zNorm));
        const vmVal = dpdzMag * 0.5 + deviatoricBase;

        displacement_z[zi] = isFinite(disp) ? parseFloat(disp.toFixed(8)) : 0;
        pressure[zi] = isFinite(pVal) ? parseFloat(pVal.toFixed(2)) : 0;
        von_mises[zi] = isFinite(vmVal) ? parseFloat(vmVal.toFixed(2)) : 0;
      }

      return {
        time: t,
        step: stepIdx,
        displacement_z,
        pressure,
        von_mises,
      };
    });

    return {
      id: `probe_z_${probeIdx}`,
      label: `Eixo central (x=${xFixed.toFixed(2)}, y=${yFixed.toFixed(2)})`,
      direction: "z" as const,
      fixed_coords: {
        x: parseFloat(xFixed.toFixed(4)),
        y: parseFloat(yFixed.toFixed(4)),
      },
      positions: zPositions,
      timesteps: timestepData,
    };
  });

  return NextResponse.json({ probe_lines: probeLines });
}
