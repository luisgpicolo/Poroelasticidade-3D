import React from "react";
import { useCurrentFrame, interpolate } from "remotion";
import { color, font, easeOut } from "../theme";

/**
 * Rodapé de procedência: caminho do arquivo real que originou os números da cena.
 * Mono pequeno, cor fraca — presente em toda cena com número em tela.
 */
export const SourceNote: React.FC<{
  children: React.ReactNode;
  inAt?: number;
  square?: boolean;
  size?: number;
}> = ({ children, inAt = 0, square, size }) => {
  const f = useCurrentFrame();
  const o = easeOut(
    interpolate(f, [inAt, inAt + 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  return (
    <div
      style={{
        position: "absolute",
        left: square ? 48 : 96,
        bottom: square ? 40 : 46,
        opacity: o * 0.92,
        fontFamily: font.mono,
        fontSize: size ?? (square ? 17 : 19),
        color: color.textDim,
        letterSpacing: 0.2,
      }}
    >
      {children}
    </div>
  );
};
