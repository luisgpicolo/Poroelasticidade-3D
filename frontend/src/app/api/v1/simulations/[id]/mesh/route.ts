import { NextResponse } from "next/server";
import { store } from "@/app/api/_store";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/simulations/[id]/mesh
 * Returns a simple demo mesh with scalar field data for 3D visualization.
 * Generates a cube mesh with displacement and pressure fields.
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

  const geo = simulation.geometry_parameters ?? {
    length: 1,
    width: 1,
    height: 1,
  };
  const lx = geo.length ?? geo.outer_radius ?? 1;
  const ly = geo.width ?? 1;
  const lz = geo.height ?? 1;

  // Generate an 4x4x4 grid of vertices (125 points)
  const nx = 4, ny = 4, nz = 4;
  const vertices: number[] = [];
  for (let iz = 0; iz <= nz; iz++) {
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        vertices.push(
          (ix / nx) * lx,
          (iy / ny) * ly,
          (iz / nz) * lz,
        );
      }
    }
  }
  const numPoints = (nx + 1) * (ny + 1) * (nz + 1);

  // Generate hexahedral cells as triangulated faces (surface only for visualization)
  const cells: number[] = [];
  const idx = (ix: number, iy: number, iz: number) =>
    iz * (ny + 1) * (nx + 1) + iy * (nx + 1) + ix;

  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        // Only add faces on the surface of the cube
        // Bottom face (iz === 0)
        if (iz === 0) {
          cells.push(3, idx(ix, iy, 0), idx(ix + 1, iy, 0), idx(ix + 1, iy + 1, 0));
          cells.push(3, idx(ix, iy, 0), idx(ix + 1, iy + 1, 0), idx(ix, iy + 1, 0));
        }
        // Top face (iz === nz - 1)
        if (iz === nz - 1) {
          cells.push(3, idx(ix, iy, nz), idx(ix + 1, iy + 1, nz), idx(ix + 1, iy, nz));
          cells.push(3, idx(ix, iy, nz), idx(ix, iy + 1, nz), idx(ix + 1, iy + 1, nz));
        }
        // Front face (iy === 0)
        if (iy === 0) {
          cells.push(3, idx(ix, 0, iz), idx(ix + 1, 0, iz), idx(ix + 1, 0, iz + 1));
          cells.push(3, idx(ix, 0, iz), idx(ix + 1, 0, iz + 1), idx(ix, 0, iz + 1));
        }
        // Back face (iy === ny - 1)
        if (iy === ny - 1) {
          cells.push(3, idx(ix, ny, iz), idx(ix + 1, ny, iz + 1), idx(ix + 1, ny, iz));
          cells.push(3, idx(ix, ny, iz), idx(ix, ny, iz + 1), idx(ix + 1, ny, iz + 1));
        }
        // Left face (ix === 0)
        if (ix === 0) {
          cells.push(3, idx(0, iy, iz), idx(0, iy + 1, iz + 1), idx(0, iy + 1, iz));
          cells.push(3, idx(0, iy, iz), idx(0, iy, iz + 1), idx(0, iy + 1, iz + 1));
        }
        // Right face (ix === nx - 1)
        if (ix === nx - 1) {
          cells.push(3, idx(nx, iy, iz), idx(nx, iy + 1, iz), idx(nx, iy + 1, iz + 1));
          cells.push(3, idx(nx, iy, iz), idx(nx, iy + 1, iz + 1), idx(nx, iy, iz + 1));
        }
      }
    }
  }

  // Generate scalar fields
  const displacement: number[] = [];
  const pressure: number[] = [];
  const vonMises: number[] = [];

  for (let i = 0; i < numPoints; i++) {
    const x = vertices[i * 3];
    const y = vertices[i * 3 + 1];
    const z = vertices[i * 3 + 2];

    // Displacement magnitude — larger at top, zero at bottom (consolidation-like)
    const u = (z / lz) * 0.01 * (1 + 0.3 * Math.sin(Math.PI * x / lx));
    displacement.push(u);

    // Pore pressure — higher at center, dissipating toward boundaries
    const cx = lx / 2, cy = ly / 2;
    const r = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
    const pMax = 1e6;
    const p = pMax * Math.exp(-2 * r / lx) * (1 - z / lz);
    pressure.push(p);

    // Von Mises stress — derived from displacement gradient (simplified)
    const sigma = 5e5 * (z / lz) * (1 + 0.2 * Math.cos(2 * Math.PI * x / lx));
    vonMises.push(sigma);
  }

  return NextResponse.json({
    vertices,
    cells,
    fields: {
      displacement,
      pressure,
      von_mises: vonMises,
    },
  });
}
