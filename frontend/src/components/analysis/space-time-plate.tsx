"use client";

/**
 * Chapa espaço-tempo — o instrumento de análise que substitui o gráfico de
 * linhas das sondas.
 *
 * X = tempo, Y = profundidade (topo em cima), cor = campo corrente em Turbo.
 * O cursor vertical marca o passo da store e pode ser arrastado: arrastar
 * escreve o passo, e o palco 3D e o trilho de tempo seguem pela mesma store.
 *
 * **Nenhum texto vive dentro do SVG.** Os três SVGs guardam só geometria
 * (células, perfil da fatia, barra de cor); eixos, extremos da escala, nome do
 * campo e leituras são HTML num grid ao redor. É isso que mantém a tipografia
 * em 10 px na tela tanto numa caixa de 240 px quanto numa de 1400 px: dentro
 * de um `viewBox` a fonte encolhe junto com a caixa, e era daí que vinham os
 * rótulos ilegíveis e o corte do nome do campo.
 *
 * O dado vem por prop (a rota é quem carrega o resultado). O campo e o passo
 * vêm de `useStageStore` — o seletor de campo é da barra de telemetria.
 *
 * Nada aqui inventa número. Três ausências, três tratamentos:
 *   • série sem dado → `resampleToPlate` devolve `null` → chapa vazia com
 *     travessões, nunca uma grade de zeros;
 *   • célula sem dado → `values[z][t]` vem `NaN` → a célula é desenhada como
 *     ausente (hachura), fora do Turbo, e as leituras do instante viram `—`;
 *   • vão sem dado no perfil → **uma polilinha por corrida contígua** de cotas
 *     medidas. Nenhum segmento atravessa o vão: uma reta ligando duas medições
 *     por cima de uma lacuna afirma que os valores intermediários existem e
 *     são lineares — e a chapa, ao lado, hachura exatamente aquelas cotas.
 */

import {
  useCallback,
  useEffect,
  useId,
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
import { cn } from "@/lib/utils";

/* ── Geometria: unidades internas dos SVGs, nunca px de tela ───────────────
   Cada SVG estica para a caixa que o grid HTML lhe der (`preserveAspectRatio`
   = `none`), então estas constantes só fixam proporções internas. Não há mais
   `PAD_*` nem `VIEW_*`: a moldura de texto virou grid HTML.                 */

const W = 610; // largura interna da chapa
const H = 356; // altura interna da chapa (e da fatia)
const SLICE_W = 118; // largura interna da fatia
const LEGEND_STOPS = 13;

/** Meia-cota de sobreposição: evita costura entre células vizinhas. */
const CELL_BLEED = 0.5;

/** Meia-largura do traço que marca uma cota medida isolada (unidades da fatia). */
const TICK = 5;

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

/**
 * Só a poropressão dissipa. Chamar de "dissipado" a variação de um campo que
 * cresce produz leitura negativa para uma grandeza que não admite sinal — o
 * número era honesto, o rótulo é que mentia. Fora da poropressão a leitura
 * passa a ser variação relativa (em módulo) contra o instante inicial.
 */
const FIELD_DISSIPATES: Record<PlateField, boolean> = {
  displacement: false,
  pressure: true,
  vonMises: false,
};

/* ── Classes de texto: tamanho por token, sempre em px de tela ─────────────
   `text-base` e companhia NÃO funcionam aqui: os tokens `--text-*` moram no
   `:root` e não no `@theme`, então o utilitário curto aplicaria o default do
   Tailwind (1rem). A forma `text-[length:var(--text-2xs)]` é obrigatória.   */

const AXIS_NUM =
  "font-mono tabular-nums text-[length:var(--text-2xs)] text-tertiary";
const AXIS_UNIT =
  "font-mono uppercase text-[length:var(--text-2xs)] text-disabled";

/* ── Leituras derivadas do dado real (nunca de valor inventado) ────────── */

/** Desfaz a normalização 0..1 da grade, devolvendo a unidade real do campo. */
function toRaw(norm: number, grid: PlateGrid): number {
  return grid.min + norm * (grid.max - grid.min);
}

/**
 * t₉₀ — primeiro instante em que a **magnitude** da média da coluna cai a 10%
 * da magnitude inicial. A comparação é em módulo de propósito: um campo com
 * convenção de sinal negativa que cruza o zero produziria razão negativa, e
 * `−0,2 ≤ 0,1` dispararia o critério sem nada ter dissipado — um t₉₀
 * fabricado.
 *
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
  const limit = 0.1 * Math.abs(start);
  for (let i = 0; i < grid.times.length; i++) {
    const m = mean(i);
    if (Number.isFinite(m) && Math.abs(m) <= limit) return grid.times[i];
  }
  return null;
}

/** Notação científica quando há medição; travessão quando não há. */
const EXP = (v: number) => (Number.isFinite(v) ? v.toExponential(2) : "—");

/** Cota em metros com duas casas; travessão quando a cota não é conhecida. */
const MET = (v: number | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : "—";

/* ── Perfil da fatia: corridas contíguas, jamais uma ponte sobre o vão ─── */

interface SliceRun {
  /** Pontos `x,y` da corrida, em unidades internas da fatia. */
  points: string;
  /** Quantas cotas medidas a corrida tem. Uma só não desenha segmento. */
  count: number;
  /** Primeiro (e, quando `count === 1`, único) ponto da corrida. */
  x: number;
  y: number;
}

/**
 * Quebra a coluna `col` da grade em corridas contíguas de cotas medidas.
 * Um vão de `NaN` fecha a corrida corrente: o desenho fica com buraco, que é
 * o que o dado diz.
 */
function toSliceRuns(grid: PlateGrid, col: number, nz: number): SliceRun[] {
  const denom = nz > 1 ? nz - 1 : 1;
  const runs: SliceRun[] = [];
  let current: { x: number; y: number }[] = [];
  const flush = () => {
    if (current.length === 0) return;
    runs.push({
      points: current.map((p) => `${p.x},${p.y}`).join(" "),
      count: current.length,
      x: current[0].x,
      y: current[0].y,
    });
    current = [];
  };
  grid.values.forEach((row, j) => {
    const v = row[col];
    if (Number.isFinite(v)) current.push({ x: v * SLICE_W, y: (j / denom) * H });
    else flush();
  });
  flush();
  return runs;
}

/* ── Estado honesto de vazio ───────────────────────────────────────────── */

function EmptyPlate({ deltaLabel }: { deltaLabel: string }) {
  return (
    <div
      className="flex h-full flex-col items-center justify-center gap-2 p-4"
      data-testid="plate-empty"
    >
      <MicroLabel>No data</MicroLabel>
      <span className="text-center text-[length:var(--text-sm)] text-tertiary">
          Run a simulation to view the plate
      </span>
      <div className="mt-4 flex flex-wrap items-start justify-center gap-x-8 gap-y-3">
        <div data-testid="plate-readout-probe">
          <ChannelReadout label="Probe" value="—" />
        </div>
        <div data-testid="plate-readout-delta">
          <ChannelReadout label={deltaLabel} value="—" />
        </div>
        <div data-testid="plate-readout-t90">
          <ChannelReadout label="t₉₀" value="—" />
        </div>
      </div>
    </div>
  );
}

/* ── Chapa ─────────────────────────────────────────────────────────────── */

export interface SpaceTimePlateProps {
  probe: ProbeSeries;
  /** Physical times of stored mesh frames; may be non-uniform or decimated. */
  frameTimes?: number[];
  /** Colunas da grade (tempo). */
  nt?: number;
  /** Linhas da grade (profundidade). */
  nz?: number;
}

export function SpaceTimePlate({ probe, frameTimes, nt = 56, nz = 34 }: SpaceTimePlateProps) {
  const field = useStageStore((s) => s.field);
  const timestep = useStageStore((s) => s.timestep);
  const totalSteps = useStageStore((s) => s.totalSteps);
  const setTimestep = useStageStore((s) => s.setTimestep);

  const scrubRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  // `useId` traz delimitadores (`«r0»` no React 19) que não sobrevivem a um
  // `url(#…)`; só o miolo alfanumérico entra no id. Sem isto, duas chapas na
  // mesma página resolveriam ambas para os `defs` da primeira.
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const legendId = `plate-legend-${uid}`;
  const absentId = `plate-absent-${uid}`;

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
      if (frameTimes?.length && grid) {
        const time = grid.times[0] + f * (grid.times[grid.times.length - 1] - grid.times[0]);
        let closest = 0;
        frameTimes.forEach((t, i) => { if (Math.abs(t-time) < Math.abs(frameTimes[closest]-time)) closest=i; });
        setTimestep(closest);
      } else setTimestep(Math.round(f * totalSteps));
    },
    [setTimestep, totalSteps, frameTimes, grid],
  );

  // Ponteiro solto FORA da chapa (sem captura disponível) não pode deixar o
  // arrasto preso: sem isto, o próximo passar de mouse sobre a chapa comandaria
  // o passo com botão nenhum apertado, e levaria o palco 3D junto.
  useEffect(() => {
    const release = () => {
      draggingRef.current = false;
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      draggingRef.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      scrubTo(e.clientX);
    },
    [scrubTo],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      // Segunda guarda: chegou movimento sem botão apertado, o arrasto acabou.
      if (e.buttons === 0) {
        draggingRef.current = false;
        return;
      }
      if (draggingRef.current) scrubTo(e.clientX);
    },
    [scrubTo],
  );

  const handlePointerUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  }, []);

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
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

  const dissipates = FIELD_DISSIPATES[field];
  const deltaLabel = dissipates ? "Dissipado" : "Δ relativo";

  // Sem dado reamostrável: travessão, nunca grade de zeros.
  if (!grid) return <EmptyPlate deltaLabel={deltaLabel} />;

  const cw = W / nt;
  const ch = H / nz;
  const timeSpan = grid.times[grid.times.length - 1] - grid.times[0];
  const cursorFrac = frameTimes?.length && timeSpan > 0
    ? Math.min(1, Math.max(0, ((frameTimes[timestep] ?? grid.times[0]) - grid.times[0]) / timeSpan))
    : totalSteps > 0 ? Math.min(1, Math.max(0, timestep / totalSteps)) : 0;
  const cursorPct = cursorFrac * 100;
  const sliceCol = Math.min(nt - 1, Math.max(0, Math.round(cursorFrac * (nt - 1))));
  const probeRow = Math.min(grid.values.length - 1, Math.floor(nz / 2));
  const row = grid.values[probeRow];

  // `values[z][t]` é 0..1 ou NaN (célula sem medição): tudo abaixo respeita isso.
  const probeValue = Number.isFinite(row[sliceCol]) ? toRaw(row[sliceCol], grid) : NaN;
  const probeStart = Number.isFinite(row[0]) ? toRaw(row[0], grid) : NaN;

  // Razão de MAGNITUDES: com convenção de sinal negativa, `v/v₀` cruzando o
  // zero devolveria "dissipação" acima de 100%. `|v|/|v₀|` mede o que a
  // leitura promete — quanto do valor inicial ainda está lá.
  const magRatio =
    Number.isFinite(probeValue) && Number.isFinite(probeStart) && probeStart !== 0
      ? Math.abs(probeValue) / Math.abs(probeStart)
      : null;
  const delta =
    magRatio === null ? null : (dissipates ? 1 - magRatio : magRatio - 1) * 100;
  const tNinety = t90(grid);

  // `depths` já vem em metros, do topo para a base — não há cota a reconstruir.
  const probeZ = grid.depths[probeRow];
  const zTop = grid.depths[0];
  const zBase = grid.depths[grid.depths.length - 1];

  const instant = grid.times[sliceCol];
  const unit = FIELD_UNIT[field];
  const runs = toSliceRuns(grid, sliceCol, nz);

  // Perto do fim, o rótulo do instante vira para a esquerda do cursor.
  // Vira no MEIO, nao a 88%: o rotulo tem ~50px e o limiar precisa valer em
  // qualquer largura de caixa. A 88% sobra `0,12·W`, o que da 73px na chapa
  // larga (cabe) e apenas 17px no painel de 240px, onde a chapa tem 138px —
  // e o rotulo transbordava. A 50% sobra `W/2`, isto e, 69px na caixa mais
  // estreita que existe hoje: cabe com folga, sem medir nada.
  const cursorAtEnd = cursorPct > 50;

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-2">
      {/* Moldura de texto em HTML ao redor da geometria. A linha da chapa tem
          piso de 2rem para que, na caixa mais apertada em que a chapa é
          montada (`min-h-[160px]` na rota `[id]`), ela não colapse a zero. */}
      <div className="grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[1rem_minmax(2rem,1fr)_auto_auto] gap-x-2">
        {/* ── Eixo de profundidade: HTML, 10 px na tela em qualquer caixa ── */}
        <div className="col-start-1 row-start-2 flex flex-col items-end justify-between text-right">
          <span className={AXIS_NUM}>{MET(zTop)}</span>
          <span className={AXIS_UNIT}>z · m</span>
          <span className={AXIS_NUM}>{MET(zBase)}</span>
        </div>

        {/* ── Chapa: tempo × profundidade, cor = campo. Só geometria. ── */}
        <div className="relative col-start-2 row-start-2 min-h-0 border border-strong">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            <defs>
              {/* Célula sem medição: hachura discreta, jamais uma cor do Turbo. */}
              <pattern
                id={absentId}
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
                    width={cw + CELL_BLEED}
                    height={ch + CELL_BLEED}
                    fill={measured ? interpolateTurbo(v) : `url(#${absentId})`}
                  />
                );
              }),
            )}
          </svg>

          {/* Alvo de arrasto: escreve o passo na store (palco 3D e trilho
              seguem). Em HTML, e não num `<rect>`: o anel de `:focus-visible`
              não pinta sobre forma SVG no Safari. */}
          <div
            ref={scrubRef}
            data-testid="plate-scrub"
            role="slider"
            tabIndex={0}
            aria-label="Simulation step on the space-time plate"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={totalSteps}
            aria-valuenow={timestep}
            aria-valuetext={`passo ${timestep} · ${instant.toFixed(2)} s`}
            className="absolute inset-0 cursor-ew-resize touch-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onKeyDown={handleKeyDown}
          />
        </div>

        {/* ── Fatia lateral: perfil do instante sob o cursor. Só geometria. ── */}
        <div className="relative col-start-3 row-start-2 min-h-0 w-14 border border-subtle bg-surface">
          <svg
            viewBox={`0 0 ${SLICE_W} ${H}`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full"
            aria-hidden="true"
          >
            <g data-testid="plate-slice" data-runs={String(runs.length)}>
              {runs.map((run, k) =>
                run.count > 1 ? (
                  <polyline
                    key={k}
                    data-testid={`plate-slice-run-${k}`}
                    data-run-points={run.points}
                    data-run-count={String(run.count)}
                    points={run.points}
                    fill="none"
                    stroke="var(--accent-primary)"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : (
                  // Cota medida isolada entre dois vãos: um traço, nunca um
                  // segmento — não há vizinho a quem ligar.
                  <line
                    key={k}
                    data-testid={`plate-slice-run-${k}`}
                    data-run-points={run.points}
                    data-run-count={String(run.count)}
                    x1={run.x - TICK}
                    x2={run.x + TICK}
                    y1={run.y}
                    y2={run.y}
                    stroke="var(--accent-primary)"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                ),
              )}
            </g>
          </svg>
        </div>

        {/* ── Cursor do passo: caret, linha e instante, todos fora do SVG.
            Move-se por `transform` sobre uma caixa de largura cheia — é como
            um percentual vira posição sem tocar em atributo de geometria. ── */}
        <div className="pointer-events-none relative z-10 col-start-2 row-span-2 row-start-1">
          <div
            className="absolute inset-0"
            data-testid="plate-cursor"
            data-step={String(timestep)}
            style={{ transform: `translateX(${cursorPct}%)` }}
          >
            <div className="absolute left-0 top-[3px] h-0 w-0 -translate-x-1/2 border-x-[5px] border-t-[9px] border-x-transparent border-t-primary" />
            <div className="absolute bottom-0 left-0 top-4 w-px bg-primary" />
            <span
              className={cn(
                "absolute top-0 whitespace-nowrap font-mono tabular-nums text-[length:var(--text-2xs)] text-secondary",
                // `right-[calc(100%+8px)]`, nao `right-2`: esta caixa e
                // `absolute inset-0` deslocada por `translateX(cursorPct%)`,
                // entao a borda DIREITA dela fica a uma largura de chapa
                // adiante do cursor. Com `right-2` o rotulo pousava ali —
                // recortado pelo `overflow-hidden` em /simulations/[id] e
                // escapando do painel em /solver. Com `calc(100%+8px)` a
                // borda direita do rotulo cai 8px a ESQUERDA do cursor, que
                // e onde `textAnchor="end"` o punha antes de o texto sair
                // do SVG.
                cursorAtEnd
                  ? "right-[calc(100%+8px)] text-right"
                  : "left-2",
              )}
            >
              {instant.toFixed(2)} s
            </span>
          </div>
        </div>

        {/* ── Eixo de tempo ── */}
        <div className="col-start-2 row-start-3 flex items-baseline justify-between gap-1 pt-1">
          <span className={AXIS_NUM}>{grid.times[0].toFixed(2)}</span>
          <span className={cn(AXIS_UNIT, "min-w-0 truncate")}>time · s</span>
          <span className={AXIS_NUM}>
            {grid.times[grid.times.length - 1].toFixed(2)}
          </span>
        </div>
        <div className="col-start-3 row-start-3 pt-1">
          <span className={cn(AXIS_UNIT, "block truncate")}>profile</span>
        </div>

        {/* ── Barra de cor: mesmo interpolador da chapa, extremos em unidade
            bruta. Horizontal e rente ao rodapé para não roubar largura da
            chapa: uma coluna de rótulos à direita custaria ~110 px dos 240 px
            do painel de sondas. ── */}
        <div className="col-span-3 col-start-1 row-start-4 flex items-center gap-2 pt-2">
          <span className={cn(AXIS_UNIT, "min-w-0 shrink truncate")}>
            {FIELD_LABEL[field]} · {unit}
          </span>
          <span className={AXIS_NUM}>{EXP(grid.min)}</span>
          <svg
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            className="h-1.5 min-w-0 flex-1"
            aria-hidden="true"
          >
            <defs>
              {/* Barra gerada do MESMO interpolador que pinta as células. */}
              <linearGradient id={legendId} x1="0" y1="0" x2="1" y2="0">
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
            </defs>
            <rect
              data-testid="plate-legend-bar"
              width={100}
              height={6}
              fill={`url(#${legendId})`}
            />
          </svg>
          <span className={AXIS_NUM}>{EXP(grid.max)}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-start gap-x-8 gap-y-3 border-t border-subtle pt-3">
        <div data-testid="plate-readout-probe">
          <ChannelReadout
            label={`Probe z ${MET(probeZ)} m`}
            value={EXP(probeValue)}
            unit={Number.isFinite(probeValue) ? unit : undefined}
          />
        </div>
        <div data-testid="plate-readout-delta">
          <ChannelReadout
            label={deltaLabel}
            value={delta === null ? "—" : delta.toFixed(1)}
            unit={delta === null ? undefined : "%"}
            tone="accent"
          />
        </div>
        <div data-testid="plate-readout-t90">
          <ChannelReadout
            label="t₉₀"
            value={tNinety === null ? "—" : tNinety.toFixed(2)}
            unit={tNinety === null ? undefined : "s"}
          />
        </div>
      </div>
    </div>
  );
}
