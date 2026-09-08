import { beforeEach, describe, expect, it } from "vitest";
import { clearResultTour, createTutorialConfig, hasResultTour, requestResultTour } from "@/lib/tutorial-simulation";

describe("first simulation tutorial handoff", () => {
  beforeEach(() => { sessionStorage.clear(); clearResultTour(); });
  it("only resumes on the result produced by the guided run", () => {
    requestResultTour("fem-first");
    expect(hasResultTour("fem-unrelated")).toBe(false);
    expect(hasResultTour("fem-first")).toBe(true);
    clearResultTour();
    expect(hasResultTour("fem-first")).toBe(false);
  });
  it("prepares a small independent sample without changing a saved case", () => {
    const first = createTutorialConfig();
    first.height = 999;
    const next = createTutorialConfig();
    expect(next.height).toBe(10);
    expect(next.timeSteps).toBe(12);
    expect(next.reservoirId).toBeUndefined();
    expect(next.elementType).toBe("tet10");
  });
});
