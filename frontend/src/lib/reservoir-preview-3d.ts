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

/**
 * The selection viewport is deliberately close to the solid.  Instead of
 * fitting its bounding sphere (which leaves a large, empty ring around flat
 * reservoirs), use the vertices actually emitted for the selected outline.
 *
 * The orbit is bounded to the same polar range exposed by the controls.
 * The horizontal fit is the exact support function over a full automatic
 * rotation; polar samples stay inside a 4% physical margin.
 */
export const PREVIEW_MIN_POLAR_ANGLE = 0.85;
export const PREVIEW_MAX_POLAR_ANGLE = 1.45;
const PREVIEW_PADDING = 1.04;
const POLAR_SAMPLES = 7;

export function previewFitDistance(
  bounds: { min: readonly number[]; max: readonly number[] },
  aspect: number,
  fov = 36,
  positions?: ArrayLike<number>,
): number {
  const centerX = (bounds.min[0] + bounds.max[0]) / 2;
  const centerY = (bounds.min[1] + bounds.max[1]) / 2;
  const centerZ = (bounds.min[2] + bounds.max[2]) / 2;
  const half = bounds.max.map((value, index) => Math.abs(value - bounds.min[index]) / 2);
  const vertical = fov * Math.PI / 360;
  const tanVertical = Math.tan(vertical);
  const tanHorizontal = tanVertical * Math.max(0.1, aspect);
  let fit = 0.01;
  const orbit = Array.from({ length: POLAR_SAMPLES }, (_, index) => {
    const polar = PREVIEW_MIN_POLAR_ANGLE +
      (PREVIEW_MAX_POLAR_ANGLE - PREVIEW_MIN_POLAR_ANGLE) * index / (POLAR_SAMPLES - 1);
    const elevation = Math.cos(polar);
    const horizontal = Math.sin(polar);
    return {
      elevation, horizontal,
      widthRadius: Math.hypot(horizontal, 1 / tanHorizontal),
      upperY: elevation + horizontal / tanVertical,
      upperRadius: Math.abs(horizontal - elevation / tanVertical),
      lowerY: elevation - horizontal / tanVertical,
      lowerRadius: Math.abs(horizontal + elevation / tanVertical),
    };
  });

  const includePoint = (x: number, y: number, z: number) => {
    const radial = Math.hypot(x, z);
    for (const orientation of orbit) {
      const depth = y * orientation.elevation + radial * orientation.horizontal;
      const widthFit = y * orientation.elevation + radial * orientation.widthRadius;
      const upperFit = y * orientation.upperY + radial * orientation.upperRadius;
      const lowerFit = y * orientation.lowerY + radial * orientation.lowerRadius;
      // A point exactly on the centre ray needs positive camera depth even
      // when it has no projected width or height.
      fit = Math.max(fit, depth + 0.01, widthFit, upperFit, lowerFit);
    }
  };

  if (positions && positions.length >= 3) {
    for (let offset = 0; offset + 2 < positions.length; offset += 3) {
      const x = positions[offset] - centerX;
      const y = positions[offset + 1] - centerY;
      const z = positions[offset + 2] - centerZ;
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) includePoint(x, y, z);
    }
    return fit * PREVIEW_PADDING;
  }

  // Keep the bounds-only route for callers without an emitted mesh.
  for (const x of [-half[0], half[0]]) for (const y of [-half[1], half[1]]) for (const z of [-half[2], half[2]]) {
    includePoint(x, y, z);
  }

  return fit * PREVIEW_PADDING;
}
