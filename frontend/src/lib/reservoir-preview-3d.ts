import type { VolveGrid } from "@/components/hero/volve-geometry";
import { sampleReservoirColumn, type PreviewGeometry } from "./reservoir-geometry";
import type { ReservoirStructure } from "./terzaghi-solver";

/** Adapt the selected model, never a default field, to the hero's solid builder. */
export function buildPreviewGrid(geometry: PreviewGeometry, structure?: ReservoirStructure): VolveGrid {
  const map = structure?.heightmap;
  const n = structure ? 20 : 1;
  const columns = map ? null : Array.from({ length: n + 1 }, (_, j) =>
    Array.from({ length: n + 1 }, (_, i) => sampleReservoirColumn(structure, geometry.height, i / n, j / n)));
  const top = map?.top ?? columns!.map(row => row.map(column => column.top));
  const thickness = map?.thickness ?? columns!.map(row => row.map(column => column.thickness));
  return {
    top,
    thickness,
    active: map?.active ?? Array.from({ length: top.length - 1 }, () => Array(top[0].length - 1).fill(1)),
    length_m: geometry.length,
    width_m: geometry.width,
    // The mesh derives its actual bounds from active corners, not this metadata.
    relief_m: structure?.relief_m ?? 0,
  };
}

/** Sphere fit guarantees clearance through arbitrary orbit, including narrow slots. */
export function previewFitDistance(
  bounds: { min: readonly number[]; max: readonly number[] }, aspect: number, fov = 36,
): number {
  const radius = Math.max(0.01, Math.hypot(...bounds.max.map((v, i) => (v - bounds.min[i]) / 2)));
  const vertical = fov * Math.PI / 360;
  const horizontal = Math.atan(Math.tan(vertical) * Math.max(0.1, aspect));
  return radius * 1.12 / Math.sin(Math.min(vertical, horizontal));
}
