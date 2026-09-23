import React from "react";
import { AbsoluteFill, useCurrentFrame, interpolate } from "remotion";
import { color, font, easeOut } from "../../theme";
import { Camera, Grain, MeshBackdrop, Wipe } from "../../ui";

/**
 * S2 — Título (7,0–11,5 s · 135 quadros).
 *
 * Entrada por wipe teal de 1 px atravessando o quadro (12 quadros = 400 ms), que revela
 * a cartela. "Poro3D" em Space Grotesk 700 com push-in de 4 % e bloom teal discreto;
 * ao fundo, a malha real do topo do campo de Volve girando devagar (8 % de opacidade).
 *
 * Cena sem número em tela — nada a declarar em rodapé de procedência além da própria malha,
 * cuja origem fica registrada em src/data/reservoir_mesh.json (_fonte) e na linha de crédito.
 */

const WIPE_DUR = 12; // 400 ms
// A linha já está visível no primeiro quadro da cena (corte seco em vez de 2 quadros pretos).
const WIPE_AT = -3;
const DUR = 135;

type Layout = {
  sq: boolean;
  pad: number;
  title: number;
  sub: number;
  foot: number;
  meshScale: number;
};

const L16: Layout = { sq: false, pad: 96, title: 264, sub: 42, foot: 24, meshScale: 1.55 };
const L11: Layout = { sq: true, pad: 64, title: 208, sub: 32, foot: 19, meshScale: 1.5 };

const Scene: React.FC<{ l: Layout }> = ({ l }) => {
  const f = useCurrentFrame();

  const rise = (at: number, dur = 12) =>
    easeOut(interpolate(f, [at, at + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));

  const tTitle = rise(WIPE_DUR - 2, 16);
  const tSub = rise(26, 14);
  const tFoot = rise(38, 14);

  // Bloom teal do título: acende junto com a entrada e se assenta num brilho discreto.
  const bloom = 0.22 + 0.16 * easeOut(interpolate(f, [8, 44], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));

  return (
    <AbsoluteFill style={{ background: color.bg, overflow: "hidden" }}>
      <Wipe at={WIPE_AT} dur={WIPE_DUR} direction="right" thickness={1}>
        <AbsoluteFill>
          {/* fundo: a malha do reservatório, com parallax próprio (camada de trás) */}
          <Camera from={0} dur={DUR} zoom={0.02} drift={6} depth={0.45}>
            <MeshBackdrop opacity={0.085} parallax={1} scale={l.meshScale} tilt={22} phase={0.55} />
          </Camera>

          {/* frente: título, subtítulo e crédito — push-in de 4 % */}
          <Camera from={0} dur={DUR} zoom={0.04} drift={-8} tilt={0.25} depth={1}>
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
                  fontWeight: 700,
                  fontSize: l.title,
                  lineHeight: 1,
                  color: color.text,
                  letterSpacing: l.sq ? -8 : -10,
                  opacity: tTitle,
                  transform: `translateY(${((1 - tTitle) * 18).toFixed(2)}px)`,
                  textShadow: `0 0 34px ${color.teal}${Math.round(bloom * 255)
                    .toString(16)
                    .padStart(2, "0")}, 0 0 110px ${color.teal}1f`,
                }}
              >
                Poro3D
              </div>

              <div
                style={{
                  marginTop: l.sq ? 26 : 34,
                  fontFamily: font.sans,
                  fontWeight: 500,
                  fontSize: l.sub,
                  color: color.textDim,
                  letterSpacing: -0.3,
                  opacity: tSub,
                  transform: `translateY(${((1 - tSub) * 14).toFixed(2)}px)`,
                  maxWidth: l.sq ? 900 : 1400,
                }}
              >
                {/* no 1:1 a linha inteira quase encosta nas margens: quebra em duas */}
                Simulador web de poroelasticidade 3D
                {l.sq ? <br /> : <span style={{ color: color.teal }}> · </span>}
                equações de Biot
              </div>

              {/* régua teal de 1 px: o mesmo traço do wipe, agora em repouso */}
              <div
                style={{
                  marginTop: l.sq ? 30 : 38,
                  height: 1,
                  width: `${(tFoot * (l.sq ? 360 : 520)).toFixed(1)}px`,
                  background: color.teal,
                  opacity: 0.55,
                  boxShadow: `0 0 10px ${color.teal}66`,
                }}
              />
            </AbsoluteFill>
          </Camera>

          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: l.sq ? 56 : 68,
              textAlign: "center",
              fontFamily: font.mono,
              fontSize: l.foot,
              color: color.textDim,
              letterSpacing: 0.4,
              opacity: tFoot * 0.95,
              transform: `translateY(${((1 - tFoot) * 10).toFixed(2)}px)`,
            }}
          >
            2 TCCs · MBA USP/Esalq · Engenharia de Software + Data Science
          </div>
        </AbsoluteFill>
      </Wipe>
      <Grain opacity={0.03} />
    </AbsoluteFill>
  );
};

export const Scene16x9: React.FC = () => <Scene l={L16} />;
export const Scene1x1: React.FC = () => <Scene l={L11} />;
