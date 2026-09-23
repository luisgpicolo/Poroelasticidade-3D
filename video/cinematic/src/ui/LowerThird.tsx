import React from "react";
import { useCurrentFrame, interpolate } from "remotion";
import { color, font, easeOut } from "../theme";

/** Faixa inferior: título (sans) + legenda técnica (mono). Entra deslizando 24 px com fade em 12 quadros. */
export const LowerThird: React.FC<{
  title: string;
  caption?: string;
  inAt?: number;
  outAt?: number;
  square?: boolean;
}> = ({ title, caption, inAt = 0, outAt, square }) => {
  const f = useCurrentFrame();
  const tIn = easeOut(
    interpolate(f, [inAt, inAt + 12], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const tOut =
    outAt === undefined
      ? 1
      : 1 -
        easeOut(
          interpolate(f, [outAt - 8, outAt], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
        );
  const o = tIn * tOut;
  return (
    <div
      style={{
        position: "absolute",
        left: square ? 48 : 96,
        bottom: square ? 72 : 96,
        opacity: o,
        transform: `translateY(${(1 - tIn) * 24}px)`,
      }}
    >
      <div style={{ fontFamily: font.sans, fontWeight: 600, fontSize: square ? 40 : 44, color: color.text, letterSpacing: -0.5 }}>
        {title}
      </div>
      {caption ? (
        <div style={{ fontFamily: font.mono, fontSize: square ? 22 : 24, color: color.teal, marginTop: 10 }}>{caption}</div>
      ) : null}
    </div>
  );
};
