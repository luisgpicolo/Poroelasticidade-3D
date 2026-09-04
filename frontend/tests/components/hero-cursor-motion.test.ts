import { describe, expect, it } from "vitest";
import { CursorMotionTracker } from "@/components/hero/cursor-motion";

describe("physical pointer movement drives frost and mesh emission", () => {
  it("does not emit on first contact or repeated raycasts while the object spins", () => {
    const motion = new CursorMotionTracker();
    expect(motion.sample(100, 150)).toBe(false);
    for (let frame = 0; frame < 500; frame++) {
      expect(motion.sample(100, 150)).toBe(false);
      expect(motion.consume()).toBe(false);
    }
  });

  it("emits for a frame with real movement, then stops immediately when the cursor stops", () => {
    const motion = new CursorMotionTracker();
    motion.sample(100, 100);
    expect(motion.sample(100.5, 100)).toBe(true);
    expect(motion.sample(100.5, 100)).toBe(false);
    expect(motion.consume()).toBe(true);
    expect(motion.consume()).toBe(false);
    motion.sample(100.5, 100);
    expect(motion.consume()).toBe(false);
    motion.sample(105, 103);
    expect(motion.consume()).toBe(true);
  });

  it("retains multiple events until the frame consumes them", () => {
    const motion = new CursorMotionTracker();
    motion.sample(10, 20);
    motion.sample(15, 25);
    motion.sample(30, 20);
    expect(motion.hasPendingMovement()).toBe(true);
    expect(motion.consume()).toBe(true);
    expect(motion.hasPendingMovement()).toBe(false);
  });

  it("does not join a stroke across leave/re-entry or paint in reduced motion", () => {
    const motion = new CursorMotionTracker();
    motion.sample(0, 0);
    motion.sample(30, 0);
    motion.reset();
    expect(motion.sample(200, 200)).toBe(false);
    expect(motion.consume()).toBe(false);
    expect(motion.sample(250, 200, false)).toBe(false);
    expect(motion.consume()).toBe(false);
  });
});
