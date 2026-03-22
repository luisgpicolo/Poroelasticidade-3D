import { NextRequest, NextResponse } from "next/server";
import { solverStore } from "../../_solver-store";

/**
 * GET /api/v1/solver/mesh/{id}
 *
 * Returns mesh data from solver results in the same format as
 * /api/v1/simulations/{id}/mesh — so VtkViewer can consume it.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: simId } = await params;

  const results = solverStore.getResults(simId);
  if (!results) {
    return NextResponse.json(
      { detail: "Solver results not found" },
      { status: 404 },
    );
  }

  const mesh = results.mesh || {};

  return NextResponse.json({
    vertices: mesh.vertices || [],
    cells: mesh.cells || [],
    time_steps: mesh.time_steps || [],
    fields: mesh.fields || {},
  });
}
