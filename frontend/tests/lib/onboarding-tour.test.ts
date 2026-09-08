import {
  TOUR_CONTINUE_KEY,
  TOUR_STORAGE_KEY,
  canAutoStartTour,
  getNextTourStep,
  readTourStatus,
  resolveTourPosition,
  writeTourStatus,
} from "@/lib/onboarding-tour";

describe("onboarding tour lifecycle", () => {
  beforeEach(() => localStorage.clear());

  it("only auto-starts after a first-time visitor has scrolled into the introduction", () => {
    expect(canAutoStartTour({ status: null, hasScrolledPastHero: false, introductionVisible: true })).toBe(false);
    expect(canAutoStartTour({ status: null, hasScrolledPastHero: true, introductionVisible: false })).toBe(false);
    expect(canAutoStartTour({ status: null, hasScrolledPastHero: true, introductionVisible: true })).toBe(true);
  });

  it("does not auto-start after a visitor completes or skips the guide", () => {
    for (const status of ["completed", "skipped"] as const) {
      expect(canAutoStartTour({ status, hasScrolledPastHero: true, introductionVisible: true })).toBe(false);
    }
  });

  it("persists completion without coupling the tour to a simulation configuration", () => {
    writeTourStatus("completed");
    expect(readTourStatus()).toBe("completed");
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe("completed");
    expect(localStorage.getItem(TOUR_CONTINUE_KEY)).toBeNull();
  });

  it("degrades safely when browser storage is unavailable", () => {
    const unavailable = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    };
    expect(readTourStatus(unavailable)).toBeNull();
    expect(() => writeTourStatus("skipped", unavailable)).not.toThrow();
  });

  it("also catches a browser that throws while resolving localStorage itself", () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", { configurable: true, get: () => { throw new Error("denied"); } });
    try {
      expect(readTourStatus()).toBeNull();
      expect(() => writeTourStatus("skipped")).not.toThrow();
    } finally {
      if (descriptor) Object.defineProperty(window, "localStorage", descriptor);
    }
  });

  it("moves through steps in order and stops at the final step", () => {
    expect(getNextTourStep(0, 3)).toBe(1);
    expect(getNextTourStep(1, 3)).toBe(2);
    expect(getNextTourStep(2, 3)).toBeNull();
  });
});

describe("onboarding callout positioning", () => {
  const viewport = { width: 960, height: 640, padding: 16 };
  const bubble = { width: 320, height: 180 };

  it("places the callout below a target when space is available", () => {
    expect(resolveTourPosition({ left: 240, top: 120, width: 200, height: 64 }, bubble, viewport)).toMatchObject({ placement: "bottom" });
  });

  it("flips above a target near the viewport bottom and clamps horizontally", () => {
    const position = resolveTourPosition({ left: 860, top: 560, width: 80, height: 48 }, bubble, viewport);
    expect(position.placement).toBe("top");
    expect(position.left).toBeLessThanOrEqual(624);
    expect(position.left).toBeGreaterThanOrEqual(16);
  });
});
