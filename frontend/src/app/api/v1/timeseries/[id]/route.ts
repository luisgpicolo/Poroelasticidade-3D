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
  if (backendResp && backendResp.ok) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // Check if we have cached timeseries results for this id
  const cached = timeseriesStore.getResults(id);
  if (cached) {
    return NextResponse.json(cached);
  }

  // Try to derive time-series from solver results (local store or backend)
  let solverResults = solverStore.getResults(id);

  // If not in local store, try backend solver results (FEniCSx via Redis)
  if (!solverResults && id.startsWith("fem-")) {
    const backendUrl = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || null;
    if (backendUrl) {
      try {
        const resp = await fetch(`${backendUrl}/api/v1/solver/results/${id}`, {
          headers: { "ngrok-skip-browser-warning": "true" },
          cache: "no-store",
        });
        if (resp.ok) {
          solverResults = await resp.json();
        }
      } catch { /* not available */ }
    }
  }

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
    // Build time-series from solver mesh fields
    const mesh = solverResults.mesh || {};
    const timeSteps: number[] = mesh.time_steps || [];
    const fields = mesh.fields || {};
    const vertices: number[] = mesh.vertices || [];
    const nPts = Math.floor(vertices.length / 3);
    const pressureSteps: number[][] = fields.pressure || [];
    const displacementSteps: number[][] = fields.displacement || [];

    // Extract probe along z-axis (center column)
    const nProbe = Math.min(nPts, 20);
    const step = Math.max(1, Math.floor(nPts / nProbe));
    const probeIndices = Array.from({ length: nProbe }, (_, i) => Math.min(i * step, nPts - 1));
    const zCoords = probeIndices.map((i) => vertices[i * 3 + 2] ?? 0);

    const probeTimesteps = timeSteps.map((t: number, si: number) => {
      const pStep = pressureSteps[si] || [];
      const dStep = displacementSteps[si] || [];
      return {
        time: t,
        step: si,
        pressure: probeIndices.map((i) => pStep[i] ?? 0),
        displacement_z: probeIndices.map((i) => dStep[i] ?? 0),
      };
    });

    const H = Math.max(...zCoords, 1);
    const timeseries = {
      simulation_id: id,
      solver_type: solverResults.solver_type || "fenicsx_biot",
      element_type: solverResults.element_type || "tet4",
      num_timesteps: timeSteps.length,
      time_steps: timeSteps,
      probes: [{
        id: "center",
        label: `Eixo Central (z=0..${H.toFixed(1)})`,
        num_points: nProbe,
        timesteps: probeTimesteps,
      }],
      created_at: new Date().toISOString(),
    };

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
