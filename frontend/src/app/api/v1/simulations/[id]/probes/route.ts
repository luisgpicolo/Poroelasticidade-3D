import { NextResponse } from "next/server";
import { store } from "@/app/api/_store";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/simulations/[id]/probes
 * Returns probe line data for 3D visualization.
 *
 * Generates 3 vertical probe lines at x = 0.2·lx, 0.5·lx, 0.8·lx (y = 0.5·ly),
 * each sampled at 50 positions along Z. For each of ~20 timesteps the response
 * includes displacement_z, pressure, and von_mises arrays computed using the
 * same Terzaghi 1-D consolidation model as the mesh route.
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
    return NextResponse.json(
      { detail: "Simulation not found" },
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

  // --- Guard against degenerate geometry / time ------------------------------
  const safeLz = Math.max(lz, 1e-12);
  const safeLx = Math.max(lx, 1e-12);

  // --- Time discretisation ---------------------------------------------------
  const solver = simulation.solver_settings ?? {
    total_time: 1.0,
    time_steps: 100,
  };
  const totalTime = Math.max(solver.total_time ?? 1.0, 1e-12);
  const numDemoSteps = 20;
  const dt = totalTime / numDemoSteps;
  const timeSteps: number[] = [];
  for (let s = 0; s <= numDemoSteps; s++) {
    timeSteps.push(parseFloat((s * dt).toFixed(6)));
  }

  // --- Terzaghi parameters ---------------------------------------------------
  const p0 = 1e6; // initial uniform excess pore pressure (Pa)
  const H = safeLz; // drainage path length

  // Calibrate cv so that the dimensionless time T reaches ~2.0 at the final
  // timestep.  T_final = cv * totalTime / H^2  =>  cv = T_final * H^2 / totalTime.
  // T_final ≈ 2.0 gives ~95 % consolidation, spreading the evolution across
  // the full set of demo timesteps instead of collapsing it into the first few.
  const T_final = 2.0;
  const cv = (T_final * H * H) / totalTime;

  const maxSettlement = 0.01 * safeLz; // max surface settlement

  // Fourier coefficients (first 4 terms)
  const fourierTerms = 4;
  const Ms: number[] = [];
  for (let n = 0; n < fourierTerms; n++) {
    Ms.push(((2 * n + 1) * Math.PI) / 2);
  }

  // --- Probe line definitions ------------------------------------------------
  const numZPoints = 50;
  const zPositions: number[] = [];
  for (let i = 0; i < numZPoints; i++) {
    zPositions.push(parseFloat(((i / (numZPoints - 1)) * safeLz).toFixed(6)));
  }

  // Single probe line at the exact center of the domain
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
      const T = (cv * t) / (H * H);

      // Precompute degree of consolidation for displacement
      let uDegree = 0;
      for (let n = 0; n < fourierTerms; n++) {
        const M = Ms[n];
        uDegree += (2 / (M * M)) * Math.exp(-M * M * T);
      }
      const consolidationRatio = 1 - uDegree;

      const displacement_z: number[] = new Array(numZPoints);
      const pressure: number[] = new Array(numZPoints);
      const von_mises: number[] = new Array(numZPoints);

      for (let zi = 0; zi < numZPoints; zi++) {
        const z = zPositions[zi];
        const zNorm = z / H;

        // --- Pore pressure (Terzaghi series + lateral decay) ---
        let pSeries = 0;
        let dpdzSeries = 0;
        for (let n = 0; n < fourierTerms; n++) {
          const M = Ms[n];
          const expTerm = Math.exp(-M * M * T);
          pSeries += (2 / M) * Math.sin(M * zNorm) * expTerm;
          dpdzSeries += (2 / H) * Math.cos(M * zNorm) * expTerm;
        }

        const pVal = Math.max(0, p0 * pSeries * lateralFactor);

        // --- Displacement Z (settlement grows as pressure dissipates) ---
        const disp =
          maxSettlement *
          zNorm *
          consolidationRatio *
          (1 + 0.15 * Math.sin((Math.PI * xFixed) / safeLx));

        // --- Von Mises (pressure gradient proxy + deviatoric base) ---
        const dpdzMag = Math.abs(p0 * dpdzSeries * lateralFactor);
        const deviatoricBase =
          2e5 * consolidationRatio * zNorm * (1 - 0.5 * zNorm);
        const vmVal = dpdzMag * 0.5 + deviatoricBase;

        displacement_z[zi] = parseFloat(disp.toFixed(8));
        pressure[zi] = parseFloat(pVal.toFixed(2));
        von_mises[zi] = parseFloat(vmVal.toFixed(2));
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
