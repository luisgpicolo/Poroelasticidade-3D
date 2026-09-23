/**
 * S6 — Modelos (50,5 → 60,5 s · 300 quadros).
 *
 * Três tempos: barras do erro L2 dos 5 substitutos → Pareto tempo × erro (log-log)
 * com o speedup de 4 317× e a conta 11 345 ms ÷ 2,63 ms → índices de Sobol
 * (S1/ST) com "E domina o recalque".
 *
 * Fontes: resultados/ml/comparacao/comparacao_modelos.json e
 * resultados/ml/sobol/sobol_indices.json (via scripts/sync-data.mjs).
 */
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { color, easeInOut, easeOut, fmt, font } from "../../theme";
import { AxisX, AxisY, Camera, Dot, GlowDefs, Grain, Grid, SourceNote, logScale, pow10, type Scale } from "../../ui";
import comp from "../../data/comparacao_modelos.json";
import sobol from "../../data/sobol_indices.json";

/* ------------------------------------------------------------------ dados */

type ModelKey = "gp" | "mlp" | "pinn" | "fno" | "rf";
const SHORT: Record<ModelKey, string> = { gp: "GP", mlp: "MLP", pinn: "PINN", fno: "FNO", rf: "RF" };

const M = comp.modelos;
const model = (k: ModelKey) => ({
  key: k,
  short: SHORT[k],
  label: M[k].label,
  relL2: M[k].fields_test.aggregate.rel_l2,
  r2: M[k].fields_test.aggregate.r2,
  ms: M[k].timing.t_per_sample_ms_mean,
});
/** ordenados do menor para o maior erro */
const MODELS = (["gp", "mlp", "pinn", "fno", "rf"] as ModelKey[]).map(model);
const BEST = MODELS[0];

const FEM_MS = comp.baseline_fem.media_sample_wall_time_s_h5 * 1000; // 11 345,036 ms (média medida no H5)
const FEM_MS_PROGRESS = comp.baseline_fem.s_por_amostra * 1000; // 11 980 ms (progress.json)
const SPEEDUP = FEM_MS / BEST.ms; // 4 317×
const SPEEDUP_PROGRESS = FEM_MS_PROGRESS / BEST.ms; // 4 559×

const SOB = sobol.sobol_surrogate.settlement;
const PARAMS: { key: keyof typeof SOB.S1; label: string }[] = [
  { key: "young_modulus", label: "módulo de Young  E" },
  { key: "poisson_ratio", label: "coef. de Poisson  ν" },
  { key: "biot_coefficient", label: "coef. de Biot  α" },
  { key: "porosity", label: "porosidade  φ" },
  { key: "permeability", label: "permeabilidade  k" },
];
const S1_E = SOB.S1.young_modulus;
const ST_E = SOB.ST.young_modulus;

const pct = (v: number) => `${fmt.num(v * 100, 2)} %`;
const idx = (v: number) => (Math.abs(v) < 0.005 ? fmt.num(0, 2) : fmt.num(v, 2));

/* ---------------------------------------------------------------- tempos */

const B1 = 0;
const B2 = 104;
const B3 = 206;

/* --------------------------------------------------------------- layout */

type Lay = {
  sq: boolean;
  labelSize: number;
  titleSize: number;
  pad: number;
  bars: { labelX: number; x0: number; x1: number; y0: number; step: number; h: number };
  pareto: { x0: number; x1: number; y0: number; y1: number };
  sobolBars: { labelX: number; x0: number; x1: number; y0: number; step: number; h: number };
  hero: { x: number; y: number; size: number };
};

const LAY = (sq: boolean): Lay =>
  sq
    ? {
        sq,
        labelSize: 21,
        titleSize: 44,
        pad: 48,
        bars: { labelX: 250, x0: 274, x1: 1012, y0: 296, step: 78, h: 40 },
        pareto: { x0: 172, x1: 1012, y0: 296, y1: 646 },
        sobolBars: { labelX: 330, x0: 352, x1: 900, y0: 300, step: 80, h: 22 },
        hero: { x: 48, y: 708, size: 92 },
      }
    : {
        sq,
        labelSize: 23,
        titleSize: 50,
        pad: 96,
        bars: { labelX: 430, x0: 460, x1: 1520, y0: 312, step: 100, h: 48 },
        pareto: { x0: 276, x1: 1180, y0: 300, y1: 826 },
        sobolBars: { labelX: 520, x0: 546, x1: 1560, y0: 320, step: 104, h: 26 },
        hero: { x: 96, y: 800, size: 96 },
      };

/* ------------------------------------------------------------ primitivos */

const Head: React.FC<{ kicker: string; title: string; sub: string; lay: Lay; lf: number }> = ({
  kicker,
  title,
  sub,
  lay,
  lf,
}) => {
  // Corte seco: título ~80 % em cena no quadro 0 do beat (entrada começa em -8).
  const o = easeOut(interpolate(lf, [-8, 6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <div
      style={{
        position: "absolute",
        left: lay.pad,
        top: lay.sq ? 52 : 48,
        opacity: o,
        transform: `translateY(${(1 - o) * 14}px)`,
      }}
    >
      <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.teal, letterSpacing: 2 }}>{kicker}</div>
      <div
        style={{
          fontFamily: font.sans,
          fontWeight: 600,
          fontSize: lay.titleSize,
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

const HeroNum: React.FC<{
  lay: Lay;
  lf: number;
  at: number;
  label: string;
  value: string;
  note?: string;
  tone?: string;
  pos?: { x: number; y: number; size: number };
}> = ({ lay, lf, at, label, value, note, tone = color.teal, pos }) => {
  const P = pos ?? lay.hero;
  const t = easeOut(interpolate(lf, [at, at + 9], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const s = 0.94 + 0.06 * t + 0.02 * Math.sin(Math.PI * t);
  return (
    <div style={{ position: "absolute", left: P.x, top: P.y, opacity: t }}>
      <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, letterSpacing: 1 }}>
        {label}
      </div>
      <div
        style={{
          fontFamily: font.mono,
          fontWeight: 700,
          fontSize: P.size,
          color: tone,
          lineHeight: 1.08,
          marginTop: 6,
          transform: `scale(${s.toFixed(4)})`,
          transformOrigin: "0% 50%",
          textShadow: `0 0 26px ${tone}55`,
        }}
      >
        {value}
      </div>
      {note ? (
        <div
          style={{
            fontFamily: font.mono,
            fontSize: lay.labelSize,
            color: color.textDim,
            marginTop: 10,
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

/** Barra horizontal com overshoot <= 4 % e valor no fim. */
const Bar: React.FC<{
  x0: number;
  y: number;
  w: number;
  h: number;
  t: number;
  tone: string;
  value: string;
  labelSize: number;
  glow?: boolean;
}> = ({ x0, y, w, h, t, tone, value, labelSize, glow }) => {
  const k = Math.max(0, Math.min(1, t));
  const over = 1 + 0.04 * Math.sin(Math.PI * k); // overshoot <= 4 %
  const width = Math.max(0, w * k * over);
  return (
    <g>
      <rect
        x={x0}
        y={y}
        width={width}
        height={h}
        fill={tone}
        rx={3}
        opacity={0.92}
        filter={glow ? "url(#s6glow)" : undefined}
      />
      <text
        x={x0 + width + 16}
        y={y + h * 0.5 + labelSize * 0.36}
        fill={tone}
        fontFamily={font.mono}
        fontSize={labelSize + 4}
        opacity={easeOut(Math.max(0, Math.min(1, (k - 0.75) * 4)))}
      >
        {value}
      </text>
    </g>
  );
};

/* ------------------------------------------------------------- tempo 1 */

const BeatBars: React.FC<{ lay: Lay; lf: number }> = ({ lay, lf }) => {
  const b = lay.bars;
  const maxV = 0.07; // escala das barras: 0 a 7 % (o critério do projeto é 10 %)
  const o = easeOut(interpolate(lf, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <>
      <Head
        kicker="MODELOS SUBSTITUTOS · ERRO"
        title="Cinco modelos, um conjunto de teste"
        sub={`L2 relativo agregado · ${fmt.int(75)} amostras de teste · ${comp.aprovacao.n_aprovados} de ${
          comp.aprovacao.n_modelos_avaliados
        } aprovados`}
        lay={lay}
        lf={lf}
      />
      <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
        <GlowDefs id="s6glow" std={7} />
        {[0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07].map((v) => (
          <line
            key={v}
            x1={b.x0 + (b.x1 - b.x0) * (v / maxV)}
            x2={b.x0 + (b.x1 - b.x0) * (v / maxV)}
            y1={b.y0 - 26}
            y2={b.y0 + b.step * 4 + b.h + 16}
            stroke={color.grid}
            strokeWidth={1.5}
            opacity={o}
          />
        ))}
        {[0.02, 0.04, 0.06].map((v) => (
          <text
            key={`t${v}`}
            x={b.x0 + (b.x1 - b.x0) * (v / maxV)}
            y={b.y0 - 36}
            fill={color.textDim}
            fontFamily={font.mono}
            fontSize={lay.labelSize}
            textAnchor="middle"
            opacity={o}
          >
            {pct(v)}
          </text>
        ))}
        {MODELS.map((m, i) => {
          const at = 8 + i * 6;
          const t = easeOut(
            interpolate(lf, [at, at + 26], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
          );
          const y = b.y0 + i * b.step;
          const best = m.key === BEST.key;
          return (
            <g key={m.key}>
              <text
                x={b.labelX}
                y={y + b.h * 0.5 + lay.labelSize * 0.36 - (lay.sq ? 10 : 12)}
                fill={best ? color.teal : color.text}
                fontFamily={font.mono}
                fontSize={lay.labelSize + 8}
                textAnchor="end"
                opacity={o}
              >
                {m.short}
              </text>
              <text
                x={b.labelX}
                y={y + b.h * 0.5 + lay.labelSize * 0.36 + (lay.sq ? 16 : 20)}
                fill={color.textDim}
                fontFamily={font.mono}
                fontSize={lay.labelSize - 3}
                textAnchor="end"
                opacity={o * 0.9}
              >
                {m.label}
              </text>
              <Bar
                x0={b.x0}
                y={y}
                w={(b.x1 - b.x0) * (m.relL2 / maxV)}
                h={b.h}
                t={t}
                tone={best ? color.teal : color.series4}
                value={pct(m.relL2)}
                labelSize={lay.labelSize}
                glow={best}
              />
            </g>
          );
        })}
      </svg>
      <HeroNum
        lay={lay}
        lf={lf}
        at={62}
        label="MELHOR MODELO · PROCESSO GAUSSIANO"
        value={pct(BEST.relL2)}
        note={`R² = ${fmt.num(BEST.r2, 5)}  ·  critério do projeto: R² ≥ 0,90 e L2 ≤ 10 %`}
      />
      <SourceNote square={lay.sq}>resultados/ml/comparacao/comparacao_modelos.json</SourceNote>
    </>
  );
};

/* ------------------------------------------------------------- tempo 2 */

const BeatPareto: React.FC<{ lay: Lay; lf: number }> = ({ lay, lf }) => {
  const p = lay.pareto;
  const sx: Scale = logScale(1.6, 26000, p.x0, p.x1);
  const sy: Scale = logScale(0.0015, 0.12, p.y1, p.y0);
  const o = easeOut(interpolate(lf, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const femIn = easeOut(interpolate(lf, [10, 22], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const arrow = easeInOut(
    interpolate(lf, [44, 58], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const xs = [10, 100, 1000, 10000];
  const ys = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1];
  const yGp = sy(BEST.relL2);
  return (
    <>
      <Head
        kicker="MODELOS SUBSTITUTOS · PARETO"
        title="Tempo × erro, em escala log"
        sub="tempo por amostra: lote = 1, 10 aquecimentos + 50 medições"
        lay={lay}
        lf={lf}
      />
      <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
        <GlowDefs id="s6pglow" std={8} />
        <Grid sx={sx} sy={sy} xs={xs} ys={ys} opacity={o} />
        <AxisX
          sx={sx}
          y={p.y1}
          ticks={xs.map((v) => ({ v, label: pow10(Math.log10(v)) }))}
          label="tempo por amostra   (ms)"
          size={lay.labelSize}
          opacity={o}
        />
        <AxisY
          sy={sy}
          x={p.x0}
          ticks={ys.map((v) => ({ v, label: fmt.num(v * 100, 1) }))}
          label="erro L2 relativo (%)"
          size={lay.labelSize}
          opacity={o}
        />
        {/* linha de base do MEF (média medida nas 500 amostras) */}
        <line
          x1={sx(FEM_MS)}
          x2={sx(FEM_MS)}
          y1={p.y0}
          y2={p.y1}
          stroke={color.amber}
          strokeWidth={3}
          strokeDasharray="12 9"
          opacity={femIn * 0.95}
        />
        <text
          x={sx(FEM_MS)}
          y={p.y0 - 16}
          fill={color.amber}
          fontFamily={font.mono}
          fontSize={lay.labelSize}
          textAnchor="end"
          opacity={femIn}
        >
          {`MEF  ${fmt.int(FEM_MS)} ms`}
        </text>
        {/* seta do speedup: do GP até a base do MEF */}
        <g opacity={arrow}>
          <line
            x1={sx(BEST.ms)}
            x2={sx(BEST.ms) + (sx(FEM_MS) - sx(BEST.ms)) * arrow}
            y1={yGp - (lay.sq ? 52 : 64)}
            y2={yGp - (lay.sq ? 52 : 64)}
            stroke={color.teal}
            strokeWidth={3}
            opacity={0.9}
          />
          <polygon
            points={`${sx(FEM_MS)},${yGp - (lay.sq ? 52 : 64)} ${sx(FEM_MS) - 18},${yGp - (lay.sq ? 52 : 64) - 9} ${
              sx(FEM_MS) - 18
            },${yGp - (lay.sq ? 52 : 64) + 9}`}
            fill={color.teal}
            opacity={arrow > 0.92 ? 1 : 0}
          />
        </g>
        {MODELS.map((m, i) => {
          const at = 14 + i * 6;
          const t = easeOut(
            interpolate(lf, [at, at + 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
          );
          const best = m.key === BEST.key;
          return (
            <g key={m.key}>
              <Dot
                cx={sx(m.ms)}
                cy={sy(m.relL2)}
                r={best ? 13 : 9}
                fill={best ? color.teal : color.series4}
                t={t}
                filter={best ? "url(#s6pglow)" : undefined}
              />
              <text
                x={sx(m.ms) + (m.key === "fno" ? -20 : best ? 26 : 20)}
                y={sy(m.relL2) + (best ? 10 : 8)}
                textAnchor={m.key === "fno" ? "end" : "start"}
                fill={best ? color.teal : color.textDim}
                stroke={color.bg}
                strokeWidth={7}
                paintOrder="stroke"
                fontFamily={font.mono}
                fontSize={lay.labelSize + (best ? 6 : 0)}
                opacity={t}
              >
                {`${m.short}  ${fmt.num(m.ms, 2)} ms`}
              </text>
            </g>
          );
        })}
      </svg>
      <HeroNum
        lay={lay}
        lf={lf}
        at={52}
        label="MESMA RESPOSTA, PELO SUBSTITUTO"
        value={`${fmt.int(SPEEDUP)}×`}
        note={`${fmt.int(FEM_MS)} ms ÷ ${fmt.num(BEST.ms, 2)} ms
MEF medido ÷ GP medido`}
        pos={lay.sq ? { x: 48, y: 716, size: 92 } : { x: 1268, y: 400, size: 104 }}
      />
      <SourceNote square={lay.sq}>
        {`comparacao_modelos.json · bases do MEF: ${fmt.num(FEM_MS / 1000, 3)} s medida no dataset (→ ${fmt.int(
          SPEEDUP,
        )}×) e ${fmt.num(FEM_MS_PROGRESS / 1000, 2)} s do progress.json (→ ${fmt.int(SPEEDUP_PROGRESS)}×)`}
      </SourceNote>
    </>
  );
};

/* ------------------------------------------------------------- tempo 3 */

const BeatSobol: React.FC<{ lay: Lay; lf: number }> = ({ lay, lf }) => {
  const b = lay.sobolBars;
  const o = easeOut(interpolate(lf, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const w = b.x1 - b.x0;
  return (
    <>
      <Head
        kicker="SENSIBILIDADE · SOBOL"
        title="Quem manda no recalque"
        sub={`${sobol.method === "sobol_saltelli" ? "Saltelli" : sobol.method} · ${fmt.int(
          sobol.n_base_samples,
        )} amostras base · ${fmt.int(sobol.n_evaluations)} avaliações do substituto`}
        lay={lay}
        lf={lf}
      />
      <div
        style={{
          position: "absolute",
          left: b.x0,
          top: b.y0 - (lay.sq ? 58 : 72),
          display: "flex",
          gap: 32,
          opacity: o,
          fontFamily: font.mono,
          fontSize: lay.labelSize,
          color: color.textDim,
        }}
      >
        <span style={{ color: color.teal }}>■ S1 · efeito principal</span>
        <span style={{ color: color.amber }}>■ ST · efeito total</span>
      </div>
      <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
        <GlowDefs id="s6sglow" std={6} />
        {[0, 0.25, 0.5, 0.75, 1].map((v) => (
          <g key={v}>
            <line
              x1={b.x0 + w * v}
              x2={b.x0 + w * v}
              y1={b.y0 - 18}
              y2={b.y0 + b.step * 4 + b.h * 2 + 22}
              stroke={color.grid}
              strokeWidth={1.5}
              opacity={o}
            />
            <text
              x={b.x0 + w * v}
              y={b.y0 + b.step * 4 + b.h * 2 + 52}
              fill={color.textDim}
              fontFamily={font.mono}
              fontSize={lay.labelSize}
              textAnchor="middle"
              opacity={o}
            >
              {fmt.num(v, 2)}
            </text>
          </g>
        ))}
        {PARAMS.map((prm, i) => {
          const at = 8 + i * 5;
          const t = easeOut(
            interpolate(lf, [at, at + 22], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
          );
          const y = b.y0 + i * b.step;
          const s1 = Math.max(0, SOB.S1[prm.key]);
          const st = Math.max(0, SOB.ST[prm.key]);
          const top = i === 0;
          return (
            <g key={prm.key}>
              <text
                x={b.labelX}
                y={y + b.h + 6}
                fill={top ? color.text : color.textDim}
                fontFamily={font.mono}
                fontSize={lay.labelSize}
                textAnchor="end"
                opacity={o}
              >
                {prm.label}
              </text>
              <Bar
                x0={b.x0}
                y={y}
                w={w * s1}
                h={b.h}
                t={t}
                tone={color.teal}
                value={idx(SOB.S1[prm.key])}
                labelSize={lay.labelSize}
                glow={top}
              />
              <Bar
                x0={b.x0}
                y={y + b.h + 6}
                w={w * st}
                h={b.h}
                t={t}
                tone={color.amber}
                value={idx(SOB.ST[prm.key])}
                labelSize={lay.labelSize}
              />
            </g>
          );
        })}
      </svg>
      <HeroNum
        lay={lay}
        lf={lf}
        at={52}
        label="EFEITO PRINCIPAL DO MÓDULO DE YOUNG"
        value={`S1 = ${fmt.num(S1_E, 2)}`}
        note={`E domina o recalque
ST = ${fmt.num(ST_E, 2)}  ·  soma dos S1 = ${fmt.num(SOB.sum_S1, 2)}`}
        pos={lay.sq ? { x: 48, y: 752, size: 88 } : { x: 816, y: 548, size: 104 }}
      />
      <SourceNote square={lay.sq}>resultados/ml/sobol/sobol_indices.json (recalque · surrogate GP)</SourceNote>
    </>
  );
};

/* ------------------------------------------------------------------ cena */

const Scene: React.FC<{ sq: boolean }> = ({ sq }) => {
  const f = useCurrentFrame();
  const lay = LAY(sq);
  const beat = f < B2 ? 0 : f < B3 ? 1 : 2;
  const lf = f - [B1, B2, B3][beat];
  const Beats = [BeatBars, BeatPareto, BeatSobol];
  const Beat = Beats[beat];
  const flash = beat > 0 && lf < 2 ? 0.08 * (1 - lf / 2) : 0;
  return (
    <AbsoluteFill style={{ background: color.bg }}>
      <Camera from={0} dur={300} zoom={0.05} drift={sq ? 6 : 12} tilt={0.2}>
        <AbsoluteFill>
          <Beat lay={lay} lf={lf} />
        </AbsoluteFill>
      </Camera>
      <AbsoluteFill style={{ background: "#ffffff", opacity: flash, pointerEvents: "none" }} />
      <Grain />
    </AbsoluteFill>
  );
};

export const Scene16x9: React.FC = () => <Scene sq={false} />;
export const Scene1x1: React.FC = () => <Scene sq />;
