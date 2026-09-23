import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { color } from "../theme";
import mesh from "../data/reservoir_mesh.json";

/**
 * Fundo das cartelas: a malha real do topo do campo de Volve (pontos + arestas),
 * girando devagar em torno do eixo vertical, com tilt e perspectiva feitos em JS puro
 * (sem three.js). Opacidade de 6-10 % — a marca é o dado, não um logotipo.
 *
 * Dado: src/data/reservoir_mesh.json, derivado de
 * frontend/src/lib/reservoir-grids/volve.json por scripts/sync-data.mjs
 * (subamostrado 2x, restrito às células ativas: 275 nós, 465 arestas).
 *
 * Determinístico: tudo depende só do quadro. Sem Math.random, sem Date.
 */

const PTS: number[][] = mesh.points;
const EDGES: number[][] = mesh.edges;

/** Distância da câmera e distância focal — perspectiva suave, sem deformar as bordas. */
const CAM_DIST = 3.05;
const FOCAL = 2.6;

export type MeshBackdropProps = {
  /** Opacidade do conjunto (o BRIEF pede 0,06–0,10). */
  opacity?: number;
  /** Deriva de parallax: 0 = malha ancorada, 1 = deriva completa (~26 px). */
  parallax?: number;
  /** Rotação em torno do eixo vertical, em radianos por quadro. */
  speed?: number;
  /** Ângulo inicial da rotação, em radianos. */
  phase?: number;
  /** Inclinação da câmera, em graus (positivo = olhando de cima). */
  tilt?: number;
  /** Tamanho: fração da menor dimensão do quadro. */
  scale?: number;
  /** Deslocamento do centro, em fração da menor dimensão. */
  offsetX?: number;
  offsetY?: number;
  /** Desenha os nós além das arestas. */
  dots?: boolean;
  /** Esmaece a malha nas bordas do quadro. */
  fade?: boolean;
};

export const MeshBackdrop: React.FC<MeshBackdropProps> = ({
  opacity = 0.08,
  parallax = 0,
  speed = 0.0042,
  phase = 0.62,
  tilt = 24,
  scale = 1.45,
  offsetX = 0,
  offsetY = 0,
  dots = true,
  fade = true,
}) => {
  const f = useCurrentFrame();
  const { width, height } = useVideoConfig();

  const short = Math.min(width, height);
  const S = scale * short;
  const a = phase + f * speed;
  const t = (tilt * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const ct = Math.cos(t);
  const st = Math.sin(t);

  // Parallax determinístico: duas senóides lentas de períodos primos entre si.
  const px = parallax * 26 * Math.cos(f * 0.0121);
  const py = parallax * 14 * Math.sin(f * 0.0089);

  const cx = width / 2 + offsetX * short + px;
  const cy = height / 2 + offsetY * short + py;

  // Projeção: rotação em torno do eixo vertical → tilt → perspectiva.
  const proj: { x: number; y: number; z: number }[] = new Array(PTS.length);
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 0; i < PTS.length; i++) {
    const p = PTS[i];
    const X = p[0];
    const Y = p[2]; // relevo do topo é o eixo vertical da cena
    const Z = p[1];
    const X1 = X * ca + Z * sa;
    const Z1 = Z * ca - X * sa;
    const Y2 = Y * ct - Z1 * st;
    const Z2 = Y * st + Z1 * ct;
    const k = FOCAL / (CAM_DIST + Z2);
    proj[i] = { x: cx + X1 * k * S, y: cy - Y2 * k * S, z: Z2 };
    if (Z2 < zMin) zMin = Z2;
    if (Z2 > zMax) zMax = Z2;
  }

  const span = zMax - zMin || 1;
  /** Mais perto da câmera = mais claro. Profundidade lida como profundidade. */
  const near = (z: number) => 0.45 + 0.55 * (1 - (z - zMin) / span);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        opacity,
        pointerEvents: "none",
        ...(fade
          ? {
              maskImage: "radial-gradient(ellipse 62% 62% at 50% 50%, #000 42%, transparent 100%)",
              WebkitMaskImage: "radial-gradient(ellipse 62% 62% at 50% 50%, #000 42%, transparent 100%)",
            }
          : null),
      }}
    >
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <g>
          {EDGES.map((e, i) => {
            const A = proj[e[0]];
            const B = proj[e[1]];
            const o = near((A.z + B.z) / 2);
            return (
              <line
                key={`e${i}`}
                x1={A.x.toFixed(1)}
                y1={A.y.toFixed(1)}
                x2={B.x.toFixed(1)}
                y2={B.y.toFixed(1)}
                stroke={color.teal}
                strokeWidth={1.6}
                opacity={o.toFixed(3)}
              />
            );
          })}
        </g>
        {dots ? (
          <g>
            {proj.map((p, i) => {
              const o = near(p.z);
              return (
                <circle
                  key={`n${i}`}
                  cx={p.x.toFixed(1)}
                  cy={p.y.toFixed(1)}
                  r={(1.6 + 1.5 * o).toFixed(2)}
                  fill={color.teal}
                  opacity={(o * 0.9).toFixed(3)}
                />
              );
            })}
          </g>
        ) : null}
      </svg>
    </div>
  );
};
