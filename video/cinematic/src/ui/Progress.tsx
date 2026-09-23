import React from "react";
import { useCurrentFrame, interpolate } from "remotion";
import { color, TOTAL_FRAMES } from "../theme";

/** Barra teal de 4 px no rodapé indicando o progresso do filme. Some junto com o fade final (últimos 15 quadros). */
export const Progress: React.FC<{ frameOffset?: number }> = ({ frameOffset = 0 }) => {
  const f = useCurrentFrame() + frameOffset;
  const opacity = interpolate(f, [TOTAL_FRAMES - 15, TOTAL_FRAMES - 1], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div
      style={{ position: "absolute", left: 0, bottom: 0, height: 4, width: `${(100 * f) / TOTAL_FRAMES}%`, background: color.teal, opacity }}
    />
  );
};
