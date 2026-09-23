import React from "react";
import { useCurrentFrame } from "remotion";

/** Grão fino determinístico (opacidade <= 0,04) + vinheta leve. Sem Math.random. */
export const Grain: React.FC<{ opacity?: number }> = ({ opacity = 0.035 }) => {
  const f = useCurrentFrame();
  const seed = (f * 7919) % 97;
  return (
    <>
      <svg
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity, mixBlendMode: "overlay", pointerEvents: "none" }}
      >
        <filter id={`g${seed}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={seed} stitchTiles="stitch" />
        </filter>
        <rect width="100%" height="100%" filter={`url(#g${seed})`} />
      </svg>
      <div
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          background: "radial-gradient(ellipse at center, rgba(0,0,0,0) 60%, rgba(0,0,0,0.12) 100%)",
        }}
      />
    </>
  );
};
