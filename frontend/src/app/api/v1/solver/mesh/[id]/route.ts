import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../../_backend-proxy";
import { solverStore } from "../../_solver-store";

/**
 * GET /api/v1/solver/mesh/{id}
 *
 * Returns mesh data from solver results in the same format as
 * /api/v1/simulations/{id}/mesh — so VtkViewer can consume it.
 *
 * Shape:
 *   vertices: number[]
 *   cells: number[]
 *   time_steps: number[]
 *   fields: { displacement: number[][], pressure: number[][], von_mises: number[][] }
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: simId } = await params;

  // ── Try backend proxy first ─────────────────────────────────────────────
  const backendResp = await proxyToBackend(`/api/v1/simulations/${simId}/mesh`);

  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // ── No backend — use in-memory store ────────────────────────────────────
  if (!solverStore.hasResults(simId)) {
    return NextResponse.json(
      { detail: "Solver results not found" },
      { status: 404 },
    );
  }

  try {
    const results = solverStore.getResults(simId);
    const mesh = results.mesh || {};

    return NextResponse.json({
      ...mesh,
      vertices: mesh.vertices || [],
      cells: mesh.cells || [],
      time_steps: mesh.time_steps || [],
      fields: mesh.fields || {},
      analytical_frames: mesh.analytical_frames,
    });
  } catch {
    return NextResponse.json(
      { detail: "Failed to parse solver results" },
      { status: 500 },
    );
  }
}
