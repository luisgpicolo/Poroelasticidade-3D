/**
 * S5 — Dados (44,0 → 50,5 s · 195 quadros).
 *
 * A nuvem do hipercubo latino se preenche até as 500 amostras (contador vivo),
 * com três projeções menores dos demais parâmetros; ao final o número-herói
 * "500 / 500 · zero falhas" aparece inteiro e repousa.
 *
 * Fonte: data/training/fem/metadata.json + features.npy (500 × 5), convertidos
 * para src/data/ por scripts/sync-data.mjs.
 */
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { color, easeInOut, easeOut, fmt, font } from "../../theme";
import { AxisX, AxisY, Camera, Grain, Grid, SourceNote, linScale, logScale, pow10, type Scale } from "../../ui";
import meta from "../../data/fem_metadata.json";
import lhs from "../../data/lhs_features.json";

/* ------------------------------------------------------------------ dados */

const N = lhs.n_samples; // 500
const COL = Object.fromEntries(lhs.param_names.map((n, i) => [n, i])) as Record<string, number>;
const K = lhs.samples.map((r) => r[COL.permeability]);
const E_GPA = lhs.samples.map((r) => r[COL.young_modulus] / 1e9);
const NU = lhs.samples.map((r) => r[COL.poisson_ratio]);
const ALPHA = lhs.samples.map((r) => r[COL.biot_coefficient]);
const PHI = lhs.samples.map((r) => r[COL.porosity]);

const B = meta.param_bounds;
const N_FALHAS = meta.failed_samples;
const WALL = meta.wall_time_mean_s;

/* ---------------------------------------------------------------- layout */

type Lay = {
  sq: boolean;
  main: { x0: number; x1: number; y0: number; y1: number };
  mini: { x: number; y: number; size: number; gap: number };
  heroX: number;
  heroY: number;
  heroSize: number;
  labelSize: number;
  legendX: number;
  legendY: number;
};

const LAY = (sq: boolean): Lay =>
  sq
    ? {
        sq,
        main: { x0: 186, x1: 1016, y0: 250, y1: 556 },
        mini: { x: 48, y: 836, size: 128, gap: 20 },
        heroX: 48,
        heroY: 602,
        heroSize: 88,
        labelSize: 21,
        legendX: 548,
        legendY: 842,
      }
    : {
        sq,
        main: { x0: 216, x1: 1096, y0: 296, y1: 876 },
        mini: { x: 1216, y: 320, size: 176, gap: 24 },
        heroX: 1216,
        heroY: 580,
        heroSize: 104,
        labelSize: 23,
        legendX: 1216,
        legendY: 840,
      };

/* ------------------------------------------------------------ mini painel */

const Mini: React.FC<{
  x: number;
  y: number;
  size: number;
  xs: number[];
  ys: number[];
  dx: [number, number];
  dy: [number, number];
  label: string;
  n: number;
  t: number;
  labelSize: number;
}> = ({ x, y, size, xs, ys, dx, dy, label, n, t, labelSize }) => {
  const sx = linScale(dx[0], dx[1], x, x + size);
  const sy = linScale(dy[0], dy[1], y + size, y);
  const shown = Math.round(n * t);
  return (
    <g opacity={t > 0 ? 1 : 0}>
      <rect x={x} y={y} width={size} height={size} fill="none" stroke={color.border} strokeWidth={1.5} />
      {[0.25, 0.5, 0.75].map((f) => (
        <g key={f}>
          <line x1={x + size * f} x2={x + size * f} y1={y} y2={y + size} stroke={color.grid} strokeWidth={1} />
          <line x1={x} x2={x + size} y1={y + size * f} y2={y + size * f} stroke={color.grid} strokeWidth={1} />
        </g>
      ))}
      {xs.slice(0, shown).map((v, i) => (
        <circle key={i} cx={sx(v)} cy={sy(ys[i])} r={2.1} fill={color.teal} opacity={0.72} />
      ))}
      <text x={x} y={y + size + labelSize + 8} fill={color.textDim} fontFamily={font.mono} fontSize={labelSize - 3}>
        {label}
      </text>
    </g>
  );
};

/* ------------------------------------------------------------------ cena */

const Scene: React.FC<{ sq: boolean }> = ({ sq }) => {
  const f = useCurrentFrame();
  const lay = LAY(sq);
  const m = lay.main;

  const sx: Scale = logScale(B.permeability[0], B.permeability[1], m.x0, m.x1);
  const sy: Scale = logScale(B.young_modulus[0] / 1e9, B.young_modulus[1] / 1e9, m.y1, m.y0);

  // Corte seco: grade e título já ~80 % em cena no quadro 0 (entradas começam em -8).
  const grid = easeOut(interpolate(f, [-8, 4], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const fill = easeInOut(
    interpolate(f, [6, 138], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const n = Math.round(N * fill);
  const heroIn = easeOut(
    interpolate(f, [142, 152], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const titleIn = easeOut(interpolate(f, [-8, 6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const legendIn = easeOut(
    interpolate(f, [120, 134], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const miniT = (i: number) =>
    easeOut(interpolate(f, [56 + i * 12, 108 + i * 12], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));

  const kTicks = [1e-15, 1e-14, 1e-13, 1e-12];
  const eTicks = [1, 5, 10, 50];

  return (
    <AbsoluteFill style={{ background: color.bg }}>
      <Camera from={0} dur={195} zoom={0.045} drift={sq ? 6 : 12} tilt={0.2}>
        <AbsoluteFill>
          {/* título */}
          <div
            style={{
              position: "absolute",
              left: sq ? 48 : 96,
              top: sq ? 52 : 48,
              opacity: titleIn,
              transform: `translateY(${(1 - titleIn) * 14}px)`,
            }}
          >
            <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.teal, letterSpacing: 2 }}>
              DADOS · DATASET DE TREINO
            </div>
            <div
              style={{
                fontFamily: font.sans,
                fontWeight: 600,
                fontSize: sq ? 44 : 50,
                color: color.text,
                letterSpacing: -0.6,
                marginTop: 8,
              }}
            >
              Hipercubo latino — 5 parâmetros
            </div>
            <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, marginTop: 8 }}>
              {`${fmt.int(N)} simulações FEniCSx · ${meta.n_timesteps} passos · ${meta.n_z} pontos na linha de sonda · seed ${meta.seed}`}
            </div>
          </div>

          <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
            <Grid sx={sx} sy={sy} xs={kTicks} ys={eTicks} opacity={grid} />
            <AxisX
              sx={sx}
              y={m.y1}
              ticks={kTicks.map((v) => ({ v, label: pow10(Math.log10(v)) }))}
              label="permeabilidade   k   (m²)"
              size={lay.labelSize}
              opacity={grid}
            />
            <AxisY
              sy={sy}
              x={m.x0}
              ticks={eTicks.map((v) => ({ v, label: fmt.int(v) }))}
              label="módulo de Young   E   (GPa)"
              size={lay.labelSize}
              opacity={grid}
            />
            {/* nuvem principal: os últimos pontos entram em âmbar e esfriam para teal */}
            {K.slice(0, n).map((k, i) => {
              const hot = i >= n - 14 && n < N;
              return (
                <circle
                  key={i}
                  cx={sx(k)}
                  cy={sy(E_GPA[i])}
                  r={hot ? 7 : 5}
                  fill={hot ? color.amber : color.teal}
                  stroke={color.bg}
                  strokeWidth={1.2}
                  opacity={hot ? 0.95 : 0.82}
                />
              );
            })}
            {/* projeções menores dos outros parâmetros */}
            <Mini
              x={lay.mini.x}
              y={lay.mini.y}
              size={lay.mini.size}
              xs={NU}
              ys={ALPHA}
              dx={[B.poisson_ratio[0], B.poisson_ratio[1]]}
              dy={[B.biot_coefficient[0], B.biot_coefficient[1]]}
              label="ν × α"
              n={n}
              t={miniT(0)}
              labelSize={lay.labelSize}
            />
            <Mini
              x={lay.mini.x + lay.mini.size + lay.mini.gap}
              y={lay.mini.y}
              size={lay.mini.size}
              xs={ALPHA}
              ys={PHI}
              dx={[B.biot_coefficient[0], B.biot_coefficient[1]]}
              dy={[B.porosity[0], B.porosity[1]]}
              label="α × φ"
              n={n}
              t={miniT(1)}
              labelSize={lay.labelSize}
            />
            <Mini
              x={lay.mini.x + 2 * (lay.mini.size + lay.mini.gap)}
              y={lay.mini.y}
              size={lay.mini.size}
              xs={PHI}
              ys={NU}
              dx={[B.porosity[0], B.porosity[1]]}
              dy={[B.poisson_ratio[0], B.poisson_ratio[1]]}
              label="φ × ν"
              n={n}
              t={miniT(2)}
              labelSize={lay.labelSize}
            />
          </svg>

          {/* contador vivo durante o preenchimento → número-herói inteiro no fim */}
          <div style={{ position: "absolute", left: lay.heroX, top: lay.heroY }}>
            <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, letterSpacing: 1 }}>
              AMOSTRAS CONCLUÍDAS
            </div>
            <div
              style={{
                fontFamily: font.mono,
                fontWeight: 700,
                fontSize: lay.heroSize,
                color: heroIn > 0 ? color.teal : color.text,
                lineHeight: 1.05,
                marginTop: 8,
                textShadow: heroIn > 0 ? `0 0 26px ${color.teal}55` : "none",
                transform: `scale(${(1 + 0.03 * Math.sin(Math.PI * heroIn)).toFixed(4)})`,
                transformOrigin: "0% 50%",
              }}
            >
              {`${fmt.int(n)} / ${fmt.int(N)}`}
            </div>
            <div style={{ width: (sq ? 380 : 440) * fill, height: 3, background: color.teal, opacity: 0.8, marginTop: 6 }} />
            <div
              style={{
                fontFamily: font.mono,
                fontSize: lay.labelSize,
                color: color.text,
                marginTop: 16,
                opacity: heroIn,
              }}
            >
              {`${N_FALHAS === 0 ? "zero falhas" : `${fmt.int(N_FALHAS)} falhas`}  ·  ${fmt.num(WALL, 3)} s por simulação`}
            </div>
            <div
              style={{
                fontFamily: font.mono,
                fontSize: lay.labelSize,
                color: color.textDim,
                marginTop: 8,
                opacity: heroIn,
              }}
            >
              tempo médio medido nas 500 amostras
            </div>
          </div>

          {/* legenda técnica do armazenamento */}
          <div
            style={{
              position: "absolute",
              left: lay.legendX,
              top: lay.legendY,
              opacity: legendIn,
              transform: `translateY(${(1 - legendIn) * 12}px)`,
            }}
          >
            <div
              style={{
                fontFamily: font.mono,
                fontSize: sq ? 22 : 26,
                color: color.teal,
                border: `2px solid ${color.border}`,
                borderRadius: 8,
                padding: sq ? "10px 14px" : "12px 18px",
                display: "inline-block",
              }}
            >
              HDF5 → Zarr · DVC + MinIO
            </div>
            {(sq
              ? [
                  "amostragem: hipercubo latino",
                  "k e E em escala log",
                  `divisão ${Math.round(meta.split_ratios.train * 100)}/${Math.round(
                    meta.split_ratios.validation * 100,
                  )}/${Math.round(meta.split_ratios.test * 100)}`,
                ]
              : [
                  "amostragem: hipercubo latino",
                  `k e E em escala log · divisão ${Math.round(meta.split_ratios.train * 100)}/${Math.round(
                    meta.split_ratios.validation * 100,
                  )}/${Math.round(meta.split_ratios.test * 100)}`,
                ]
            ).map((l, i) => (
              <div
                key={l}
                style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, marginTop: i === 0 ? 12 : 6 }}
              >
                {l}
              </div>
            ))}
          </div>

          <SourceNote square={sq}>data/training/fem/metadata.json · features.npy (LHS, seed 42)</SourceNote>
        </AbsoluteFill>
      </Camera>
      <Grain />
    </AbsoluteFill>
  );
};

export const Scene16x9: React.FC = () => <Scene sq={false} />;
export const Scene1x1: React.FC = () => <Scene sq />;
