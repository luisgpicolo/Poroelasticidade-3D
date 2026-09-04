import { describe, expect, it } from "vitest";
import { Texture } from "three";
import { createHighlightMaterial } from "@/components/hero/ripple-material";

describe("hero material texture ownership", () => {
  it("releases its fallback even after an externally owned render target replaces it", () => {
    const { material, uniforms } = createHighlightMaterial();
    const fallback = uniforms.uFrost.value;
    const external = new Texture();
    let fallbackDisposals = 0;
    let externalDisposals = 0;
    fallback.addEventListener("dispose", () => fallbackDisposals++);
    external.addEventListener("dispose", () => externalDisposals++);
    uniforms.uFrost.value = external;
    material.dispose();
    material.dispose();
    expect(fallbackDisposals).toBe(1);
    expect(externalDisposals).toBe(0);
    external.dispose();
  });
});
