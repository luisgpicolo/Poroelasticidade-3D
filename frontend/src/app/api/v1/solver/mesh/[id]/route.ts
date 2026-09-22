import { NextRequest, NextResponse } from "next/server";
import { solverStore } from "../../_solver-store";
import { proxyJson } from "@/app/api/v1/_api-helpers";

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

  // The mesh travels inside the solver results, so this instance's store answers
  // first. When it has nothing (another replica handled the POST, or the browser
  // that computed the run is not this one), the FastAPI backend now serves the
  // geometry from Redis/MinIO at
  // `/api/v1/visualizations/simulations/{id}/mesh` — the older comment here
  // claimed no such endpoint existed, which is no longer true.
  if (!solverStore.hasResults(simId)) {
    const fromBackend = await proxyJson(
      `/api/v1/visualizations/simulations/${encodeURIComponent(simId)}/mesh`,
    );
    if (fromBackend && typeof fromBackend === "object" && !Array.isArray(fromBackend)) {
      const mesh = fromBackend as Record<string, unknown>;
      if (Array.isArray(mesh.vertices) && mesh.vertices.length > 0) {
        return NextResponse.json(mesh);
      }
    }
    return NextResponse.json(
      {
        detail:
          "No mesh for this run on this instance. Re-run the simulation, or open it from the browser where it was computed.",
        reason: "not_found_on_this_instance",
      },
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
