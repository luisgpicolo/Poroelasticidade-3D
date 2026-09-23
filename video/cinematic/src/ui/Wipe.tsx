import React from "react";
import { useCurrentFrame, interpolate } from "remotion";
import { color, easeInOut } from "../theme";

/**
 * Transição do BRIEF (§4): uma linha teal de 1 px atravessa a tela em <= 400 ms.
 * Com `children`, a linha REVELA o conteúdo atrás dela (entrada de cena);
 * sem `children`, é só a passagem da linha (corte entre blocos).
 *
 * Determinístico: só depende do quadro.
 */

export type WipeDirection = "right" | "left" | "down" | "up";

export const Wipe: React.FC<{
  /** Quadro em que a linha começa a atravessar. */
  at?: number;
  /** Duração da travessia, em quadros (12 a 30 fps = 400 ms — não passe disso). */
  dur?: number;
  direction?: WipeDirection;
  /** Espessura da linha, em px. */
  thickness?: number;
  stroke?: string;
  /** Rastro luminoso atrás da linha, em px (0 desliga). */
  trail?: number;
  children?: React.ReactNode;
}> = ({ at = 0, dur = 12, direction = "right", thickness = 1, stroke = color.teal, trail = 140, children }) => {
  const f = useCurrentFrame();
  const p = easeInOut(
    interpolate(f, [at, at + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );

  const horizontal = direction === "right" || direction === "left";
  const pct = `${(p * 100).toFixed(3)}%`;
  const rest = `${((1 - p) * 100).toFixed(3)}%`;

  // Recorte que acompanha a linha: o conteúdo só existe do lado já varrido.
  const clip =
    direction === "right"
      ? `inset(0 ${rest} 0 0)`
      : direction === "left"
        ? `inset(0 0 0 ${rest})`
        : direction === "down"
          ? `inset(0 0 ${rest} 0)`
          : `inset(${rest} 0 0 0)`;

  // A linha some nos últimos 15 % para não encostar na borda oposta.
  const lineOpacity =
    p <= 0 || p >= 1 ? 0 : Math.min(1, (1 - p) / 0.15) * Math.min(1, p / 0.06);

  const trailBg =
    trail > 0
      ? `linear-gradient(${direction === "right" ? "270deg" : direction === "left" ? "90deg" : direction === "down" ? "0deg" : "180deg"}, ${stroke}22, transparent)`
      : undefined;

  return (
    <>
      {children ? (
        <div style={{ position: "absolute", inset: 0, clipPath: clip, WebkitClipPath: clip }}>{children}</div>
      ) : null}
      {lineOpacity > 0 ? (
        <>
          {trail > 0 ? (
            <div
              style={{
                position: "absolute",
                opacity: lineOpacity * 0.85,
                pointerEvents: "none",
                background: trailBg,
                ...(horizontal
                  ? {
                      top: 0,
                      bottom: 0,
                      width: trail,
                      left: direction === "right" ? `calc(${pct} - ${trail}px)` : pct,
                    }
                  : {
                      left: 0,
                      right: 0,
                      height: trail,
                      top: direction === "down" ? `calc(${pct} - ${trail}px)` : pct,
                    }),
              }}
            />
          ) : null}
          <div
            style={{
              position: "absolute",
              opacity: lineOpacity,
              pointerEvents: "none",
              background: stroke,
              boxShadow: `0 0 12px ${stroke}, 0 0 28px ${stroke}66`,
              ...(horizontal
                ? { top: 0, bottom: 0, width: thickness, left: pct }
                : { left: 0, right: 0, height: thickness, top: pct }),
            }}
          />
        </>
      ) : null}
    </>
  );
};
