import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { timeseriesStore } from "../_timeseries-store";
import { solverStore } from "../../solver/_solver-store";
import { store } from "@/app/api/_store";

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/timeseries/[id]
 *
 * Returns time-series analysis data for the given simulation ID.
 * Reads from the in-memory solver store and computes time-series inline.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;

  if (!id || typeof id !== "string") {
    return NextResponse.json(
      { detail: "Missing simulation id" },
      { status: 400 },
    );
  }

  // ── Try backend proxy first ─────────────────────────────────────────────
  const backendResp = await proxyToBackend(`/api/v1/timeseries/${id}`);
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // Check if we have cached timeseries results for this id
  const cached = timeseriesStore.getResults(id);
  if (cached) {
    return NextResponse.json(cached);
  }

  // Try to derive time-series from solver results
  const solverResults = solverStore.getResults(id);
  if (!solverResults) {
    // Fallback: generate time-series from seeded demo simulations
    const sim = store.get(id);
    if (!sim) {
      return NextResponse.json(
        { detail: `Simulation result not found: ${id}` },
        { status: 404 },
      );
    }

    // Generate analytical Terzaghi time-series for demo simulations
    const geo = sim.geometry_parameters ?? { height: 1 };
    const solver = sim.solver_settings ?? { total_time: 10, time_steps: 100 };
    const H = geo.height ?? 1;
    const totalTime = solver.total_time ?? 10;
    const numSteps = Math.min(solver.time_steps ?? 100, 50);
    const dt = totalTime / numSteps;
    const P0 = 1e6;
    const T_final = 2.0;
    const cv = (T_final * H * H) / totalTime;
    const nFourier = 20;
    const Ms = Array.from({ length: nFourier }, (_, n) => ((2 * n + 1) * Math.PI) / 2);
    const nProbe = 20;
    const zProbe = Array.from({ length: nProbe }, (_, i) => (i / (nProbe - 1)) * H);
    const timeSteps: number[] = [];
    const probeTimesteps: Array<Record<string, unknown>> = [];

    for (let si = 0; si <= numSteps; si++) {
      const t = parseFloat((si * dt).toFixed(6));
      timeSteps.push(t);
      const T = H > 0 ? (cv * t) / (H * H) : 0;
      let U = 1.0;
      for (const M of Ms) U -= (2.0 / (M * M)) * Math.exp(-M * M * T);
      const pres: number[] = [];
      const disp: number[] = [];
      for (const z of zProbe) {
        const zN = H > 0 ? z / H : 0;
        let p = 0;
        for (const M of Ms) p += (2.0 / M) * Math.sin(M * zN) * Math.exp(-M * M * T);
        pres.push(parseFloat((p * P0).toFixed(2)));
        disp.push(parseFloat((0.001 * H * (1 - zN) * U).toFixed(8)));
      }
      probeTimesteps.push({ time: t, step: si, pressure: pres, displacement_z: disp });
    }

    const demoTs = {
      simulation_id: id,
      solver_type: "analytical_terzaghi",
      element_type: sim.solver_settings?.solver_type || "tet4",
      num_timesteps: timeSteps.length,
      time_steps: timeSteps,
      probes: [{
        id: "center",
        label: `Centro (z=0..${H})`,
        num_points: nProbe,
        timesteps: probeTimesteps,
      }],
      created_at: new Date().toISOString(),
    };
    timeseriesStore.setResults(id, demoTs);
    return NextResponse.json(demoTs);
  }

  try {
    // Build time-series analysis from solver results
    const timeSteps = solverResults.mesh?.time_steps || [];
    const probeLines = solverResults.probes?.probe_lines || [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const timeseries: Record<string, any> = {
      simulation_id: id,
      solver_type: solverResults.solver_type,
      element_type: solverResults.element_type,
      num_timesteps: timeSteps.length,
      time_steps: timeSteps,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      probes: probeLines.map((probe: any) => ({
        id: probe.id,
        label: probe.label,
        num_points: probe.positions?.length || 0,
        timesteps: probe.timesteps || [],
      })),
      created_at: new Date().toISOString(),
    };

    // Cache the result
    timeseriesStore.setResults(id, timeseries);

    return NextResponse.json(timeseries);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { detail: `Analysis failed: ${message}` },
      { status: 500 },
    );
  }
}
