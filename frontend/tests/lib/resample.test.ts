import { describe, it, expect } from "vitest";
import { resampleToPlate } from "@/lib/resample";

const probe = {
  positions: [0, 0.5, 1],
  timesteps: [
    { time: 0, step: 0, displacement_z: [0, 0, 0], pressure: [1e6, 1e6, 0], von_mises: [0, 0, 0] },
    { time: 1, step: 1, displacement_z: [2e-4, 1e-4, 0], pressure: [5e5, 3e5, 0], von_mises: [1e4, 5e3, 0] },
  ],
};

describe("resampleToPlate", () => {
  it("devolve null sem dado", () => {
    expect(resampleToPlate({ positions: [], timesteps: [] }, "pressure", 8, 8)).toBeNull();
  });

  it("entrega a grade no tamanho pedido", () => {
    const g = resampleToPlate(probe, "pressure", 8, 6)!;
    expect(g.times).toHaveLength(8);
    expect(g.depths).toHaveLength(6);
    expect(g.values).toHaveLength(6);
    expect(g.values[0]).toHaveLength(8);
  });

  it("normaliza entre 0 e 1 e preserva os extremos brutos", () => {
    const g = resampleToPlate(probe, "pressure", 8, 6)!;
    const flat = g.values.flat();
    expect(Math.min(...flat)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...flat)).toBeLessThanOrEqual(1);
    expect(g.max).toBeCloseTo(1e6);
    expect(g.min).toBeCloseTo(0);
  });

  it("campo constante não vira NaN", () => {
    const flat = {
      positions: [0, 1],
      timesteps: [{ time: 0, step: 0, displacement_z: [1, 1], pressure: [1, 1], von_mises: [1, 1] }],
    };
    const g = resampleToPlate(flat, "pressure", 4, 4)!;
    expect(g.values.flat().every(Number.isFinite)).toBe(true);
  });
});
