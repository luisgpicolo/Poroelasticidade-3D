import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import path from "path";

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
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: simId } = await params;
  const resultsDir = path.join(
    process.cwd(),
    "..",
    "backend",
    "solver",
    "results"
  );
  const resultsPath = path.join(resultsDir, `${simId}.json`);

  if (!existsSync(resultsPath)) {
    return NextResponse.json(
      { detail: "Solver results not found" },
      { status: 404 }
    );
  }

  try {
    const results = JSON.parse(readFileSync(resultsPath, "utf-8"));

    // The solver results store mesh data under results.mesh
    // Transform to the format VtkViewer expects
    const mesh = results.mesh || {};

    return NextResponse.json({
      vertices: mesh.vertices || [],
      cells: mesh.cells || [],
      time_steps: mesh.time_steps || [],
      fields: mesh.fields || {},
    });
  } catch {
    return NextResponse.json(
      { detail: "Failed to parse solver results" },
      { status: 500 }
    );
  }
}
