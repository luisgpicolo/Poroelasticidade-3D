"use client";

import { useCallback, useMemo, useRef, type HTMLAttributes } from "react";
import { interpolateTurbo } from "d3-scale-chromatic";
import { cn } from "@/lib/utils";
import { mulberry32 } from "@/lib/analytical-metrics";
import { RESERVOIR_EXAMPLES, type ReservoirExample } from "@/lib/reservoirs-database";

const MAP = 24;

type Cell = { t: number; active: boolean };

/** Downsample a baked top[][] map to MAP×MAP, normalized 0..1 by active range. */
function heightmapCells(
  top: number[][],
  active?: number[][]
): Cell[] {
  const nv = top.length;
  const nu = top[0]?.length ?? 0;
  if (nv < 2 || nu < 2) return [];

  const isActive = (iy: number, ix: number): boolean => {
    if (!active) return true;
    const row = active[iy];
    if (!row) return true;
    return (row[ix] ?? 0) !== 0;
  };

  let lo = Infinity;
  let hi = -Infinity;
  for (let iy = 0; iy < nv; iy++) {
    for (let ix = 0; ix < nu; ix++) {
      if (!isActive(iy, ix)) continue;
      const v = top[iy][ix];
      if (!Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const span = hi - lo || 1;

  const cells: Cell[] = [];
  for (let gy = 0; gy < MAP; gy++) {
    const iy = Math.min(nv - 1, Math.round((gy / (MAP - 1)) * (nv - 1)));
    for (let gx = 0; gx < MAP; gx++) {
      const ix = Math.min(nu - 1, Math.round((gx / (MAP - 1)) * (nu - 1)));
      const act = isActive(iy, ix);
      const v = top[iy][ix];
      cells.push({
        t: act && Number.isFinite(v) ? (v - lo) / span : 0,
        active: act && Number.isFinite(v),
      });
    }
  }
  return cells;
}

/** Deterministic procedural anticline heightmap → normalized cells (no grid). */
function proceduralCells(
  relief_m?: number,
  undulation_m?: number,
  flank_thinning?: number,
  seed?: number
): Cell[] {
  const relief = relief_m ?? 200;
  const und = undulation_m ?? 40;
  const rng = mulberry32((seed ?? 1) >>> 0);
  // Two random undulation phases/frequencies, fixed by the seed.
  const px = rng() * Math.PI * 2;
  const py = rng() * Math.PI * 2;
  const fx = 1.4 + rng() * 1.6;
  const fy = 1.4 + rng() * 1.6;
  const rot = rng() * Math.PI;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const thin = Math.min(0.8, Math.max(0, flank_thinning ?? 0));

  const cells: Cell[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  const raw: number[] = [];
  for (let gy = 0; gy < MAP; gy++) {
    for (let gx = 0; gx < MAP; gx++) {
      const u = (gx / (MAP - 1)) * 2 - 1;
      const v = (gy / (MAP - 1)) * 2 - 1;
      const ur = u * cos - v * sin;
      const vr = u * sin + v * cos;
      const r2 = ur * ur + vr * vr;
      const dome = relief * Math.exp(-1.6 * r2);
      const ripple =
        und *
        0.5 *
        (Math.sin(ur * Math.PI * fx + px) + Math.cos(vr * Math.PI * fy + py));
      const z = dome + ripple - thin * relief * 0.15 * r2;
      raw.push(z);
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    }
  }
  const span = hi - lo || 1;
  for (const z of raw) cells.push({ t: (z - lo) / span, active: true });
  return cells;
}

function minimapCells(r: ReservoirExample): Cell[] {
  const hm = r.structure.heightmap;
  if (hm && Array.isArray(hm.top) && hm.top.length >= 2) {
    return heightmapCells(hm.top, hm.active);
  }
  return proceduralCells(
    r.structure.relief_m,
    r.structure.undulation_m,
    r.structure.flank_thinning,
    r.structure.seed
  );
}

function formatDepth(m: number): string {
  return `${m.toLocaleString("pt-BR")} m`;
}

interface MinimapProps {
  cells: Cell[];
}

function Minimap({ cells }: MinimapProps) {
  return (
    <svg
      viewBox={`0 0 ${MAP} ${MAP}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className="h-full w-full"
      shapeRendering="crispEdges"
    >
      {cells.map((c, i) =>
        c.active ? (
          <rect
            key={i}
            x={i % MAP}
            y={Math.floor(i / MAP)}
            width={1}
            height={1}
            fill={interpolateTurbo(c.t)}
          />
        ) : null
      )}
    </svg>
  );
}

interface ReservoirGalleryProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "onSelect"> {
  selectedId?: string;
  onSelect: (reservoir: ReservoirExample | null) => void;
  className?: string;
}

function ReservoirGallery({
  selectedId,
  onSelect,
  className,
  ...props
}: ReservoirGalleryProps) {
  const trackRef = useRef<HTMLDivElement>(null);

  const cellsById = useMemo(() => {
    const map: Record<string, Cell[]> = {};
    for (const r of RESERVOIR_EXAMPLES) map[r.id] = minimapCells(r);
    return map;
  }, []);

  // Order of focusable options: "Personalizado" (custom) first, then presets.
  const optionIds = useMemo(
    () => ["__custom__", ...RESERVOIR_EXAMPLES.map((r) => r.id)],
    []
  );

  const focusOption = useCallback((id: string) => {
    const el = trackRef.current?.querySelector<HTMLElement>(
      `[data-option-id="${id}"]`
    );
    el?.focus();
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);

  const handleKey = useCallback(
    (currentId: string, e: React.KeyboardEvent) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const idx = optionIds.indexOf(currentId);
      const dir = e.key === "ArrowRight" ? 1 : -1;
      const next =
        optionIds[(idx + dir + optionIds.length) % optionIds.length];
      focusOption(next);
      if (next === "__custom__") onSelect(null);
      else onSelect(RESERVOIR_EXAMPLES.find((r) => r.id === next) ?? null);
    },
    [optionIds, focusOption, onSelect]
  );

  const noneSelected = !selectedId;

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label="Reservatório de exemplo"
      className={cn(
        "flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2",
        "[scrollbar-width:thin]",
        className
      )}
      {...props}
    >
      <button
        type="button"
        role="radio"
        aria-checked={noneSelected}
        data-option-id="__custom__"
        tabIndex={noneSelected ? 0 : -1}
        onClick={() => onSelect(null)}
        onKeyDown={(e) => handleKey("__custom__", e)}
        className={cn(
          "group relative flex h-[108px] w-[148px] shrink-0 snap-start flex-col items-center justify-center gap-2",
          "rounded-[var(--radius-md)] border border-dashed p-3 text-center",
          "transition-[border-color,box-shadow,background-color]",
          "duration-[var(--duration-fast,140ms)] ease-[var(--ease-standard,cubic-bezier(0.4,0,0.2,1))]",
          "focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_var(--accent-glow)]",
          noneSelected
            ? "border-[color:var(--accent-primary)] bg-[var(--accent-subtle)] shadow-[var(--shadow-glow)]"
            : "border-[color:var(--border-default)] hover:border-[color:var(--border-strong)] hover:bg-[var(--bg-hover)]"
        )}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="h-6 w-6"
          fill="none"
          stroke={
            noneSelected ? "var(--accent-primary)" : "var(--text-tertiary)"
          }
          strokeWidth={1.5}
        >
          <path
            d="M4 8 L12 4 L20 8 L20 16 L12 20 L4 16 Z"
            strokeDasharray="2 2"
          />
          <path d="M12 4 L12 20 M4 8 L20 8 M4 16 L20 16" strokeDasharray="2 2" />
        </svg>
        <span
          className={cn(
            "font-sans text-[12px] font-medium",
            noneSelected
              ? "text-[color:var(--accent-primary)]"
              : "text-[color:var(--text-secondary)]"
          )}
        >
          Personalizado
        </span>
        <span className="font-mono text-[10px] text-[color:var(--text-tertiary)]">
          geometria livre
        </span>
      </button>

      {RESERVOIR_EXAMPLES.map((r) => {
        const selected = r.id === selectedId;
        return (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${r.name} · ${r.country} · ${formatDepth(r.depth_m)}`}
            data-option-id={r.id}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(r)}
            onKeyDown={(e) => handleKey(r.id, e)}
            className={cn(
              "group relative flex h-[108px] w-[148px] shrink-0 snap-start flex-col overflow-hidden text-left",
              "rounded-[var(--radius-md)] border",
              "transition-[border-color,box-shadow,background-color]",
              "duration-[var(--duration-fast,140ms)] ease-[var(--ease-standard,cubic-bezier(0.4,0,0.2,1))]",
              "focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_var(--accent-glow)]",
              selected
                ? "border-[color:var(--accent-primary)] bg-[var(--bg-elevated)] shadow-[var(--shadow-glow)]"
                : "border-[color:var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[color:var(--border-strong)] hover:bg-[var(--bg-elevated)]"
            )}
          >
            <div className="relative h-[56px] w-full shrink-0 overflow-hidden bg-[var(--bg-viewport)]">
              <Minimap cells={cellsById[r.id] ?? []} />
              {selected && (
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)] shadow-[0_0_6px_var(--accent-primary)]"
                />
              )}
            </div>
            <div className="flex flex-1 flex-col justify-center gap-0.5 px-2.5 py-1.5">
              <span
                className={cn(
                  "truncate font-sans text-[12px] font-medium leading-tight",
                  selected
                    ? "text-[color:var(--text-primary)]"
                    : "text-[color:var(--text-secondary)]"
                )}
              >
                {r.name}
              </span>
              <span className="truncate font-mono text-[10px] text-[color:var(--text-tertiary)]">
                {formatDepth(r.depth_m)} · {r.fluidType}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

export { ReservoirGallery };
export type { ReservoirGalleryProps };
