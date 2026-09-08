import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

// R3F mounts the fallback as canvas children even when WebGL works. Those
// children must never report renderer failure merely by being mounted.
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ fallback }: { fallback: ReactNode }) => <canvas>{fallback}</canvas>,
}));
vi.mock("@react-three/drei", () => ({ Environment: () => null, Lightformer: () => null, OrbitControls: () => null }));

import ReservoirPreviewScene from "@/components/ui/reservoir-preview-scene";
import { buildPreviewGrid } from "@/lib/reservoir-preview-3d";

describe("3D preview renderer fallback", () => {
  it("does not mark a working canvas unavailable when its HTML fallback mounts", () => {
    const onUnavailable = vi.fn();
    render(<ReservoirPreviewScene
      grid={buildPreviewGrid({ length: 1, width: 1, height: 1 })}
      exaggeration={1} angle={0} resetKey={0} active spinning
      onReady={vi.fn()} onUnavailable={onUnavailable}
    />);
    expect(onUnavailable).not.toHaveBeenCalled();
  });
});
