import type { ReservoirStructure } from "./terzaghi-solver";

/** Shared by the solver and the preview; elevations increase upwards. */
export function sampleMap(grid: number[][], u: number, v: number): number {
  const x = u * (grid[0].length - 1),
    y = v * (grid.length - 1);
  const i = Math.min(grid[0].length - 2, Math.max(0, Math.floor(x)));
  const j = Math.min(grid.length - 2, Math.max(0, Math.floor(y)));
  const fx = Math.min(1, Math.max(0, x - i)),
    fy = Math.min(1, Math.max(0, y - j));
  return (
    grid[j][i] * (1 - fx) * (1 - fy) +
    grid[j][i + 1] * fx * (1 - fy) +
    grid[j + 1][i] * (1 - fx) * fy +
    grid[j + 1][i + 1] * fx * fy
  );
}

export function sampleReservoirColumn(
  structure: ReservoirStructure | undefined,
  height: number,
  u: number,
  v: number,
) {
  if (structure?.heightmap) {
    return {
      top: sampleMap(structure.heightmap.top, u, v),
      thickness: Math.max(
        0.5,
        height * 0.02,
        sampleMap(structure.heightmap.thickness, u, v),
      ),
    };
  }
  const seed = structure?.seed ?? 1;
  const phase = (n: number) => {
    const x = Math.sin(seed * 374761.393 + n * 668265.263) * 43758.5453;
    return x - Math.floor(x);
  };
  const dome = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
  const undul =
    0.6 *
      Math.sin(2 * Math.PI * (1.7 * u + phase(1))) *
      Math.cos(2 * Math.PI * (1.3 * v + phase(2))) +
    0.4 *
      Math.sin(2 * Math.PI * (2.9 * u + phase(3))) *
      Math.sin(2 * Math.PI * (2.3 * v + phase(4)));
  const thinning = Math.min(0.8, Math.max(0, structure?.flank_thinning ?? 0));
  return {
    top: structure
      ? (structure.relief_m ?? 0) * dome +
        (structure.undulation_m ?? 0) * undul * (0.3 + 0.7 * dome)
      : height,
    thickness: Math.max(height * 0.15, height * (1 - thinning * (1 - dome))),
  };
}

export interface PreviewGeometry {
  length: number;
  width: number;
  height: number;
}
type Point = [number, number, number];
export interface PreviewFace {
  points: Point[];
  elevation: number;
  side: boolean;
}

/** Native mask and node samples, with walls only on exposed active-cell edges. */
export function buildReservoirPreview(
  geometry: PreviewGeometry,
  structure?: ReservoirStructure,
) {
  const hm = structure?.heightmap;
  const nx = hm ? hm.top[0].length - 1 : structure ? 20 : 1;
  const ny = hm ? hm.top.length - 1 : structure ? 20 : 1;
  const columns = Array.from({ length: ny + 1 }, (_, j) =>
    Array.from({ length: nx + 1 }, (_, i) =>
      sampleReservoirColumn(structure, geometry.height, i / nx, j / ny),
    ),
  );
  const active = (i: number, j: number) =>
    i >= 0 &&
    j >= 0 &&
    i < nx &&
    j < ny &&
    (!hm?.active || hm.active[j]?.[i] > 0);
  const faces: PreviewFace[] = [];
  let min = Infinity,
    max = -Infinity,
    base = Infinity,
    count = 0;
  const p = (i: number, j: number, bottom = false): Point => [
    (i / nx) * geometry.length,
    (j / ny) * geometry.width,
    columns[j][i].top - (bottom ? columns[j][i].thickness : 0),
  ];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (!active(i, j)) continue;
      count++;
      const a = p(i, j),
        b = p(i + 1, j),
        c = p(i + 1, j + 1),
        d = p(i, j + 1);
      for (const q of [a, b, c, d]) {
        min = Math.min(min, q[2]);
        max = Math.max(max, q[2]);
      }
      base = Math.min(
        base,
        p(i, j, true)[2],
        p(i + 1, j, true)[2],
        p(i + 1, j + 1, true)[2],
        p(i, j + 1, true)[2],
      );
      faces.push(
        { points: [a, b, c], elevation: (a[2] + b[2] + c[2]) / 3, side: false },
        { points: [a, c, d], elevation: (a[2] + c[2] + d[2]) / 3, side: false },
      );
      const wall = (a: Point, b: Point, c: Point, d: Point) =>
        faces.push({
          points: [a, b, c, d],
          elevation: (a[2] + b[2]) / 2,
          side: true,
        });
      if (!active(i, j - 1)) wall(a, b, p(i + 1, j, true), p(i, j, true));
      if (!active(i + 1, j))
        wall(b, c, p(i + 1, j + 1, true), p(i + 1, j, true));
      if (!active(i, j + 1))
        wall(c, d, p(i, j + 1, true), p(i + 1, j + 1, true));
      if (!active(i - 1, j)) wall(d, a, p(i, j, true), p(i, j + 1, true));
    }
  return { faces, min, max, base, activeCells: count, totalCells: nx * ny };
}

export function projectReservoirPreview(
  model: ReturnType<typeof buildReservoirPreview>,
  geometry: PreviewGeometry,
  angle: number,
  exaggeration: number,
) {
  const yaw = (angle * Math.PI) / 180,
    cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const project = ([x, y, z]: Point) => {
    const xx = (x - geometry.length / 2) * cos - (y - geometry.width / 2) * sin;
    const depth =
      (x - geometry.length / 2) * sin + (y - geometry.width / 2) * cos;
    return [
      xx,
      depth * 0.46 - (z - model.base) * exaggeration * 0.89,
      depth * 0.89 + (z - model.base) * exaggeration * 0.46,
    ];
  };
  const projected = model.faces.map((f) => ({
    ...f,
    projected: f.points.map(project),
  }));
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const f of projected)
    for (const p of f.projected) {
      x0 = Math.min(x0, p[0]);
      x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]);
      y1 = Math.max(y1, p[1]);
    }
  const scale = Math.min(
    820 / Math.max(1, x1 - x0),
    360 / Math.max(1, y1 - y0),
  );
  return projected
    .sort(
      (a, b) =>
        a.projected.reduce((s, p) => s + p[2], 0) / a.projected.length -
        b.projected.reduce((s, p) => s + p[2], 0) / b.projected.length,
    )
    .map((f) => ({
      ...f,
      path: f.projected
        .map(
          (p) =>
            `${(450 + (p[0] - (x0 + x1) / 2) * scale).toFixed(2)},${(220 + (p[1] - (y0 + y1) / 2) * scale).toFixed(2)}`,
        )
        .join(" "),
    }));
}
