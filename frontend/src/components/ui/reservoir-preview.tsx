"use client";

import { useMemo, useState, useId } from "react";
import { interpolateTurbo } from "d3-scale-chromatic";
import { RotateCcw, RotateCw, Box } from "lucide-react";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import {
  buildReservoirPreview,
  projectReservoirPreview,
} from "@/lib/reservoir-geometry";
import type { SimConfig } from "@/types/solver";
import { GlassPanel, MicroLabel } from "./hud";

export function ReservoirPreview({
  config,
}: {
  config: Pick<SimConfig, "reservoirId" | "length" | "width" | "height">;
}) {
  const reservoir = RESERVOIR_EXAMPLES.find((r) => r.id === config.reservoirId);
  const [angle, setAngle] = useState(-35);
  const [trueScale, setTrueScale] = useState(false);
  const gradient = useId().replace(/[^a-zA-Z0-9]/g, "");
  const geometry = useMemo(
    () => ({
      length: Math.max(0.1, config.length),
      width: Math.max(0.1, config.width),
      height: Math.max(0.1, config.height),
    }),
    [config.length, config.width, config.height],
  );
  const model = useMemo(
    () => buildReservoirPreview(geometry, reservoir?.structure),
    [geometry, reservoir],
  );
  const exaggeration = trueScale
    ? 1
    : Math.max(
        1,
        Math.min(
          30,
          (Math.max(geometry.length, geometry.width) * 0.2) /
            Math.max(1, model.max - model.base),
        ),
      );
  const faces = useMemo(
    () => projectReservoirPreview(model, geometry, angle, exaggeration),
    [model, geometry, angle, exaggeration],
  );
  const name =
    reservoir?.name.replace(/ \(real geometry.*\)/, "") ?? "Custom geometry";
  return (
    <GlassPanel
      as="section"
      aria-label="Reservoir preview"
      className="min-w-0 overflow-hidden rounded-xl"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-subtle p-4">
        <div className="min-w-0">
          <MicroLabel>Geometry preview</MicroLabel>
          <h2 className="mt-1 flex items-center gap-2 text-[length:var(--text-lg)] font-semibold text-primary">
            <Box size={18} className="shrink-0 text-accent" />
            {name}
          </h2>
        </div>
        <span className="rounded-md border border-subtle px-2 py-1 font-mono text-[length:var(--text-2xs)] text-accent">
          {reservoir?.structure.heightmap
            ? "Open-data geometry"
            : reservoir
              ? "Parametric approximation"
              : "User-defined block"}
        </span>
      </div>
      <svg
        viewBox="0 0 900 440"
        role="img"
        aria-label={`${name}: top surface, thickness and active outline`}
        className="block aspect-[900/440] w-full bg-base"
      >
        <defs>
          <linearGradient id={gradient}>
            {Array.from({ length: 17 }, (_, i) => (
              <stop
                key={i}
                offset={`${(i / 16) * 100}%`}
                stopColor={interpolateTurbo(i / 16)}
              />
            ))}
          </linearGradient>
        </defs>
        {faces.map((f, i) => (
          <polygon
            key={i}
            points={f.path}
            fill={interpolateTurbo(
              model.max === model.min
                ? 0.5
                : (f.elevation - model.min) / (model.max - model.min),
            )}
            stroke="var(--bg-base)"
            strokeOpacity={0.13}
            strokeWidth={0.45}
            fillOpacity={f.side ? 0.64 : 1}
          />
        ))}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-subtle px-4 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="preview-control"
            aria-label="Rotate preview left"
            onClick={() => setAngle((a) => a - 30)}
          >
            <RotateCcw size={16} />
          </button>
          <button
            type="button"
            className="preview-control"
            aria-label="Rotate preview right"
            onClick={() => setAngle((a) => a + 30)}
          >
            <RotateCw size={16} />
          </button>
          <button
            type="button"
            className="preview-control px-3"
            onClick={() => {
              setAngle(-35);
              setTrueScale(false);
            }}
          >
            Reset view
          </button>
        </div>
        <button
          type="button"
          aria-pressed={trueScale}
          className="preview-control px-3 font-mono"
          onClick={() => setTrueScale((v) => !v)}
        >
          {trueScale
            ? "True scale · 1×"
            : `Vertical ×${exaggeration.toFixed(1)} (visual)`}
        </button>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap justify-between gap-2 font-mono text-[length:var(--text-2xs)] text-tertiary">
          <span>Low structural elevation</span>
          <span>High structural elevation</span>
        </div>
        <svg
          viewBox="0 0 900 8"
          aria-hidden="true"
          className="h-2 w-full rounded-full"
        >
          <rect width="900" height="8" fill={`url(#${gradient})`} />
        </svg>
        <dl className="grid grid-cols-2 gap-3 font-mono text-[length:var(--text-xs)] sm:grid-cols-3">
          <div>
            <dt className="text-tertiary">Footprint envelope</dt>
            <dd className="mt-1 break-words text-primary">
              {geometry.length.toLocaleString("en-US")} ×{" "}
              {geometry.width.toLocaleString("en-US")} m
            </dd>
          </div>
          <div>
            <dt className="text-tertiary">Top relief</dt>
            <dd className="mt-1 text-primary">
              {(model.max - model.min).toLocaleString("en-US", {
                maximumFractionDigits: 1,
              })}{" "}
              m
            </dd>
          </div>
          <div>
            <dt className="text-tertiary">Active map cells</dt>
            <dd className="mt-1 text-primary">
              {model.activeCells.toLocaleString("en-US")} /{" "}
              {model.totalCells.toLocaleString("en-US")}
            </dd>
          </div>
        </dl>
        <p className="text-[length:var(--text-xs)] leading-relaxed text-secondary">
          {reservoir?.structure.heightmap
            ? "Preview and analytical solver share the same structural map, thickness and active outline. The map is resampled from the source dataset; it is not the full original geological grid."
            : reservoir
              ? "This field uses a representative parametric shape. A measured public geometry is not included for this preset."
              : "The preview follows the dimensions you enter. Select an open-data reservoir to inspect its structural geometry."}
        </p>
        {reservoir && (
          <details className="text-[length:var(--text-xs)] leading-relaxed text-secondary">
            <summary className="cursor-pointer py-2 text-accent">
              Sources & model assumptions
            </summary>
            <p className="mb-2 break-words">{reservoir.dataConfidence}</p>
            <ul className="space-y-2">
              {reservoir.sources.map((s) => (
                <li key={s.url}>
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-words text-accent underline underline-offset-4"
                  >
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </GlassPanel>
  );
}
