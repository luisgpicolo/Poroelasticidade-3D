import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { timeseriesStore } from "../_timeseries-store";
import { solverStore } from "../../solver/_solver-store";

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
    return NextResponse.json(
      { detail: `Simulation result not found: ${id}` },
      { status: 404 },
    );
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
