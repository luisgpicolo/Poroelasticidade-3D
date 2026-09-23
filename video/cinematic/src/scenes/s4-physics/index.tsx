/**
 * S4 — Física validada (33,0 → 44,0 s · 330 quadros).
 *
 * Quatro painéis em corte seco: Terzaghi (isócronas), Mandel (perfis p/p0),
 * Cryer (pressão central, efeito Mandel–Cryer) e a convergência de malha log-log
 * com o selo "3 de 3 abaixo de 2 %".
 *
 * Todo número vem de resultados/{terzaghi,mandel,cryer}/*.json, copiados para
 * src/data/ por scripts/sync-data.mjs.
 */
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { color, easeInOut, easeOut, fmt, font } from "../../theme";
import {
  AxisX,
  AxisY,
  Camera,
  Dot,
  DrawPath,
  GlowDefs,
  Grain,
  Grid,
  Reveal,
  SourceNote,
  line,
  linScale,
  logScale,
  pow10,
  type Scale,
} from "../../ui";
import terzSummary from "../../data/terzaghi_summary.json";
import terzProfiles from "../../data/terzaghi_profiles.json";
import mandelSummary from "../../data/mandel_summary.json";
import mandelProfiles from "../../data/mandel_profiles.json";
import cryerSummary from "../../data/cryer_summary.json";
import cryerCenter from "../../data/cryer_center_pressure.json";

/* ------------------------------------------------------------------ dados */

const TERZ_L2 = terzSummary.convergence.l2_aggregate[terzSummary.convergence.l2_aggregate.length - 1];
const TERZ_H = terzSummary.convergence.h[terzSummary.convergence.h.length - 1];
const MANDEL_L2 = mandelSummary.finest_l2_aggregate;
const CRYER_L2 = cryerSummary.finest_l2_center;
const CRYER_PEAK_FEM = cryerSummary.mandel_cryer_peak.fem_pc_over_p0_finest;
const CRYER_PEAK_ANA = cryerSummary.mandel_cryer_peak.analytical_pc_over_p0;

const pct = (v: number) => `${fmt.num(v * 100, 2)} %`;

/* ---------------------------------------------------------------- tempos */

const PANEL = 82; // quadros por painel (4 × 82 = 328 de 330)
// Número-herói: entra em HERO_AT e termina a entrada em HERO_AT + 9; repousa até o fim do
// painel: 82 - 49 = 33 quadros = 1,10 s (BRIEF: >= 1,0 s). Com 46 repousava só 0,90 s.
const HERO_AT = 40;
const STARTS = [0, PANEL, PANEL * 2, PANEL * 3];

/* --------------------------------------------------------------- layout */

type Lay = {
  sq: boolean;
  plot: { x0: number; x1: number; y0: number; y1: number };
  heroX: number;
  heroY: number;
  heroSize: number;
  titleY: number;
  labelSize: number;
};

const LAY = (sq: boolean): Lay =>
  sq
    ? {
        sq,
        plot: { x0: 190, x1: 1000, y0: 292, y1: 684 },
        heroX: 48,
        heroY: 744,
        heroSize: 96,
        titleY: 96,
        labelSize: 21,
      }
    : {
        sq,
        plot: { x0: 216, x1: 1160, y0: 268, y1: 868 },
        heroX: 1288,
        heroY: 372,
        heroSize: 132,
        titleY: 92,
        labelSize: 23,
      };

/* ------------------------------------------------------------ primitivos */

const Title: React.FC<{ kicker: string; title: string; sub: string; lay: Lay; lf: number }> = ({
  kicker,
  title,
  sub,
  lay,
  lf,
}) => {
  // Corte seco: no quadro 0 do painel o título já está ~80 % em cena (entrada começa em -8).
  const o = easeOut(interpolate(lf, [-8, 6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const dy = (1 - o) * 14;
  const x = lay.sq ? 48 : 96;
  return (
    <div style={{ position: "absolute", left: x, top: lay.titleY - 44, opacity: o, transform: `translateY(${dy}px)` }}>
      <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.teal, letterSpacing: 2 }}>
        {kicker}
      </div>
      <div
        style={{
          fontFamily: font.sans,
          fontWeight: 600,
          fontSize: lay.sq ? 44 : 50,
          color: color.text,
          letterSpacing: -0.6,
          marginTop: 8,
        }}
      >
        {title}
      </div>
      <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, marginTop: 8 }}>{sub}</div>
    </div>
  );
};

/** Número-herói: aparece inteiro, com leve overshoot de escala, e repousa. */
const Hero: React.FC<{
  value: string;
  label: string;
  note?: string;
  lay: Lay;
  lf: number;
  at: number;
  tone?: string;
}> = ({ value, label, note, lay, lf, at, tone = color.teal }) => {
  const t = easeOut(interpolate(lf, [at, at + 9], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const s = 0.94 + 0.06 * t + 0.02 * Math.sin(Math.PI * t);
  const w = easeInOut(
    interpolate(lf, [at + 4, at + 20], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  return (
    <div style={{ position: "absolute", left: lay.heroX, top: lay.heroY, opacity: t }}>
      <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, letterSpacing: 1 }}>
        {label}
      </div>
      <div
        style={{
          fontFamily: font.mono,
          fontWeight: 700,
          fontSize: lay.heroSize,
          color: tone,
          lineHeight: 1.05,
          marginTop: 10,
          transform: `scale(${s.toFixed(4)})`,
          transformOrigin: "0% 50%",
          textShadow: `0 0 26px ${tone}55`,
        }}
      >
        {value}
      </div>
      <div style={{ width: 420 * w, height: 3, background: tone, opacity: 0.8, marginTop: 6 }} />
      {note ? (
        <div
          style={{
            fontFamily: font.mono,
            fontSize: lay.labelSize,
            color: color.textDim,
            marginTop: 14,
            whiteSpace: "pre-line",
            lineHeight: 1.6,
          }}
        >
          {note}
        </div>
      ) : null}
    </div>
  );
};

const Legend: React.FC<{ lay: Lay; lf: number; items: { c: string; dash: boolean; t: string }[] }> = ({
  lay,
  lf,
  items,
}) => {
  const o = easeOut(interpolate(lf, [8, 20], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <div
      style={{
        position: "absolute",
        left: lay.plot.x0,
        top: lay.plot.y0 - 76,
        display: "flex",
        gap: 34,
        opacity: o,
      }}
    >
      {items.map((it) => (
        <div key={it.t} style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <svg width={40} height={10}>
            <line
              x1={0}
              x2={40}
              y1={5}
              y2={5}
              stroke={it.c}
              strokeWidth={it.dash ? 7 : 4}
              strokeDasharray={it.dash ? "9 8" : undefined}
              strokeLinecap="round"
            />
          </svg>
          <span style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim }}>{it.t}</span>
        </div>
      ))}
    </div>
  );
};

/** Curvas MEF (cheia) + analítica (tracejada), ambas se escrevendo. */
const CurvePair: React.FC<{
  id: string;
  dFem: string;
  dAna: string;
  lf: number;
  at: number;
  plot: Lay["plot"];
  axis?: "x" | "y";
  tone?: string;
}> = ({ id, dFem, dAna, lf, at, plot, axis = "x", tone = color.teal }) => {
  const pa = easeInOut(
    interpolate(lf, [at, at + 30], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const pf = easeInOut(
    interpolate(lf, [at + 6, at + 38], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  return (
    <>
      <Reveal
        id={id}
        x={plot.x0 - 6}
        y={plot.y0 - 30}
        w={plot.x1 - plot.x0 + 12}
        h={plot.y1 - plot.y0 + 36}
        progress={pa}
        axis={axis}
      >
        <path
          d={dAna}
          fill="none"
          stroke={color.series4}
          strokeWidth={7}
          strokeDasharray="11 10"
          strokeLinecap="butt"
          opacity={0.7}
        />
      </Reveal>
      <DrawPath d={dFem} stroke={tone} progress={pf} width={3.2} filter={`url(#glow-${id})`} />
      <GlowDefs id={`glow-${id}`} std={5} />
    </>
  );
};

/* --------------------------------------------------------------- painéis */

/** P1 — Terzaghi: isócronas p/p₀ ao longo da coluna, 4 tempos adimensionais. */
const PanelTerzaghi: React.FC<{ lay: Lay; lf: number }> = ({ lay, lf }) => {
  const p = lay.plot;
  const sx = linScale(0, 1.05, p.x0, p.x1);
  const sy = linScale(0, 1, p.y0, p.y1);
  const g = easeOut(interpolate(lf, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <>
      <Title
        kicker="FÍSICA VALIDADA · 1 DE 3"
        title="Terzaghi — adensamento 1-D"
        sub={`isócronas p/p₀ · malha nz = ${terzSummary.convergence.nz[3]} · h = ${fmt.num(TERZ_H, 3)} m`}
        lay={lay}
        lf={lf}
      />
      <Legend lay={lay} lf={lf} items={[{ c: color.teal, dash: false, t: "MEF" }, { c: color.series4, dash: true, t: "analítico" }]} />
      <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
        <Grid sx={sx} sy={sy} xs={[0, 0.25, 0.5, 0.75, 1]} ys={[0, 0.25, 0.5, 0.75, 1]} opacity={g} />
        <AxisX
          sx={sx}
          y={p.y1}
          ticks={[0, 0.25, 0.5, 0.75, 1].map((v) => ({ v, label: fmt.num(v, 2) }))}
          label="pressão de poro   p/p₀"
          size={lay.labelSize}
          opacity={g}
        />
        <AxisY
          sy={sy}
          x={p.x0}
          ticks={[0, 0.25, 0.5, 0.75, 1].map((v) => ({ v, label: fmt.num(v, 2) }))}
          label="z/H"
          size={lay.labelSize}
          opacity={g}
        />
        {terzProfiles.profiles.map((prof, i) => (
          <CurvePair
            key={prof.Tv_target}
            id={`tz${i}`}
            dFem={line(prof.p_fem_norm, prof.z, sx, sy)}
            dAna={line(prof.p_analytical_norm, prof.z, sx, sy)}
            lf={lf}
            at={6 + i * 5}
            plot={p}
            axis="y"
          />
        ))}
        {terzProfiles.profiles.map((prof, i) => {
          const o = easeOut(
            interpolate(lf, [26 + i * 5, 36 + i * 5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
          );
          const idx = Math.round((prof.z.length - 1) * [0.3, 0.45, 0.62, 0.8][i]);
          return (
            <text
              key={`l${prof.Tv_target}`}
              x={sx(prof.p_fem_norm[idx]) + 18}
              y={sy(prof.z[idx]) + 6}
              fill={color.textDim}
              stroke={color.bg}
              strokeWidth={7}
              paintOrder="stroke"
              fontFamily={font.mono}
              fontSize={lay.labelSize}
              opacity={o}
            >
              {`Tv = ${fmt.num(prof.Tv_target, 2)}`}
            </text>
          );
        })}
      </svg>
      <Hero
        value={pct(TERZ_L2)}
        label="ERRO L2 RELATIVO"
        note={`agregado nos 4 tempos\nmalha mais fina`}
        lay={lay}
        lf={lf}
        at={HERO_AT}
      />
      <SourceNote square={lay.sq}>resultados/terzaghi/summary.json · curves_profiles.json</SourceNote>
    </>
  );
};

/** P2 — Mandel: perfis de pressão ao longo de x/a em 5 tempos. */
const PanelMandel: React.FC<{ lay: Lay; lf: number }> = ({ lay, lf }) => {
  const p = lay.plot;
  const sx = linScale(0, 1, p.x0, p.x1);
  const sy = linScale(0, 1.1, p.y1, p.y0);
  const g = easeOut(interpolate(lf, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const x = mandelProfiles.x_over_a;
  return (
    <>
      <Title
        kicker="FÍSICA VALIDADA · 2 DE 3"
        title="Mandel — efeito Mandel–Cryer"
        sub={`perfis p/p₀ em x/a · malha ${mandelSummary.meshes[2].n_elements.join("×")} · ${fmt.int(
          mandelSummary.meshes[2].ndofs,
        )} gdl`}
        lay={lay}
        lf={lf}
      />
      <Legend lay={lay} lf={lf} items={[{ c: color.teal, dash: false, t: "MEF" }, { c: color.series4, dash: true, t: "analítico (400 raízes)" }]} />
      <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
        <Grid sx={sx} sy={sy} xs={[0, 0.25, 0.5, 0.75, 1]} ys={[0, 0.25, 0.5, 0.75, 1]} opacity={g} />
        <line
          x1={p.x0}
          x2={p.x1}
          y1={sy(1)}
          y2={sy(1)}
          stroke={color.amber}
          strokeWidth={2}
          strokeDasharray="6 8"
          opacity={g * 0.6}
        />
        <AxisX
          sx={sx}
          y={p.y1}
          ticks={[0, 0.25, 0.5, 0.75, 1].map((v) => ({ v, label: fmt.num(v, 2) }))}
          label="posição   x/a"
          size={lay.labelSize}
          opacity={g}
        />
        <AxisY
          sy={sy}
          x={p.x0}
          ticks={[0, 0.25, 0.5, 0.75, 1].map((v) => ({ v, label: fmt.num(v, 2) }))}
          label="p/p₀"
          size={lay.labelSize}
          opacity={g}
        />
        {mandelProfiles.targets.map((t, i) => (
          <CurvePair
            key={t.tv}
            id={`md${i}`}
            dFem={line(x, t.p_fem_over_p0, sx, sy)}
            dAna={line(x, t.p_ana_over_p0, sx, sy)}
            lf={lf}
            at={6 + i * 4}
            plot={p}
          />
        ))}
        {(() => {
          const o = easeOut(
            interpolate(lf, [30, 42], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
          );
          return (
            <>
              <text
                x={sx(0.1)}
                y={sy(0.72)}
                fill={color.textDim}
                stroke={color.bg}
                strokeWidth={7}
                paintOrder="stroke"
                fontFamily={font.mono}
                fontSize={lay.labelSize}
                opacity={o}
              >
                {`Tv = ${mandelProfiles.targets.map((t) => fmt.num(t.tv, 2)).join(" · ")}`}
              </text>
              <text
                x={sx(0.1)}
                y={sy(0.72) + lay.labelSize * 1.7}
                fill={color.textDim}
                stroke={color.bg}
                strokeWidth={7}
                paintOrder="stroke"
                fontFamily={font.mono}
                fontSize={lay.labelSize}
                opacity={o * 0.8}
              >
                o tempo adensa o perfil ↓
              </text>
              <text
                x={p.x1 - 12}
                y={sy(1) + lay.labelSize + 14}
                fill={color.amber}
                stroke={color.bg}
                strokeWidth={7}
                paintOrder="stroke"
                textAnchor="end"
                fontFamily={font.mono}
                fontSize={lay.labelSize}
                opacity={o * 0.9}
              >
                p = p₀
              </text>
            </>
          );
        })()}
      </svg>
      <Hero
        value={pct(MANDEL_L2)}
        label="ERRO L2 RELATIVO"
        note={`agregado nos 5 tempos\nmalha mais fina`}
        lay={lay}
        lf={lf}
        at={HERO_AT}
      />
      <SourceNote square={lay.sq}>resultados/mandel/summary.json · curvas_perfis.json</SourceNote>
    </>
  );
};

/** P3 — Cryer: pressão no centro da esfera × tempo adimensional (eixo log). */
const PanelCryer: React.FC<{ lay: Lay; lf: number }> = ({ lay, lf }) => {
  const p = lay.plot;
  const sx = logScale(2.5e-4, 1, p.x0, p.x1);
  const sy = linScale(0, 1.25, p.y1, p.y0);
  const g = easeOut(interpolate(lf, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const gx = [1e-3, 1e-2, 1e-1, 1];
  const peakIdx = cryerCenter.p_fem_over_p0.indexOf(Math.max(...cryerCenter.p_fem_over_p0));
  const tPeak = easeOut(
    interpolate(lf, [40, 52], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  return (
    <>
      <Title
        kicker="FÍSICA VALIDADA · 3 DE 3"
        title="Cryer — esfera 3-D"
        sub={`pressão no centro · h = ${fmt.num(cryerSummary.meshes[2].h, 4)} · ${fmt.int(
          cryerSummary.meshes[2].ndofs,
        )} gdl`}
        lay={lay}
        lf={lf}
      />
      <Legend lay={lay} lf={lf} items={[{ c: color.teal, dash: false, t: "MEF" }, { c: color.series4, dash: true, t: "analítico (2 000 raízes)" }]} />
      <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
        <Grid sx={sx} sy={sy} xs={gx} ys={[0, 0.25, 0.5, 0.75, 1, 1.25]} opacity={g} />
        <line
          x1={p.x0}
          x2={p.x1}
          y1={sy(1)}
          y2={sy(1)}
          stroke={color.amber}
          strokeWidth={2}
          strokeDasharray="6 8"
          opacity={g * 0.6}
        />
        <AxisX
          sx={sx}
          y={p.y1}
          ticks={gx.map((v) => ({ v, label: v >= 1 ? "1" : pow10(Math.log10(v)) }))}
          label="tempo adimensional   Tv"
          size={lay.labelSize}
          opacity={g}
        />
        <AxisY
          sy={sy}
          x={p.x0}
          ticks={[0, 0.25, 0.5, 0.75, 1, 1.25].map((v) => ({ v, label: fmt.num(v, 2) }))}
          label="p_c/p₀"
          size={lay.labelSize}
          opacity={g}
        />
        <CurvePair
          id="cr0"
          dFem={line(cryerCenter.tv_fem, cryerCenter.p_fem_over_p0, sx, sy)}
          dAna={line(cryerCenter.tv_ana, cryerCenter.p_ana_over_p0, sx, sy)}
          lf={lf}
          at={6}
          plot={p}
        />
        <Dot
          cx={sx(cryerCenter.tv_fem[peakIdx])}
          cy={sy(cryerCenter.p_fem_over_p0[peakIdx])}
          r={9}
          fill={color.amber}
          t={tPeak}
          filter="url(#glow-cr0)"
        />
        <text
          x={sx(cryerCenter.tv_fem[peakIdx]) + (lay.sq ? -22 : 22)}
          y={sy(cryerCenter.p_fem_over_p0[peakIdx]) - 16}
          textAnchor={lay.sq ? "end" : "start"}
          fill={color.amber}
          stroke={color.bg}
          strokeWidth={7}
          paintOrder="stroke"
          fontFamily={font.mono}
          fontSize={lay.labelSize}
          opacity={tPeak}
        >
          {`pico ${fmt.num(CRYER_PEAK_FEM, 3)}  ·  analítico ${fmt.num(CRYER_PEAK_ANA, 3)}`}
        </text>
      </svg>
      <Hero
        value={pct(CRYER_L2)}
        label="ERRO L2 RELATIVO"
        note={`curva de pressão central\nperfis radiais: ${pct(cryerSummary.finest_l2_radial_aggregate)}`}
        lay={lay}
        lf={lf}
        at={HERO_AT}
      />
      <SourceNote square={lay.sq}>resultados/cryer/summary.json · curva_pressao_central.json</SourceNote>
    </>
  );
};

/** P4 — convergência de malha log-log + selo. */
const PanelConvergence: React.FC<{ lay: Lay; lf: number }> = ({ lay, lf }) => {
  // no 1:1 o selo e a lista ocupam o rodapé: o gráfico encurta para não colidir
  const p = lay.sq ? { ...lay.plot, y1: lay.plot.y1 - 68 } : lay.plot;
  const sx = logScale(0.28, 0.026, p.x0, p.x1);
  const sy: Scale = logScale(0.002, 0.12, p.y1, p.y0);
  const g = easeOut(interpolate(lf, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const series = [
    {
      name: "Terzaghi · L2 agregado",
      tone: color.teal,
      h: terzSummary.convergence.h,
      l2: terzSummary.convergence.l2_aggregate,
    },
    {
      name: "Cryer · L2 da pressão central",
      tone: color.amber,
      h: cryerSummary.meshes.map((m) => m.h),
      l2: cryerSummary.meshes.map((m) => m.l2_center),
    },
  ];
  const xs = [0.25, 0.125, 0.0625, 0.03125];
  const ys = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1];
  const seal = easeOut(interpolate(lf, [40, 50], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <>
      <Title
        kicker="FÍSICA VALIDADA · CONVERGÊNCIA"
        title="Erro × tamanho de elemento"
        sub="escala log-log · critério do projeto: L2 < 2 %"
        lay={lay}
        lf={lf}
      />
      <Legend
        lay={lay}
        lf={lf}
        items={[
          { c: color.teal, dash: false, t: "Terzaghi" },
          { c: color.amber, dash: false, t: "Cryer" },
          { c: color.series3, dash: true, t: "critério 2 %" },
        ]}
      />
      <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
        <GlowDefs id="glow-cv" std={6} />
        <Grid sx={sx} sy={sy} xs={xs} ys={ys} opacity={g} />
        <AxisX
          sx={sx}
          y={p.y1}
          ticks={xs.map((v) => ({ v, label: fmt.num(v, 3) }))}
          label="tamanho de elemento   h"
          size={lay.labelSize}
          opacity={g}
        />
        <AxisY
          sy={sy}
          x={p.x0}
          ticks={ys.map((v) => ({ v, label: `${fmt.num(v * 100, 1)}` }))}
          label="erro L2 relativo (%)"
          size={lay.labelSize}
          opacity={g}
        />
        <line
          x1={p.x0}
          x2={p.x1}
          y1={sy(0.02)}
          y2={sy(0.02)}
          stroke={color.series3}
          strokeWidth={3}
          strokeDasharray="12 9"
          opacity={g * 0.9}
        />
        <text
          x={p.x1 - 8}
          y={sy(0.02) - 14}
          fill={color.series3}
          fontFamily={font.mono}
          fontSize={lay.labelSize}
          textAnchor="end"
          opacity={g * 0.9}
        >
          critério 2 %
        </text>
        {series.map((s, si) => {
          const at = 8 + si * 10;
          const prog = easeInOut(
            interpolate(lf, [at, at + 26], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
          );
          return (
            <g key={s.name}>
              <DrawPath
                d={line(s.h, s.l2, sx, sy)}
                stroke={s.tone}
                progress={prog}
                width={4}
                filter="url(#glow-cv)"
                opacity={0.9}
              />
              {s.h.map((h, i) => {
                const a = at + 4 + (i * 24) / Math.max(1, s.h.length - 1);
                const t = easeOut(
                  interpolate(lf, [a, a + 8], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
                );
                return <Dot key={h} cx={sx(h)} cy={sy(s.l2[i])} r={8} fill={s.tone} t={t} />;
              })}
            </g>
          );
        })}
      </svg>
      <div
        style={{
          position: "absolute",
          left: lay.heroX,
          top: lay.sq ? 694 : 372,
          opacity: seal,
          transform: `scale(${(0.94 + 0.06 * seal).toFixed(3)})`,
          transformOrigin: "0% 50%",
        }}
      >
        <div
          style={{
            display: "inline-block",
            border: `3px solid ${color.teal}`,
            borderRadius: 10,
            padding: lay.sq ? "14px 22px" : "18px 26px",
            fontFamily: font.sans,
            fontWeight: 700,
            fontSize: lay.sq ? 38 : 44,
            color: color.teal,
            letterSpacing: -0.5,
            boxShadow: `0 0 34px ${color.teal}33`,
          }}
        >
          3 de 3 abaixo de 2 %
        </div>
        <div
          style={{
            fontFamily: font.mono,
            fontSize: lay.labelSize,
            color: color.textDim,
            marginTop: 20,
            lineHeight: 1.85,
            width: lay.sq ? 984 : 536,
          }}
        >
          {[
            `Terzaghi   ${pct(TERZ_L2)}`,
            `Mandel     ${pct(MANDEL_L2)}`,
            `Cryer      ${pct(CRYER_L2)}`,
          ].map((l) => (
            <div key={l} style={{ whiteSpace: "pre" }}>
              {l}
            </div>
          ))}
          <div style={{ marginTop: 14 }}>
            {`Mandel refina de ${pct(mandelSummary.meshes[0].l2_aggregate)} a ${pct(MANDEL_L2)}`}
          </div>
          <div>{`${fmt.int(mandelSummary.meshes[0].ndofs)} → ${fmt.int(mandelSummary.meshes[2].ndofs)} gdl`}</div>
        </div>
      </div>
      <SourceNote square={lay.sq}>
        resultados/terzaghi/curves_convergence.json · resultados/cryer/summary.json
      </SourceNote>
    </>
  );
};

/* ----------------------------------------------------------------- cena */

const Scene: React.FC<{ sq: boolean }> = ({ sq }) => {
  const f = useCurrentFrame();
  const lay = LAY(sq);
  const idx = Math.min(3, Math.floor(f / PANEL));
  const lf = f - STARTS[idx];
  const panels = [PanelTerzaghi, PanelMandel, PanelCryer, PanelConvergence];
  const P = panels[idx];
  // flash curto de 2 quadros no corte entre painéis (8 % de branco)
  const flash = idx > 0 && lf < 2 ? 0.08 * (1 - lf / 2) : 0;
  return (
    <AbsoluteFill style={{ background: color.bg }}>
      <Camera from={0} dur={PANEL * 4} zoom={0.05} drift={sq ? 6 : 12} tilt={0.25} depth={1}>
        <AbsoluteFill>
          <P lay={lay} lf={lf} />
        </AbsoluteFill>
      </Camera>
      <AbsoluteFill style={{ background: "#ffffff", opacity: flash, pointerEvents: "none" }} />
      <Grain />
    </AbsoluteFill>
  );
};

export const Scene16x9: React.FC = () => <Scene sq={false} />;
export const Scene1x1: React.FC = () => <Scene sq />;
