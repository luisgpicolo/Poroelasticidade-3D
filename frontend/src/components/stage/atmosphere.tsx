"use client";

/**
 * Vinheta, granulado e scanline. Vive uma única vez, na camada do palco —
 * nunca dentro de componente (ver spec §3.3).
 */
export function Atmosphere({ intensity }: { intensity: number }) {
  const k = Math.max(0, Math.min(1, intensity));
  return (
    <div
      data-testid="atmosphere"
      aria-hidden="true"
      className="absolute inset-0"
      style={{ pointerEvents: "none", zIndex: 1 }}
    >
      <div
        data-testid="atmosphere-vignette"
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(120% 90% at 50% 46%, transparent 42%, rgba(0,0,0,0.72) 100%)",
        }}
      />
      <svg
        data-testid="atmosphere-grain"
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 256 256"
        preserveAspectRatio="none"
        width="256"
        height="256"
        style={{ opacity: 0.055 * k, willChange: "opacity" }}
      >
        <filter id="stage-grain">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.85"
            numOctaves="3"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter="url(#stage-grain)" />
      </svg>
      <div
        data-testid="atmosphere-scan"
        className="scanline absolute inset-0"
        style={{ opacity: k }}
      />
    </div>
  );
}
