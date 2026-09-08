import { describe, expect, it } from "vitest";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import { buildVolveMesh } from "@/components/hero/volve-geometry";
import { PerspectiveCamera, Vector3 } from "three";
import {
  PREVIEW_MAX_POLAR_ANGLE,
  PREVIEW_MIN_POLAR_ANGLE,
  buildPreviewGrid,
  previewFitDistance,
} from "@/lib/reservoir-preview-3d";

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

      const center = new Vector3(
        (mesh.bounds.min[0] + mesh.bounds.max[0]) / 2,
        (mesh.bounds.min[1] + mesh.bounds.max[1]) / 2,
        (mesh.bounds.min[2] + mesh.bounds.max[2]) / 2,
      );
      const vertexCount = mesh.positions.length / 3;
      const vertexIndices = new Set<number>();
      const stride = Math.max(1, Math.floor(vertexCount / 96));
      for (let index = 0; index < vertexCount; index += stride) vertexIndices.add(index);
      for (let axis = 0; axis < 3; axis += 1) {
        let minIndex = 0;
        let maxIndex = 0;
        for (let index = 1; index < vertexCount; index += 1) {
          if (mesh.positions[index * 3 + axis] < mesh.positions[minIndex * 3 + axis]) minIndex = index;
          if (mesh.positions[index * 3 + axis] > mesh.positions[maxIndex * 3 + axis]) maxIndex = index;
        }
        vertexIndices.add(minIndex);
        vertexIndices.add(maxIndex);
      }
      let farthestIndex = 0;
      for (let index = 1; index < vertexCount; index += 1) {
        const radial = Math.hypot(mesh.positions[index * 3] - center.x, mesh.positions[index * 3 + 2] - center.z);
        const farthest = Math.hypot(mesh.positions[farthestIndex * 3] - center.x, mesh.positions[farthestIndex * 3 + 2] - center.z);
        if (radial > farthest) farthestIndex = index;
      }
      vertexIndices.add(farthestIndex);

      for (const aspect of [0.65, 1, 1.6, 2.5]) {
        const distance = previewFitDistance(mesh.bounds, aspect, 36, mesh.positions);
        const camera = new PerspectiveCamera(36, aspect);
        let greatestNdcExtent = 0;
        for (const polar of [
          PREVIEW_MIN_POLAR_ANGLE,
          (PREVIEW_MIN_POLAR_ANGLE + PREVIEW_MAX_POLAR_ANGLE) / 2,
          PREVIEW_MAX_POLAR_ANGLE,
        ]) {
          const elevation = Math.cos(polar);
          const horizontal = Math.sin(polar);
          for (let yawIndex = 0; yawIndex < 16; yawIndex += 1) {
            const yaw = (yawIndex * Math.PI * 2) / 16;
            camera.position.set(
              horizontal * Math.sin(yaw) * distance,
              elevation * distance,
              horizontal * Math.cos(yaw) * distance,
            );
            camera.lookAt(0, 0, 0);
            camera.updateProjectionMatrix();
            camera.updateMatrixWorld();
            for (const index of vertexIndices) {
              const offset = index * 3;
              const projected = new Vector3(
                mesh.positions[offset] - center.x,
                mesh.positions[offset + 1] - center.y,
                mesh.positions[offset + 2] - center.z,
              ).project(camera);
              greatestNdcExtent = Math.max(greatestNdcExtent, Math.abs(projected.x), Math.abs(projected.y));
            }
          }
        }
        expect(greatestNdcExtent).toBeLessThanOrEqual(1);
      }
  }, 15000);

  it("builds the user-defined block from its dimensions, without falling back to another field", () => {
    const grid = buildPreviewGrid({ length: 4, width: 3, height: 12 });
    const mesh = buildVolveMesh(grid);
    expect(grid.top).toEqual([[12, 12], [12, 12]]);
    expect(grid.thickness).toEqual([[12, 12], [12, 12]]);
    expect(mesh.activeCells).toBe(1);
    expect(mesh.bounds.max[0] - mesh.bounds.min[0]).toBe(2);
    expect(mesh.bounds.max[1] - mesh.bounds.min[1]).toBe(6);
  });

  it("fits the full box throughout the bounded full-turn orbit in both portrait and landscape", () => {
    const bounds = { min: [-1, -0.6, -0.8], max: [1, 0.6, 0.8] } as const;
    for (const aspect of [0.65, 1, 1.6, 2.5]) {
      const distance = previewFitDistance(bounds, aspect, 36);
      const camera = new PerspectiveCamera(36, aspect);
      let greatestNdcExtent = 0;
      for (let polarIndex = 0; polarIndex < 7; polarIndex += 1) {
        const polar = PREVIEW_MIN_POLAR_ANGLE +
          ((PREVIEW_MAX_POLAR_ANGLE - PREVIEW_MIN_POLAR_ANGLE) * polarIndex) / 6;
        const elevation = Math.cos(polar);
        const horizontal = Math.sin(polar);
        for (let yawIndex = 0; yawIndex < 72; yawIndex += 1) {
          const yaw = (yawIndex * Math.PI * 2) / 72;
          const outward = [horizontal * Math.sin(yaw), elevation, horizontal * Math.cos(yaw)];
          camera.position.set(outward[0] * distance, outward[1] * distance, outward[2] * distance);
          camera.lookAt(0, 0, 0);
          camera.updateProjectionMatrix();
          camera.updateMatrixWorld();
          for (const x of [-1, 1]) for (const y of [-0.6, 0.6]) for (const z of [-0.8, 0.8]) {
            const projected = new Vector3(x, y, z).project(camera);
            greatestNdcExtent = Math.max(greatestNdcExtent, Math.abs(projected.x), Math.abs(projected.y));
          }
        }
      }
      expect(greatestNdcExtent).toBeLessThanOrEqual(1);
    }
  });

  it("uses less empty margin than the old sphere fit while preserving the bounded orbit", () => {
    const bounds = { min: [-1, -0.6, -0.8], max: [1, 0.6, 0.8] } as const;
    const oldSphereFit = Math.hypot(1, 0.6, 0.8) * 1.12 / Math.sin((36 * Math.PI) / 360);
    expect(previewFitDistance(bounds, 1.6, 36)).toBeLessThan(oldSphereFit);
  });
});
