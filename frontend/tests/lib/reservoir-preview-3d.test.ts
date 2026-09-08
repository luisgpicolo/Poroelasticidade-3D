import { describe, expect, it } from "vitest";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import { buildPreviewGrid, previewFitDistance } from "@/lib/reservoir-preview-3d";

describe("3D selection preview", () => {
  it.each(RESERVOIR_EXAMPLES.filter(r => r.structure.heightmap))(
    "preserves the source map and active cells for $id", (reservoir) => {
      const map = reservoir.structure.heightmap!;
      const grid = buildPreviewGrid(reservoir.geometry, reservoir.structure);
      expect(grid.top).toBe(map.top);
      expect(grid.thickness).toBe(map.thickness);
      expect(grid.active).toBe(map.active);
      const mesh = buildVolveMesh(grid, { edgeSubdivisions: 2 });
      expect(mesh.activeCells).toBe(map.active!.flat().filter(v => v > 0).length);
      expect(mesh.positions.every(Number.isFinite)).toBe(true);
      const exaggerated = buildVolveMesh(grid, { edgeSubdivisions: 2, zExaggeration: 1.8 });
      expect(exaggerated.depth).toEqual(mesh.depth);
      expect(exaggerated.activeCells).toBe(mesh.activeCells);
  });

  it("builds the user-defined block from its dimensions, without falling back to another field", () => {
    const grid = buildPreviewGrid({ length: 4, width: 3, height: 12 });
    const mesh = buildVolveMesh(grid);
    expect(grid.top).toEqual([[12, 12], [12, 12]]);
    expect(grid.thickness).toEqual([[12, 12], [12, 12]]);
    expect(mesh.activeCells).toBe(1);
    expect(mesh.bounds.max[0] - mesh.bounds.min[0]).toBe(2);
    expect(mesh.bounds.max[1] - mesh.bounds.min[1]).toBe(6);
  });

  it("fits the full bounding sphere throughout rotation in both portrait and landscape", () => {
    const bounds = { min: [-1, -0.6, -0.8], max: [1, 0.6, 0.8] } as const;
    const radius = Math.hypot(1, 0.6, 0.8);
    for (const aspect of [0.65, 1, 1.6, 2.5]) {
      const distance = previewFitDistance(bounds, aspect, 36);
      const vertical = (36 * Math.PI) / 360;
      const horizontal = Math.atan(Math.tan(vertical) * aspect);
      expect(distance * Math.sin(Math.min(vertical, horizontal))).toBeGreaterThan(radius);
    }
  });
});
