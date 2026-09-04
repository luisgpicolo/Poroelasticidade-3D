import { describe, expect, it } from "vitest";

import * as hero from "@/components/hero/reservoir-hero";

type FrostActivity = { live: boolean; idleSteps: number };
type FrostFramePlan = {
  step: boolean;
  clearAfter: boolean;
  next: FrostActivity;
};
type FrostPlanner = (state: FrostActivity, emitting: boolean) => FrostFramePlan;

const planner = (hero as unknown as { planFrostFrame?: FrostPlanner }).planFrostFrame;

describe("hero frost lifecycle", () => {
  it("sleeps before emission and clears after exactly 640 idle propagation steps", () => {
    expect(planner).toBeTypeOf("function");
    if (!planner) return;

    let state: FrostActivity = { live: false, idleSteps: 0 };
    let plan = planner(state, false);
    expect(plan).toEqual({ step: false, clearAfter: false, next: state });

    plan = planner(state, true);
    expect(plan).toEqual({
      step: true,
      clearAfter: false,
      next: { live: true, idleSteps: 0 },
    });
    state = plan.next;

    for (let idleStep = 1; idleStep < 640; idleStep += 1) {
      plan = planner(state, false);
      expect(plan.step).toBe(true);
      expect(plan.clearAfter).toBe(false);
      expect(plan.next).toEqual({ live: true, idleSteps: idleStep });
      state = plan.next;
    }

    plan = planner(state, false);
    expect(plan).toEqual({
      step: true,
      clearAfter: true,
      next: { live: false, idleSteps: 0 },
    });

    expect(planner(plan.next, false)).toEqual({
      step: false,
      clearAfter: false,
      next: plan.next,
    });
  });

  it("restarts the idle horizon after a new physical emission", () => {
    expect(planner).toBeTypeOf("function");
    if (!planner) return;

    const plan = planner({ live: true, idleSteps: 512 }, true);
    expect(plan).toEqual({
      step: true,
      clearAfter: false,
      next: { live: true, idleSteps: 0 },
    });
  });
});
