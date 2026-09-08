import { describe, expect, it } from "vitest";
import {
  estimateStructuredCellCount,
  suggestElementSizeForBudget,
  validateAnalyticalConfig,
  validateSimConfig,
} from "@/lib/simulation-validation";
import type { SimConfig } from "@/types/solver";

const validConfig: SimConfig = {
  length: 1,
  width: 1,
  height: 10,
  rockId: "berea-sandstone",
  fluidId: "pure-water",
  elementType: "tet10",
  timeSteps: 50,
  totalTime: 100,
  tolerance: 1e-8,
  elementSize: 0.5,
  loadMagnitude: 1e6,
};

describe("simulation validation", () => {
  it("reports invalid structure objects and grid dimensions without throwing", () => {
    expect(validateAnalyticalConfig({ structure: null })).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'structure' }),
    ]));
    expect(validateAnalyticalConfig({ structure: { heightmap: {
      top: [[0, 0], [0, 0], [0, 0]], thickness: [[1, 1], [1, 1]], active: [[1]],
    } } })).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'structure.heightmap' }),
    ]));
  });
  it("reports the field that exceeds a physical or educational limit", () => {
    const errors = validateSimConfig({
      ...validConfig,
      loadMagnitude: 100_000_001,
      timeSteps: 500.5,
      totalTime: 0,
    });

    expect(errors.loadMagnitude).toContain("100 MPa");
    expect(errors.timeSteps).toContain("whole number");
    expect(errors.totalTime).toContain("1 s");
  });

  it("rejects malformed analytical API payloads without coercing values", () => {
    const errors = validateAnalyticalConfig({
      geometry: { length: "1", width: 1, height: 10 },
      material: {
        young_modulus: 14.4e9,
        poisson_ratio: 0.5,
        permeability: 1e-13,
        biot_coefficient: 1.1,
        porosity: 0.2,
        fluid_viscosity: 1e-3,
      },
      solver: { total_time: 100, time_steps: 2.5 },
      load_magnitude: Number.NaN,
      element_type: "tet100",
      structure: { heightmap: { top: [[1, 2]], thickness: [[10]] } },
    });

    expect(errors.map((error) => error.field)).toEqual(expect.arrayContaining([
      "geometry.length",
      "material.poisson_ratio",
      "material.biot_coefficient",
      "solver.time_steps",
      "load_magnitude",
      "element_type",
      "structure.heightmap.top",
    ]));
  });

  it("bounds every raw structural value that can influence generated geometry", () => {
    const errors = validateAnalyticalConfig({
      geometry: { length: 1, width: 1, height: 10 },
      material: {
        young_modulus: 14.4e9, poisson_ratio: 0.2, permeability: 1e-13,
        biot_coefficient: 0.79, porosity: 0.2, fluid_viscosity: 1e-3,
      },
      solver: { total_time: 100, time_steps: 10 },
      load_magnitude: 1e6,
      element_type: "tet10",
      structure: {
        relief_m: Number.NaN,
        flank_thinning: 1.1,
        heightmap: {
          top: [[1_000_001, 0], [0, 0]],
          thickness: [[1, 1], [1, 1]],
        },
      },
    });

    expect(errors.map((error) => error.field)).toEqual(expect.arrayContaining([
      "structure.relief_m",
      "structure.flank_thinning",
      "structure.heightmap.top",
    ]));
  });

  it("allows zero thickness only where the active-mask generator will not create a cell", () => {
    const errors = validateAnalyticalConfig({
      geometry: { length: 1, width: 1, height: 10 },
      material: {
        young_modulus: 14.4e9, poisson_ratio: 0.2, permeability: 1e-13,
        biot_coefficient: 0.79, porosity: 0.2, fluid_viscosity: 1e-3,
      },
      solver: { total_time: 100, time_steps: 10 },
      load_magnitude: 1e6,
      element_type: "tet10",
      structure: {
        heightmap: {
          top: [[0, 0], [0, 0]],
          thickness: [[0, 0], [0, 0]],
          active: [[0]],
        },
      },
    });

    expect(errors).toEqual([]);
  });

  it("does not impose the FEM mesh budget on analytical display configurations", () => {
    const errors = validateSimConfig({
      ...validConfig,
      length: 280_000,
      width: 25_000,
      height: 75,
      elementSize: 7.5,
    });

    expect(errors.elementSize).toBeUndefined();
  });

  it("rejects a FEM mesh estimate above the interactive service budget", () => {
    const errors = validateSimConfig(
      { ...validConfig, elementSize: 0.01 },
      { enforceMeshBudget: true },
    );

    expect(errors.elementSize).toContain("5,000");
  });

  it("suggests a size that keeps an open-data-sized geometry within the budget", () => {
    const elementSize = suggestElementSizeForBudget(280_000, 25_000, 75);
    const cells = estimateStructuredCellCount(280_000, 25_000, 75, elementSize);

    expect(cells).toBeLessThanOrEqual(5_000);
    expect(elementSize).toBeGreaterThan(7.5);
  });
});
