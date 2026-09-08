import { describe, expect, it } from "vitest";
import {
  analyticalScalars,
  makeCaseParameterBounds,
  type AnalyticalContext,
} from "@/lib/analytical-metrics";

const material = {
  permeability: 1e-13,
  young_modulus: 12e9,
  biot_coefficient: 0.8,
  porosity: 0.22,
  poisson_ratio: 0.28,
};

describe("case-scoped analytical metrics", () => {
  it("uses the selected case height and load in its scalar response", () => {
    const reference = analyticalScalars(material);
    const context: AnalyticalContext = { height: 2, load: 2e6 };
    const scoped = analyticalScalars(material, context);

    expect(scoped.max_displacement).toBeCloseTo(reference.max_displacement * 4);
    expect(scoped.max_pressure).toBeCloseTo(reference.max_pressure * 2);
  });

  it("creates ±20% bounded material ranges without crossing physical limits", () => {
    const bounds = makeCaseParameterBounds({ ...material, poisson_ratio: 0.49 });

    expect(bounds.young_modulus).toMatchObject({ min: 9.6e9, max: 14.4e9 });
    expect(bounds.poisson_ratio.max).toBeLessThan(0.499);
    expect(bounds.porosity.min).toBeGreaterThan(0);
    expect(bounds.permeability.log).toBe(true);
  });

  it("keeps negative Poisson-ratio bounds ordered and allows a zero Biot baseline", () => {
    const bounds = makeCaseParameterBounds({
      ...material,
      poisson_ratio: -0.25,
      biot_coefficient: 0,
    });

    expect(bounds.poisson_ratio.min).toBeCloseTo(-0.3);
    expect(bounds.poisson_ratio.max).toBeCloseTo(-0.2);
    expect(bounds.biot_coefficient).toMatchObject({ min: 0, max: 0.2 });
  });
});
