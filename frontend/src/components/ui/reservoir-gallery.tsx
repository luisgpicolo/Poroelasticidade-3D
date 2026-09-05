"use client";
import {
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
} from "react";
import { Search, Check, Box } from "lucide-react";
import { interpolateTurbo } from "d3-scale-chromatic";
import { cn } from "@/lib/utils";
import { sampleReservoirColumn } from "@/lib/reservoir-geometry";
import {
  RESERVOIR_EXAMPLES,
  type ReservoirExample,
} from "@/lib/reservoirs-database";

function ReservoirThumbnail({ reservoir }: { reservoir: ReservoirExample }) {
  const cells = useMemo(() => {
    const hm = reservoir.structure.heightmap,
      n = 24;
    const values = Array.from({ length: n * n }, (_, i) => {
      const x = i % n,
        y = Math.floor(i / n),
        u = (x + 0.5) / n,
        v = (y + 0.5) / n;
      const active =
        !hm?.active ||
        hm.active[
          Math.min(hm.active.length - 1, Math.floor(v * hm.active.length))
        ]?.[
          Math.min(hm.active[0].length - 1, Math.floor(u * hm.active[0].length))
        ] > 0;
      return {
        x,
        y,
        active,
        top: sampleReservoirColumn(
          reservoir.structure,
          reservoir.geometry.height,
          u,
          v,
        ).top,
      };
    });
    const measured = values.filter((v) => v.active).map((v) => v.top),
      lo = Math.min(...measured),
      span = Math.max(...measured) - lo || 1;
    return values
      .filter((v) => v.active)
      .map((v) => ({ ...v, color: interpolateTurbo((v.top - lo) / span) }));
  }, [reservoir]);
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-full w-full"
      preserveAspectRatio="xMidYMid meet"
    >
      {cells.map((c) => (
        <rect
          key={`${c.x}-${c.y}`}
          x={c.x}
          y={c.y}
          width={1.05}
          height={1.05}
          fill={c.color}
        />
      ))}
    </svg>
  );
}
export interface ReservoirGalleryProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "onSelect"> {
  selectedId?: string;
  onSelect: (reservoir: ReservoirExample | null) => void;
}
export function ReservoirGallery({
  selectedId,
  onSelect,
  className,
  ...props
}: ReservoirGalleryProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const group = useRef<HTMLDivElement>(null);
  const selected = RESERVOIR_EXAMPLES.find((r) => r.id === selectedId);
  const visible = useMemo(
    () =>
      RESERVOIR_EXAMPLES.filter((r) => {
        const matches = `${r.name} ${r.country} ${r.basin} ${r.fluidType}`
          .toLowerCase()
          .includes(query.trim().toLowerCase());
        return (
          matches &&
          (filter === "all" ||
            (filter === "real"
              ? !!r.structure.heightmap
              : !r.structure.heightmap))
        );
      }).sort(
        (a, b) =>
          Number(!!b.structure.heightmap) - Number(!!a.structure.heightmap),
      ),
    [query, filter],
  );
  const options = [null, ...visible];
  const focusId = visible.some((r) => r.id === selectedId)
    ? selectedId
    : undefined;
  function navigate(e: KeyboardEvent, index: number) {
    let next = index;
    if (e.key === "ArrowRight" || e.key === "ArrowDown")
      next = (index + 1) % options.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
      next = (index - 1 + options.length) % options.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = options.length - 1;
    else return;
    e.preventDefault();
    onSelect(options[next]);
    const button =
      group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[
        next
      ];
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
  }
  return (
    <div className={cn("min-w-0 space-y-3", className)} {...props}>
      <div className="flex flex-wrap gap-2">
        <label className="flex min-h-11 min-w-0 basis-full flex-1 items-center sm:basis-0 gap-2 rounded-lg border border-default bg-base px-3 text-tertiary">
          <Search size={16} className="shrink-0" />
          <input
            aria-label="Search reservoirs"
            placeholder="Search field, basin or country…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full min-w-0 bg-transparent text-[length:var(--text-sm)] text-primary outline-none"
          />
        </label>
        <select
          aria-label="Geometry source"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="min-h-11 w-full max-w-full rounded-lg sm:w-auto border border-default bg-elevated px-3 text-[length:var(--text-sm)] text-secondary"
        >
          <option value="all">All models</option>
          <option value="real">Open-data geometry</option>
          <option value="parametric">Parametric shapes</option>
        </select>
      </div>
      <p className="text-[length:var(--text-xs)] text-secondary" role="status">
        {visible.length} models · Selected:{" "}
        <strong className="text-accent">
          {selected?.name.replace(/ \(real geometry.*\)/, "") ??
            "Custom geometry"}
        </strong>
      </p>
      <div
        ref={group}
        role="radiogroup"
        aria-label="Example reservoir"
        className="grid max-h-[24rem] grid-cols-1 gap-2 overflow-y-auto overscroll-contain p-1 min-[480px]:grid-cols-2"
      >
        {options.map((r, i) => {
          const checked = r ? selectedId === r.id : !selectedId;
          return (
            <button
              key={r?.id ?? "custom"}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={r ? `${r.name} · ${r.country}` : "Custom geometry"}
              tabIndex={r?.id === focusId ? 0 : -1}
              onClick={() => onSelect(r)}
              onKeyDown={(e) => navigate(e, i)}
              className={cn(
                "reservoir-option flex min-h-[112px] min-w-0 items-center gap-3 rounded-lg border p-3 text-left",
                checked
                  ? "border-accent bg-accent-subtle"
                  : "border-subtle bg-base hover:border-default hover:bg-elevated",
              )}
            >
              <span className="flex h-20 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-base">
                {r ? (
                  <ReservoirThumbnail reservoir={r} />
                ) : (
                  <Box className="text-accent" size={24} />
                )}
              </span>
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block break-words text-[length:var(--text-sm)] font-semibold leading-normal text-primary">
                  {r?.name.replace(/ \(real geometry.*\)/, "") ??
                    "Custom geometry"}
                </span>
                <span className="block text-[length:var(--text-xs)] text-secondary">
                  {r?.country ?? "Set your dimensions"}
                </span>
                <span
                  className={cn(
                    "block font-mono text-[length:var(--text-2xs)] leading-normal",
                    r?.structure.heightmap ? "text-accent" : "text-tertiary",
                  )}
                >
                  {r
                    ? r.structure.heightmap
                      ? "OPEN DATA"
                      : "PARAMETRIC"
                    : "MANUAL"}
                </span>
              </span>
              {checked && (
                <Check
                  size={16}
                  className="shrink-0 text-accent"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
      {visible.length === 0 && (
        <p className="p-3 text-[length:var(--text-sm)] text-secondary">
          No matching reservoirs. Try another name or geometry source.
        </p>
      )}
    </div>
  );
}
