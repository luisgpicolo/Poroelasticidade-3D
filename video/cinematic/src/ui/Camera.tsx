import React from "react";
import { AbsoluteFill, useCurrentFrame, interpolate } from "remotion";
import { easeInOut } from "../theme";

/**
 * Câmera viva: push-in lento (<= 6 %) com deriva lateral e tilt sutil, easing cúbico.
 * `depth` controla o parallax: 0 = camada de fundo (move menos), 1 = camada da frente.
 * Determinístico — só depende do quadro.
 */
export const Camera: React.FC<{
  children: React.ReactNode;
  from?: number;
  dur?: number;
  zoom?: number;
  drift?: number;
  tilt?: number;
  depth?: number;
}> = ({ children, from = 0, dur = 120, zoom = 0.04, drift = 10, tilt = 0, depth = 1 }) => {
  const f = useCurrentFrame();
  const t = easeInOut(
    interpolate(f, [from, from + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const s = 1 + zoom * t * depth;
  const dx = drift * depth * (t - 0.5) * 2;
  const rot = tilt * depth * (0.5 - t);
  return (
    <AbsoluteFill
      style={{
        transform: `scale(${s.toFixed(5)}) translateX(${dx.toFixed(2)}px) rotate(${rot.toFixed(3)}deg)`,
        transformOrigin: "50% 50%",
      }}
    >
      {children}
    </AbsoluteFill>
  );
};
