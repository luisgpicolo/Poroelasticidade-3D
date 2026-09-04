"use client";

/**
 * Chapa espaço-tempo — o instrumento de análise que substitui o gráfico de
 * linhas das sondas.
 *
 * X = tempo, Y = profundidade (topo em cima), cor = campo corrente em Turbo.
 * O cursor vertical marca o passo da store e pode ser arrastado: arrastar
 * escreve o passo, e o palco 3D e o trilho de tempo seguem pela mesma store.
 *
 * O dado vem por prop (a rota é quem carrega o resultado). O campo e o passo
 * vêm de `useStageStore` — o seletor de campo é da barra de telemetria.
 *
 * Nada aqui inventa número. Duas ausências, dois tratamentos:
 *   • série sem dado → `resampleToPlate` devolve `null` → chapa vazia com
 *     travessões, nunca uma grade de zeros;
 *   • célula sem dado → `values[z][t]` vem `NaN` → a célula é desenhada como
 *     ausente (hachura), fora do Turbo, e as leituras do instante viram `—`.
 */

import {
  useCallback,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { interpolateTurbo } from "d3-scale-chromatic";
import {
  resampleToPlate,
  type PlateField,
  type PlateGrid,
  type ProbeSeries,
} from "@/lib/resample";
import { useStageStore } from "@/lib/stores/stage";
import { ChannelReadout, MicroLabel } from "@/components/ui/hud";

/* ── Geometria da chapa (artboard "3 · Chapa espaço-tempo") ────────────── */

const W = 610; // largura da chapa
const H = 356; // altura da chapa
const SLICE_W = 118; // fatia lateral com o perfil do instante
const SLICE_X = W + 24;
const LEGEND_X = W + 160;
const LEGEND_W = 13;
const LEGEND_STOPS = 13;
const PAD_L = 46; // eixo de profundidade
const PAD_T = 18; // marcador triangular do cursor
const PAD_B = 26; // eixo de tempo
const INNER_W = W + 240; // chapa + fatia + barra de cor + rótulos
const VIEW_W = PAD_L + INNER_W;
const VIEW_H = PAD_T + H + PAD_B;

/** Preenchimento da célula sem medição — nunca uma cor do colormap. */
const ABSENT_FILL = "url(#plate-absent)";

const FIELD_UNIT: Record<PlateField, string> = {
  displacement: "m",
  pressure: "Pa",
  vonMises: "Pa",
};

const FIELD_LABEL: Record<PlateField, string> = {
  displacement: "Displacement",
  pressure: "Pressure",
  vonMises: "Von Mises",
};

/* ── Leituras derivadas do dado real (nunca de valor inventado) ────────── */

/** Desfaz a normalização 0..1 da grade, devolvendo a unidade real do campo. */
function toRaw(norm: number, grid: PlateGrid): number {
  return grid.min + norm * (grid.max - grid.min);
}

/**
 * t₉₀ — primeiro instante em que a média da coluna cai a 10% do valor inicial.
 * Células ausentes (`NaN`) não entram na média. Devolve `null` quando não há
 * coluna inicial mensurável ou quando o critério não é atingido na janela
 * simulada: nesses casos a leitura é travessão, não um número fabricado.
 */
function t90(grid: PlateGrid): number | null {
  const rows = grid.values;
  if (rows.length === 0 || grid.times.length === 0) return null;
  const mean = (i: number) => {
    let sum = 0;
    let n = 0;
    for (const row of rows) {
      if (Number.isFinite(row[i])) {
        sum += toRaw(row[i], grid);
        n += 1;
      }
    }
    return n === 0 ? NaN : sum / n;
  };
  const start = mean(0);
  if (!Number.isFinite(start) || start === 0) return null;
  for (let i = 0; i < grid.times.length; i++) {
    const m = mean(i);
    if (Number.isFinite(m) && m / start <= 0.1) return grid.times[i];
  }
  return null;
}

/** Notação científica quando há medição; travessão quando não há. */
const EXP = (v: number) => (Number.isFinite(v) ? v.toExponential(2) : "—");

/** Cota em metros com duas casas; travessão quando a cota não é conhecida. */
const MET = (v: number | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : "—";

/* ── Estado honesto de vazio ───────────────────────────────────────────── */

function EmptyPlate() {
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-2 p-4"
      data-testid="plate-empty"
    >
      <MicroLabel>Sem dados</MicroLabel>
      <span className="text-center text-[length:var(--text-sm)] text-tertiary">
        Execute uma simulação para ver a chapa
      </span>
      <div className="mt-4 flex flex-wrap items-start justify-center gap-x-8 gap-y-3">
        <ChannelReadout label="Sonda" value="—" />
        <ChannelReadout label="Dissipado" value="—" />
        <ChannelReadout label="t₉₀" value="—" />
      </div>
    </div>
  );
}

/* ── Chapa ─────────────────────────────────────────────────────────────── */

export interface SpaceTimePlateProps {
  probe: ProbeSeries;
  /** Colunas da grade (tempo). */
  nt?: number;
  /** Linhas da grade (profundidade). */
  nz?: number;
}

export function SpaceTimePlate({ probe, nt = 56, nz = 34 }: SpaceTimePlateProps) {
  const field = useStageStore((s) => s.field);
  const timestep = useStageStore((s) => s.timestep);
  const totalSteps = useStageStore((s) => s.totalSteps);
  const setTimestep = useStageStore((s) => s.setTimestep);

  const scrubRef = useRef<SVGRectElement | null>(null);
  const draggingRef = useRef(false);

  const grid = useMemo(
    () => resampleToPlate(probe, field, nt, nz),
    [probe, field, nt, nz],
  );

  /** Converte a posição horizontal do ponteiro em passo e escreve na store. */
  const scrubTo = useCallback(
    (clientX: number) => {
      const el = scrubRef.current;
      if (!el || totalSteps <= 0) return;
      const box = el.getBoundingClientRect();
      if (box.width <= 0) return;
      const f = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
      setTimestep(Math.round(f * totalSteps));
    },
    [setTimestep, totalSteps],
  );

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<SVGRectElement>) => {
      draggingRef.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      scrubTo(e.clientX);
    },
    [scrubTo],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<SVGRectElement>) => {
      if (draggingRef.current) scrubTo(e.clientX);
    },
    [scrubTo],
  );

  const handlePointerUp = useCallback((e: ReactPointerEvent<SVGRectElement>) => {
    draggingRef.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  }, []);

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<SVGRectElement>) => {
      if (totalSteps <= 0) return;
      const jump = Math.max(1, Math.round(totalSteps / 10));
      const next: Record<string, number> = {
        ArrowLeft: timestep - 1,
        ArrowRight: timestep + 1,
        ArrowDown: timestep - 1,
        ArrowUp: timestep + 1,
        PageDown: timestep - jump,
        PageUp: timestep + jump,
        Home: 0,
        End: totalSteps,
      };
      const target = next[e.key];
      if (target === undefined) return;
      e.preventDefault();
      setTimestep(target);
    },
    [setTimestep, timestep, totalSteps],
  );

  // Sem dado reamostrável: travessão, nunca grade de zeros.
  if (!grid) return <EmptyPlate />;

  const cw = W / nt;
  const ch = H / nz;
  const cursorX = totalSteps > 0 ? (timestep / totalSteps) * W : 0;
  const sliceCol = Math.min(nt - 1, Math.max(0, Math.round((cursorX / W) * (nt - 1))));
  const probeRow = Math.min(grid.values.length - 1, Math.floor(nz / 2));
  const row = grid.values[probeRow];

  // `values[z][t]` é 0..1 ou NaN (célula sem medição): tudo abaixo respeita isso.
  const probeValue = Number.isFinite(row[sliceCol]) ? toRaw(row[sliceCol], grid) : NaN;
  const probeStart = Number.isFinite(row[0]) ? toRaw(row[0], grid) : NaN;
  const dissipated =
    Number.isFinite(probeValue) && Number.isFinite(probeStart) && probeStart !== 0
      ? (1 - probeValue / probeStart) * 100
      : null;
  const tNinety = t90(grid);

  // `depths` já vem em metros, do topo para a base — não há cota a reconstruir.
  const probeZ = grid.depths[probeRow];
  const zTop = grid.depths[0];
  const zBase = grid.depths[grid.depths.length - 1];

  const instant = grid.times[sliceCol];
  const unit = FIELD_UNIT[field];

  const sliceDenominator = nz > 1 ? nz - 1 : 1;
  const slicePoints = grid.values
    .map((r, j) =>
      Number.isFinite(r[sliceCol])
        ? `${r[sliceCol] * SLICE_W},${(j / sliceDenominator) * H}`
        : null,
    )
    .filter((p): p is string => p !== null)
    .join(" ");

  const cursorAtEnd = cursorX > W - 72;

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-3">
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="xMidYMid meet"
        className="min-h-0 w-full flex-1"
      >
        <defs>
          {/* Barra de cor gerada do MESMO interpolador que pinta as células. */}
          <linearGradient id="plate-legend" x1="0" y1="1" x2="0" y2="0">
            {Array.from({ length: LEGEND_STOPS }, (_, k) => {
              const t = k / (LEGEND_STOPS - 1);
              return (
                <stop
                  key={k}
                  data-testid={`plate-legend-stop-${k}`}
                  offset={t}
                  stopColor={interpolateTurbo(t)}
                />
              );
            })}
          </linearGradient>

          {/* Célula sem medição: hachura discreta, jamais uma cor do Turbo. */}
          <pattern
            id="plate-absent"
            width={6}
            height={6}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width={6} height={6} fill="var(--bg-surface)" />
            <line
              x1={0}
              y1={0}
              x2={0}
              y2={6}
              stroke="var(--border-default)"
              strokeWidth={1.5}
            />
          </pattern>
        </defs>

        <g transform={`translate(${PAD_L} ${PAD_T})`}>
          {/* ── Chapa: tempo × profundidade, cor = campo ── */}
          {grid.values.map((r, j) =>
            r.map((v, i) => {
              const measured = Number.isFinite(v);
              return (
                <rect
                  key={`${j}-${i}`}
                  data-testid={`plate-cell-${j}-${i}`}
                  data-absent={measured ? undefined : "true"}
                  x={i * cw}
                  y={j * ch}
                  width={cw + 0.5}
                  height={ch + 0.5}
                  fill={measured ? interpolateTurbo(v) : ABSENT_FILL}
                />
              );
            }),
          )}
          <rect
            x={0}
            y={0}
            width={W}
            height={H}
            fill="none"
            stroke="var(--border-strong)"
          />

          {/* ── Eixo de profundidade (topo em cima) ── */}
          <text
            x={-8}
            y={10}
            textAnchor="end"
            fill="var(--text-tertiary)"
            className="font-mono text-[length:var(--text-2xs)] tabular-nums"
          >
            {MET(zTop)}
          </text>
          <text
            x={-8}
            y={H}
            textAnchor="end"
            fill="var(--text-tertiary)"
            className="font-mono text-[length:var(--text-2xs)] tabular-nums"
          >
            {MET(zBase)}
          </text>
          <text
            x={-8}
            y={H / 2}
            textAnchor="end"
            fill="var(--text-disabled)"
            className="font-mono uppercase text-[length:var(--text-2xs)]"
          >
            z · m
          </text>

          {/* ── Eixo de tempo ── */}
          <text
            x={0}
            y={H + 16}
            fill="var(--text-tertiary)"
            className="font-mono text-[length:var(--text-2xs)] tabular-nums"
          >
            {grid.times[0].toFixed(2)}
          </text>
          <text
            x={W}
            y={H + 16}
            textAnchor="end"
            fill="var(--text-tertiary)"
            className="font-mono text-[length:var(--text-2xs)] tabular-nums"
          >
            {grid.times[grid.times.length - 1].toFixed(2)}
          </text>
          <text
            x={W / 2}
            y={H + 16}
            textAnchor="middle"
            fill="var(--text-disabled)"
            className="font-mono uppercase text-[length:var(--text-2xs)]"
          >
            tempo · s
          </text>

          {/* ── Cursor do passo corrente ── */}
          <g data-testid="plate-cursor" data-step={String(timestep)}>
            <path
              d={`M${cursorX} 0 L${cursorX} ${H}`}
              stroke="var(--text-primary)"
              strokeWidth={1.4}
            />
            <polygon
              points={`${cursorX},-2 ${cursorX - 5},-11 ${cursorX + 5},-11`}
              fill="var(--text-primary)"
            />
            <text
              x={cursorAtEnd ? cursorX - 9 : cursorX + 9}
              y={-3}
              textAnchor={cursorAtEnd ? "end" : "start"}
              fill="var(--text-secondary)"
              className="font-mono text-[length:var(--text-2xs)] tabular-nums"
            >
              {instant.toFixed(2)} s
            </text>
          </g>

          {/* Alvo de arrasto: escreve o passo na store (palco 3D e trilho seguem). */}
          <rect
            ref={scrubRef}
            data-testid="plate-scrub"
            role="slider"
            tabIndex={0}
            aria-label="Passo da simulação na chapa espaço-tempo"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={totalSteps}
            aria-valuenow={timestep}
            aria-valuetext={`passo ${timestep} · ${instant.toFixed(2)} s`}
            x={0}
            y={0}
            width={W}
            height={H}
            fill="transparent"
            className="cursor-ew-resize"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={handleKeyDown}
          />

          {/* ── Fatia lateral: perfil do instante sob o cursor ── */}
          <g transform={`translate(${SLICE_X} 0)`}>
            <rect
              width={SLICE_W}
              height={H}
              fill="var(--bg-surface)"
              stroke="var(--border-subtle)"
            />
            <polyline
              data-testid="plate-slice"
              fill="none"
              stroke="var(--accent-primary)"
              strokeWidth={2}
              points={slicePoints}
            />
            <text
              x={0}
              y={H + 16}
              fill="var(--text-disabled)"
              className="font-mono uppercase text-[length:var(--text-2xs)]"
            >
              perfil
            </text>
          </g>

          {/* ── Barra de cor: mesmo interpolador da chapa ── */}
          <rect
            data-testid="plate-legend-bar"
            x={LEGEND_X}
            y={0}
            width={LEGEND_W}
            height={H}
            fill="url(#plate-legend)"
            stroke="var(--border-subtle)"
          />
          <text
            x={LEGEND_X + LEGEND_W + 6}
            y={10}
            fill="var(--text-tertiary)"
            className="font-mono text-[length:var(--text-2xs)] tabular-nums"
          >
            {EXP(grid.max)}
          </text>
          <text
            x={LEGEND_X + LEGEND_W + 6}
            y={H}
            fill="var(--text-tertiary)"
            className="font-mono text-[length:var(--text-2xs)] tabular-nums"
          >
            {EXP(grid.min)}
          </text>
          <text
            x={LEGEND_X + LEGEND_W + 6}
            y={H / 2}
            fill="var(--text-disabled)"
            className="font-mono uppercase text-[length:var(--text-2xs)]"
          >
            {FIELD_LABEL[field]} · {unit}
          </text>
        </g>
      </svg>

      <div className="flex flex-wrap items-start gap-x-8 gap-y-3 border-t border-subtle pt-3">
        <ChannelReadout
          label={`Sonda z ${MET(probeZ)} m`}
          value={EXP(probeValue)}
          unit={Number.isFinite(probeValue) ? unit : undefined}
        />
        <ChannelReadout
          label="Dissipado"
          value={dissipated === null ? "—" : dissipated.toFixed(1)}
          unit={dissipated === null ? undefined : "%"}
          tone="accent"
        />
        <ChannelReadout
          label="t₉₀"
          value={tNinety === null ? "—" : tNinety.toFixed(2)}
          unit={tNinety === null ? undefined : "s"}
        />
      </div>
    </div>
  );
}
