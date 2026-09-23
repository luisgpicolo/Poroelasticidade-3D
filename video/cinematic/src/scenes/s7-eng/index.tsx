/**
 * S7 — Engenharia (60,5 → 65,0 s · 135 quadros).
 *
 * Revisão 22/09: 0,5 s cedidos a S8; o herói "313 testes" termina a entrada em 102 e
 * repousa 33 quadros (1,10 s).
 *
 * O hexágono de portas e adaptadores monta por peças: arestas, os 4 contextos
 * delimitados (ADR 001) e os adaptadores de fronteira; fecha com
 * "313 testes · CI verde · MLflow + DVC + Dagster".
 *
 * Fontes: resultados/arquitetura/cobertura-testes.txt (via scripts/sync-data.mjs)
 * e docs/architecture/adr/001-hexagonal-architecture.md.
 */
import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { color, easeInOut, easeOut, fmt, font } from "../../theme";
import { Camera, DrawPath, Grain, SourceNote } from "../../ui";
import cobertura from "../../data/cobertura_testes.json";

/* ------------------------------------------------------------------ dados */

const N_TESTES = cobertura.passed;

/** 4 contextos delimitados — ADR 001 (Hexagonal Architecture). */
const CONTEXTS = [
  { t: "Simulation", s: "solver · casos" },
  { t: "Visualization", s: "campos · perfis" },
  { t: "Analytics", s: "substitutos · UQ" },
  { t: "User Management", s: "contas · acesso" },
];

/** Adaptadores de saída/entrada citados no ADR 001. */
const ADAPTERS = [
  { t: "FastAPI", s: "REST (entrada)" },
  { t: "Celery + Redis", s: "fila de tarefas" },
  { t: "PostgreSQL", s: "repositórios" },
  { t: "MinIO", s: "objetos" },
  { t: "FEniCSx", s: "porta do solver" },
];

/* --------------------------------------------------------------- layout */

type Lay = {
  sq: boolean;
  cx: number;
  cy: number;
  r: number;
  labelSize: number;
  titleSize: number;
  pad: number;
  chip: { w: number; h: number };
  hero: { x: number; y: number; size: number };
};

const LAY = (sq: boolean): Lay =>
  sq
    ? {
        sq,
        cx: 540,
        cy: 470,
        r: 196,
        labelSize: 21,
        titleSize: 44,
        pad: 48,
        chip: { w: 222, h: 58 },
        hero: { x: 48, y: 784, size: 80 },
      }
    : {
        sq,
        cx: 742,
        cy: 596,
        r: 262,
        labelSize: 23,
        titleSize: 50,
        pad: 96,
        chip: { w: 268, h: 70 },
        hero: { x: 1264, y: 384, size: 84 },
      };

/** Vértices do hexágono (topo pontiagudo). */
const vertex = (lay: Lay, i: number) => {
  const a = ((-90 + 60 * i) * Math.PI) / 180;
  return { x: lay.cx + lay.r * Math.cos(a), y: lay.cy + lay.r * Math.sin(a) };
};

/* ------------------------------------------------------------------ cena */

const Scene: React.FC<{ sq: boolean }> = ({ sq }) => {
  const f = useCurrentFrame();
  const lay = LAY(sq);
  // Corte seco: título ~80 % em cena no quadro 0 (entrada começa em -8).
  const titleIn = easeOut(interpolate(f, [-8, 6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));

  const edges = [0, 1, 2, 3, 4, 5].map((i) => {
    const a = vertex(lay, i);
    const b = vertex(lay, (i + 1) % 6);
    const at = 4 + i * 4;
    return {
      d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      p: easeInOut(interpolate(f, [at, at + 14], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })),
    };
  });

  const ctxT = (i: number) =>
    easeOut(interpolate(f, [30 + i * 5, 44 + i * 5], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const admT = (i: number) =>
    easeOut(interpolate(f, [52 + i * 6, 68 + i * 6], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const heroT = easeOut(interpolate(f, [92, 102], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));

  // grade 2×2 dos contextos dentro do hexágono
  const bw = sq ? 158 : 200;
  const bh = sq ? 66 : 82;
  const gx = sq ? 14 : 18;
  const gy = sq ? 16 : 20;

  // posição dos chips de adaptador: para fora do ponto médio de cada aresta
  const chipPos = (i: number) => {
    const m = edges[i].mid;
    const dx = m.x - lay.cx;
    const dy = m.y - lay.cy;
    const len = Math.hypot(dx, dy);
    const out = sq ? 112 : 142;
    return { x: m.x + (dx / len) * out, y: m.y + (dy / len) * out, mx: m.x, my: m.y, ux: dx / len, uy: dy / len };
  };

  return (
    <AbsoluteFill style={{ background: color.bg }}>
      <Camera from={0} dur={135} zoom={0.045} drift={sq ? 5 : 10} tilt={0.18}>
        <AbsoluteFill>
          {/* título */}
          <div
            style={{
              position: "absolute",
              left: lay.pad,
              top: sq ? 52 : 48,
              opacity: titleIn,
              transform: `translateY(${(1 - titleIn) * 14}px)`,
            }}
          >
            <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.teal, letterSpacing: 2 }}>
              ENGENHARIA · ADR 001
            </div>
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
              Portas e adaptadores
            </div>
            {sq ? null : (
              <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, marginTop: 8 }}>
                4 contextos delimitados · o domínio não importa infraestrutura
              </div>
            )}
          </div>

          <svg style={{ position: "absolute", inset: 0 }} width="100%" height="100%">
            {/* arestas do hexágono, uma peça de cada vez (halo por traço largo:
                filtro de desfoque desaparece em caminho de largura zero) */}
            {edges.map((e, i) => (
              <React.Fragment key={i}>
                <DrawPath d={e.d} stroke={color.teal} progress={e.p} width={14} opacity={0.16} />
                <DrawPath d={e.d} stroke={color.teal} progress={e.p} width={4} />
              </React.Fragment>
            ))}
            {/* adaptadores: conector + chip */}
            {ADAPTERS.map((a, i) => {
              const t = admT(i);
              const c = chipPos(i);
              const w = lay.chip.w;
              const h = lay.chip.h;
              const x = c.x - w / 2;
              const y = c.y - h / 2;
              return (
                <g key={a.t} opacity={t}>
                  <line
                    x1={c.mx}
                    y1={c.my}
                    x2={c.mx + (c.x - c.mx) * t}
                    y2={c.my + (c.y - c.my) * t}
                    stroke={color.border}
                    strokeWidth={2}
                  />
                  <circle cx={c.mx} cy={c.my} r={6} fill={color.teal} opacity={0.9} />
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx={8}
                    fill={color.bg}
                    stroke={color.border}
                    strokeWidth={2}
                    transform={`translate(0 ${((1 - t) * 10).toFixed(1)})`}
                  />
                  <text
                    x={c.x}
                    y={y + h * 0.42}
                    fill={color.text}
                    fontFamily={font.mono}
                    fontSize={lay.labelSize}
                    textAnchor="middle"
                  >
                    {a.t}
                  </text>
                  <text
                    x={c.x}
                    y={y + h * 0.78}
                    fill={color.textDim}
                    fontFamily={font.mono}
                    fontSize={lay.labelSize - 4}
                    textAnchor="middle"
                  >
                    {a.s}
                  </text>
                </g>
              );
            })}
            {/* núcleo: 4 contextos delimitados */}
            {CONTEXTS.map((c, i) => {
              const t = ctxT(i);
              const col = i % 2;
              const row = Math.floor(i / 2);
              const x = lay.cx - bw - gx / 2 + col * (bw + gx);
              const y = lay.cy - bh - gy / 2 + row * (bh + gy);
              return (
                <g key={c.t} opacity={t}>
                  <rect
                    x={x}
                    y={y + (1 - t) * 8}
                    width={bw}
                    height={bh}
                    rx={7}
                    fill="#0a0a0a"
                    stroke={color.teal}
                    strokeWidth={1.6}
                    opacity={0.9}
                  />
                  <text
                    x={x + bw / 2}
                    y={y + bh * 0.44 + (1 - t) * 8}
                    fill={color.text}
                    fontFamily={font.mono}
                    fontSize={lay.labelSize - (sq ? 6 : 3)}
                    textAnchor="middle"
                  >
                    {c.t}
                  </text>
                  <text
                    x={x + bw / 2}
                    y={y + bh * 0.78 + (1 - t) * 8}
                    fill={color.textDim}
                    fontFamily={font.mono}
                    fontSize={lay.labelSize - (sq ? 7 : 6)}
                    textAnchor="middle"
                  >
                    {c.s}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* fecho: testes, CI e MLOps */}
          <div style={{ position: "absolute", left: lay.hero.x, top: lay.hero.y, opacity: heroT }}>
            <div style={{ fontFamily: font.mono, fontSize: lay.labelSize, color: color.textDim, letterSpacing: 1 }}>
              SUÍTE DO BACKEND · SEM FENICSX
            </div>
            <div
              style={{
                fontFamily: font.mono,
                fontWeight: 700,
                fontSize: lay.hero.size,
                color: color.teal,
                lineHeight: 1.1,
                marginTop: 8,
                transform: `scale(${(0.95 + 0.05 * heroT + 0.02 * Math.sin(Math.PI * heroT)).toFixed(4)})`,
                transformOrigin: "0% 50%",
                textShadow: `0 0 26px ${color.teal}55`,
              }}
            >
              {`${fmt.int(N_TESTES)} testes`}
            </div>
            <div
              style={{
                fontFamily: font.mono,
                fontSize: lay.labelSize,
                color: color.text,
                marginTop: 14,
                lineHeight: 1.7,
              }}
            >
              {`CI verde  ·  ${fmt.int(cobertura.skipped)} pulados sem infraestrutura`}
              <br />
              MLflow + DVC + Dagster
            </div>
          </div>

          <SourceNote square={sq}>
            {sq
              ? "resultados/arquitetura/cobertura-testes.txt · ADR 001"
              : "resultados/arquitetura/cobertura-testes.txt · docs/architecture/adr/001-hexagonal-architecture.md"}
          </SourceNote>
        </AbsoluteFill>
      </Camera>
      <Grain />
    </AbsoluteFill>
  );
};

export const Scene16x9: React.FC = () => <Scene sq={false} />;
export const Scene1x1: React.FC = () => <Scene sq />;
