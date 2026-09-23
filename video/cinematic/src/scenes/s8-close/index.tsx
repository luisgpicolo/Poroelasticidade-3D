import React from "react";
import { AbsoluteFill, Img, useCurrentFrame, interpolate } from "remotion";
import { color, font, easeInOut, easeOut } from "../../theme";
import { Camera, Grain, MeshBackdrop, Wipe } from "../../ui";
import capaES from "../../data/capa_es.png";
import capaDS from "../../data/capa_ds.png";

/**
 * S8 — Fecho (65,0–72,0 s · 210 quadros).
 *
 *   0,0–1,2 s  "Do solver ao artigo."
 *   1,2–2,8 s  miniaturas da página 1 dos dois TCCs (70 % de luminância, borda #27272a,
 *              marcas de canto) — geradas por scripts/render-covers.py com PyMuPDF
 *   2,8–7,0 s  cartela final: nome, endereço e MBA montados até 3,33 s e PARADOS
 *              3,17 s (quadros 100 → 195) antes do fade — BRIEF: parado >= 3 s
 *   6,5–7,0 s  fade para preto (500 ms)
 *
 * Revisão 22/09 (crítico): a cena passou de 5,0 s para 7,0 s (timeline.ts) para cumprir o
 * "parado >= 3 s" do BRIEF; cada bloco entra PRÉ-ACESO (a entrada começa 6 quadros antes do
 * corte), para que nenhum corte caia num quadro preto. O endereço
 * `poroelasticidade-3d.vercel.app` é a única chamada para ação e o texto com mais tempo de
 * tela: 4,2 s contra 1,2 s do título e 1,6 s das capas.
 */

const TITLE_IN = 0; // 0,00 s (pré-aceso: a entrada começa em -6)
const TITLE_OUT = 36; // 1,20 s
const COVERS_IN = 36; // 1,20 s
const COVERS_OUT = 84; // 2,80 s
const FINAL_IN = 84; // 2,80 s
const FADE_FROM = 195; // 6,50 s
const END = 210; // 7,00 s
/** Quadros de antecipação: o bloco já está ~80 % em cena no quadro do corte. */
const PRE = 6;

type Layout = {
  sq: boolean;
  pad: number;
  title: number;
  name: number;
  url: number;
  mba: number;
  coverH: number;
  gap: number;
  capLabel: number;
  foot: number;
};

const L16: Layout = {
  sq: false,
  pad: 96,
  title: 108,
  name: 76,
  url: 58,
  mba: 32,
  coverH: 620,
  gap: 80,
  capLabel: 26,
  foot: 19,
};

const L11: Layout = {
  sq: true,
  pad: 64,
  title: 76,
  name: 56,
  url: 42,
  mba: 25,
  coverH: 545,
  gap: 48,
  capLabel: 21,
  foot: 16,
};

/** Proporção real do PNG gerado por render-covers.py (A4 a 144 dpi: 1191 × 1684). */
const COVER_RATIO = 1191 / 1684;

/** Marcas de canto do enquadramento — desenham-se em L a partir de cada vértice. */
const CornerMarks: React.FC<{ w: number; h: number; t: number; len?: number }> = ({ w, h, t, len = 30 }) => {
  const k = Math.max(0, Math.min(1, t));
  if (k <= 0) return null;
  const s = len * k;
  const corners: { x: number; y: number; dx: number; dy: number }[] = [
    { x: 0, y: 0, dx: 1, dy: 1 },
    { x: w, y: 0, dx: -1, dy: 1 },
    { x: 0, y: h, dx: 1, dy: -1 },
    { x: w, y: h, dx: -1, dy: -1 },
  ];
  return (
    <svg
      width={w + 40}
      height={h + 40}
      viewBox={`-20 -20 ${w + 40} ${h + 40}`}
      style={{ position: "absolute", left: -20, top: -20, overflow: "visible" }}
    >
      {corners.map((c, i) => (
        <g key={i} stroke={color.teal} strokeWidth={2} opacity={0.85}>
          <line x1={c.x + c.dx * -8} y1={c.y + c.dy * -8} x2={c.x + c.dx * (-8 + s)} y2={c.y + c.dy * -8} />
          <line x1={c.x + c.dx * -8} y1={c.y + c.dy * -8} x2={c.x + c.dx * -8} y2={c.y + c.dy * (-8 + s)} />
        </g>
      ))}
    </svg>
  );
};

const Cover: React.FC<{ src: string; label: string; l: Layout; at: number }> = ({ src, label, l, at }) => {
  const f = useCurrentFrame();
  const t = easeOut(
    interpolate(f, [at - PRE, at + 8], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const w = Math.round(l.coverH * COVER_RATIO);
  return (
    <div style={{ opacity: t, transform: `translateY(${((1 - t) * 18).toFixed(2)}px)` }}>
      <div style={{ position: "relative", width: w, height: l.coverH }}>
        <Img
          src={src}
          style={{
            width: w,
            height: l.coverH,
            objectFit: "cover",
            objectPosition: "top",
            display: "block",
            filter: "brightness(0.7)",
            border: `1px solid ${color.border}`,
          }}
        />
        {/*
          A metade inferior da página 1 é papel em branco. Sobre o AMOLED ela viraria uma laje
          cinza; este degradê a devolve ao preto SEM tocar no terço superior (cabeçalho, título e
          autores), que continua nos 70 % de luminância pedidos.
        */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            background: `linear-gradient(180deg, transparent 0%, transparent 38%, ${color.bg}d9 100%)`,
          }}
        />
        <CornerMarks w={w} h={l.coverH} t={easeOut(interpolate(f, [at, at + 14], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }))} />
      </div>
      <div
        style={{
          marginTop: 18,
          fontFamily: font.mono,
          fontSize: l.capLabel,
          color: color.textDim,
          textAlign: "center",
          letterSpacing: 0.3,
        }}
      >
        {label}
      </div>
    </div>
  );
};

const Scene: React.FC<{ l: Layout }> = ({ l }) => {
  const f = useCurrentFrame();

  const rise = (at: number, dur = 12) =>
    easeOut(interpolate(f, [at, at + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));

  const fade = easeInOut(
    interpolate(f, [FADE_FROM, END], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );

  const showTitle = f >= TITLE_IN && f < TITLE_OUT;
  const showCovers = f >= COVERS_IN && f < COVERS_OUT;
  const showFinal = f >= FINAL_IN;

  return (
    <AbsoluteFill style={{ background: color.bg, overflow: "hidden" }}>
      {/* ---------- 0,1–1,6 s: "Do solver ao artigo." ---------- */}
      {showTitle ? (
        <Camera from={TITLE_IN} dur={TITLE_OUT - TITLE_IN} zoom={0.03} drift={-6} depth={1}>
          <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", textAlign: "center" }}>
            <div
              style={{
                fontFamily: font.sans,
                fontWeight: 700,
                fontSize: l.title,
                color: color.text,
                letterSpacing: -3,
                opacity: rise(TITLE_IN - PRE, 12),
                transform: `translateY(${((1 - rise(TITLE_IN - PRE, 12)) * 16).toFixed(2)}px)`,
                textShadow: `0 0 40px ${color.teal}22`,
              }}
            >
              Do solver ao artigo<span style={{ color: color.teal }}>.</span>
            </div>
          </AbsoluteFill>
        </Camera>
      ) : null}

      {/* ---------- 1,7–3,0 s: as capas reais dos dois TCCs ---------- */}
      {showCovers ? (
        <>
          <Camera from={COVERS_IN} dur={COVERS_OUT - COVERS_IN} zoom={0.03} drift={8} depth={1}>
            <AbsoluteFill
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: l.gap,
                paddingBottom: l.sq ? 40 : 30,
              }}
            >
              <Cover src={capaES} label="Engenharia de Software" l={l} at={COVERS_IN} />
              <Cover src={capaDS} label="Data Science" l={l} at={COVERS_IN + 4} />
            </AbsoluteFill>
          </Camera>
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: l.sq ? 34 : 42,
              textAlign: "center",
              fontFamily: font.mono,
              fontSize: l.foot,
              color: color.textDim,
              opacity: rise(COVERS_IN + 6, 10) * 0.9,
            }}
          >
            tcc/TCC_Engenharia_de_Software.pdf · tcc/TCC_Data_Science.pdf — página 1
          </div>
        </>
      ) : null}

      {/* ---------- 3,0–5,0 s: cartela final, parada até o fim ---------- */}
      {showFinal ? (
        <>
          <Camera from={FINAL_IN} dur={END - FINAL_IN} zoom={0.02} drift={4} depth={0.4}>
            <MeshBackdrop opacity={0.07} parallax={0.5} scale={l.sq ? 1.4 : 1.5} tilt={20} phase={1.9} />
          </Camera>
          <Camera from={FINAL_IN} dur={END - FINAL_IN} zoom={0.025} drift={-5} depth={1}>
            <AbsoluteFill
              style={{
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
                paddingLeft: l.pad,
                paddingRight: l.pad,
              }}
            >
              <div
                style={{
                  fontFamily: font.sans,
                  fontWeight: 600,
                  fontSize: l.name,
                  color: color.text,
                  letterSpacing: -1.5,
                  opacity: rise(FINAL_IN - PRE, 12),
                  transform: `translateY(${((1 - rise(FINAL_IN - PRE, 12)) * 14).toFixed(2)}px)`,
                }}
              >
                Luís Gustavo Picolo
              </div>

              <div
                style={{
                  marginTop: l.sq ? 26 : 34,
                  height: 1,
                  width: `${(rise(FINAL_IN - 2, 12) * (l.sq ? 300 : 440)).toFixed(1)}px`,
                  background: color.teal,
                  opacity: 0.5,
                  boxShadow: `0 0 10px ${color.teal}66`,
                }}
              />

              <div
                style={{
                  marginTop: l.sq ? 26 : 34,
                  fontFamily: font.mono,
                  fontWeight: 500,
                  fontSize: l.url,
                  color: color.teal,
                  letterSpacing: l.sq ? -0.5 : 0,
                  opacity: rise(FINAL_IN, 14),
                  transform: `scale(${(0.985 + 0.015 * rise(FINAL_IN, 14)).toFixed(4)})`,
                  textShadow: `0 0 26px ${color.teal}55, 0 0 80px ${color.teal}1a`,
                }}
              >
                poroelasticidade-3d.vercel.app
              </div>

              <div
                style={{
                  marginTop: l.sq ? 30 : 40,
                  fontFamily: font.sans,
                  fontWeight: 500,
                  fontSize: l.mba,
                  color: color.textDim,
                  letterSpacing: 0.2,
                  opacity: rise(FINAL_IN + 4, 12),
                }}
              >
                MBA USP/Esalq · 2026
              </div>
            </AbsoluteFill>
          </Camera>
          {/* a linha teal atravessa uma vez, montando a cartela */}
          <Wipe at={FINAL_IN - 3} dur={12} direction="right" thickness={1} trail={180} />
        </>
      ) : null}

      <Grain opacity={0.028} />
      {fade > 0 ? (
        <AbsoluteFill style={{ background: color.bg, opacity: fade, pointerEvents: "none" }} />
      ) : null}
    </AbsoluteFill>
  );
};

export const Scene16x9: React.FC = () => <Scene l={L16} />;
export const Scene1x1: React.FC = () => <Scene l={L11} />;
