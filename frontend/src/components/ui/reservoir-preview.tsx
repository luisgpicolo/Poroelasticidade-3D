"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useId } from "react";
import dynamic from "next/dynamic";
import { interpolateTurbo } from "d3-scale-chromatic";
import { RotateCcw, RotateCw, Box, Pause, Play } from "lucide-react";
import { ErrorBoundary } from "@/components/error-boundary";
import { buildPreviewGrid } from "@/lib/reservoir-preview-3d";
import { RESERVOIR_EXAMPLES } from "@/lib/reservoirs-database";
import {
  buildReservoirPreview,
  projectReservoirPreview,
} from "@/lib/reservoir-geometry";
import type { SimConfig } from "@/types/solver";
import { GlassPanel, MicroLabel } from "./hud";

const PreviewScene = dynamic(() => import("./reservoir-preview-scene"), { ssr: false });

function PreviewFailure({ onUnavailable }: { onUnavailable: () => void }) {
  useEffect(onUnavailable, [onUnavailable]);
  return null;
}

export function ReservoirPreview({
  config,
}: {
  config: Pick<SimConfig, "reservoirId" | "length" | "width" | "height">;
}) {
  const reservoir = RESERVOIR_EXAMPLES.find((r) => r.id === config.reservoirId);
  const [angle, setAngle] = useState(-35);
  const [trueScale, setTrueScale] = useState(false);
  const [rotating, setRotating] = useState(true);
  const [resetKey, setResetKey] = useState(0);
  const [ready, setReady] = useState(false);
  const [capable, setCapable] = useState<boolean | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [visible, setVisible] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const viewport = useRef<HTMLDivElement>(null);
  const onReady = useCallback(() => setReady(true), []);
  const onUnavailable = useCallback(() => { setCapable(false); setReady(false); }, []);
  const active = visible && pageVisible;
  const spinning = rotating && !reducedMotion && capable === true;
  const gradient = useId().replace(/[^a-zA-Z0-9]/g, "");

  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReducedMotion(query?.matches ?? false);
    const updateVisibility = () => setPageVisible(document.visibilityState !== "hidden");
    updateMotion();
    updateVisibility();
    query?.addEventListener?.("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(
      entries => setVisible(entries.some(entry => entry.isIntersecting)), { threshold: 0.05 });
    if (observer && viewport.current) observer.observe(viewport.current);
    else setVisible(true);
    // Let the actual renderer report availability. A throwaway WebGL context
    // can exhaust a constrained device's context budget before the scene mounts.
    setCapable(true);
    return () => {
      observer?.disconnect();
      query?.removeEventListener?.("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);
  // Um campo de dimensão vazio (ou "abc") chega aqui como NaN, e
  // `Math.max(0.1, NaN)` é NaN: a malha ia para o Three.js com vértices NaN
  // ("Computed radius is NaN") e o SVG de fallback desenhava
  // `points="NaN,NaN ..."`. O preview congela no último valor VÁLIDO —
  // o campo já mostra o erro, o palco não precisa quebrar junto.
  const lastValidGeometry = useRef({
    length: Number.isFinite(config.length) ? Math.max(0.1, config.length) : 1,
    width: Number.isFinite(config.width) ? Math.max(0.1, config.width) : 1,
    height: Number.isFinite(config.height) ? Math.max(0.1, config.height) : 10,
  });
  const geometry = useMemo(() => {
    const keep = (value: number, previous: number) =>
      Number.isFinite(value) ? Math.max(0.1, value) : previous;
    const next = {
      length: keep(config.length, lastValidGeometry.current.length),
      width: keep(config.width, lastValidGeometry.current.width),
      height: keep(config.height, lastValidGeometry.current.height),
    };
    lastValidGeometry.current = next;
    return next;
  }, [config.length, config.width, config.height]);
  const model = useMemo(
    () => buildReservoirPreview(geometry, reservoir?.structure),
    [geometry, reservoir],
  );
  const grid = useMemo(() => buildPreviewGrid(geometry, reservoir?.structure), [geometry, reservoir]);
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
  const name =
    reservoir?.name.replace(/ \(real geometry.*\)/, "") ?? "Custom geometry";
  return (
    <GlassPanel
      as="section"
      aria-label="Reservoir preview"
      data-tour="reservoir-preview"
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
      <div ref={viewport} role="group" tabIndex={0}
        aria-label={`${name}: interactive reservoir preview`}
        aria-describedby={`${gradient}-interaction`}
        className="relative h-[360px] w-full bg-base outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:h-[440px] xl:h-[480px]"
        onKeyDown={event => {
          if (event.target !== event.currentTarget || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          setAngle(value => value + (event.key === "ArrowLeft" ? -30 : 30));
        }}>
        {!ready && <StaticPreview model={model} geometry={geometry} angle={angle} exaggeration={exaggeration} name={name} />}
        {capable && <div className="absolute inset-0">
          <ErrorBoundary name="Reservoir preview" fallback={<PreviewFailure onUnavailable={onUnavailable} />}>
            <PreviewScene grid={grid} exaggeration={exaggeration} angle={angle} resetKey={resetKey}
              active={active} spinning={spinning && active} onReady={onReady} onUnavailable={onUnavailable} />
          </ErrorBoundary>
        </div>}
      </div>
      <p id={`${gradient}-interaction`} className="border-t border-subtle bg-base px-4 py-2 text-[length:var(--text-xs)] text-secondary">
        {capable === false ? "3D preview unavailable on this device. Structural view shown instead."
          : reducedMotion ? "Drag to rotate, or use the arrow controls. Automatic rotation is off for reduced motion."
          : "Drag to explore the solid. Use the arrow controls or arrow keys to rotate."}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-subtle px-4 py-2">
        <div className="flex items-center gap-1">
          <button type="button" className="preview-control" aria-label={spinning ? "Pause rotation" : "Resume rotation"}
            aria-pressed={spinning} disabled={!capable || reducedMotion} onClick={() => setRotating(value => !value)}>
            {spinning ? <Pause size={16} /> : <Play size={16} />}
          </button>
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
              setResetKey(value => value + 1);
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
          <defs><linearGradient id={gradient}>{Array.from({ length: 17 }, (_, i) =>
            <stop key={i} offset={`${i / 16 * 100}%`} stopColor={interpolateTurbo(i / 16)} />)}</linearGradient></defs>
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

function StaticPreview({ model, geometry, angle, exaggeration, name }: {
  model: ReturnType<typeof buildReservoirPreview>;
  geometry: { length: number; width: number; height: number };
  angle: number; exaggeration: number; name: string;
}) {
  const faces = useMemo(() => projectReservoirPreview(model, geometry, angle, exaggeration), [model, geometry, angle, exaggeration]);
  return <svg viewBox="0 0 900 440" role="img" aria-label={`${name}: top surface, thickness and active outline`} className="absolute inset-0 h-full w-full">
    {faces.map((face, i) => <polygon key={i} points={face.path}
      fill={interpolateTurbo(model.max === model.min ? 0.5 : (face.elevation - model.min) / (model.max - model.min))}
      stroke="var(--bg-base)" strokeOpacity={0.13} strokeWidth={0.45} fillOpacity={face.side ? 0.64 : 1} />)}
  </svg>;
}
