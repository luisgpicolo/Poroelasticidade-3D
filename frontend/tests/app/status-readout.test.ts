import { describe, expect, it } from "vitest";
import { formatSolverType } from "@/app/solver/status-readout";

describe("formatSolverType", () => {
  it("uses an English fallback for an unknown solver", () => {
    expect(formatSolverType("").label).toBe("Unknown");
  });
});
