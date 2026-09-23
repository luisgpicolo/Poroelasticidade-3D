import React from "react";
import { AbsoluteFill, useCurrentFrame, interpolate } from "remotion";
import { color, font, fmt, easeInOut, easeOut } from "../../theme";
import { Camera, Grain, SourceNote, GlowDefs, DrawPath, linScale, line } from "../../ui";
import settlement from "../../data/terzaghi_settlement.json";
import comparacao from "../../data/comparacao_modelos.json";

/**
 * S1 — Gancho (0,0–7,0 s · 210 quadros).
 *
 * Preto. A curva de consolidação de Terzaghi se desenha nos primeiros 2,5 s; `11,35 s` em
 * mono âmbar. Corte seco aos 3,0 s: `2,63 ms` teal gigante. A partir de 5,2 s o contador
 * sobe até `4 317×`, que fica PARADO de 5,9 s a 7,0 s. O rodapé declara as duas bases do MEF.
 *
 * Números (nenhum digitado à mão — todos calculados aqui a partir do JSON real):
 *   11,35 s  = baseline_fem.media_sample_wall_time_s_h5      (11,345036 s, média medida no H5)
 *    2,63 ms = modelos.gp.timing.t_per_sample_ms_mean        (2,627724 ms)
 *    4 317×  = (11,345036 s × 1000) ÷ 2,627724 ms
 * Curva: resultados/terzaghi/curves_settlement.json (s_fem × t, com a assíntota s∞).
 */

const FEM_S = comparacao.baseline_fem.media_sample_wall_time_s_h5;
const FEM_PROGRESS_S = comparacao.baseline_fem.s_por_amostra;
const GP_MS = comparacao.modelos.gp.timing.t_per_sample_ms_mean;
const SPEEDUP = (FEM_S * 1000) / GP_MS;
const SPEEDUP_PROGRESS = (FEM_PROGRESS_S * 1000) / GP_MS;

const T: number[] = settlement.t;
const S: number[] = settlement.s_fem;
const S_INF: number = settlement.s_inf;

// Marcas de tempo, em quadros (30 fps).
const DRAW_END = 75; // 2,5 s — curva completa
const CUT_B = 90; // 3,0 s — corte seco para o modelo substituto
const CUT_C = 156; // 5,2 s — entra o contador
const STOP_C = 177; // 5,9 s — contador parado no valor real
const HOLD_FROM = STOP_C; // fica parado até o fim (7,0 s)

type Layout = {
  sq: boolean;
  pad: number;
  heroA: number;
  heroB: number;
  heroC: number;
  sub: number;
  cap: number;
  plot: { x0: number; x1: number; y0: number; y1: number };
  topA: number;
};

const L16: Layout = {
  sq: false,
  pad: 96,
  heroA: 200,
  heroB: 250,
  heroC: 290,
  sub: 46,
  cap: 38,
  plot: { x0: 96, x1: 1824, y0: 540, y1: 940 },
  topA: 168,
};

const L11: Layout = {
  sq: true,
  pad: 64,
  heroA: 132,
  heroB: 165,
  heroC: 186,
  sub: 32,
  cap: 28,
  plot: { x0: 64, x1: 1016, y0: 610, y1: 930 },
  topA: 236,
};

/** Unidade colada ao número com espaço fino — o espaço inteiro do mono abre um vão de 0,6 em. */
const Unit: React.FC<{ children: React.ReactNode; k?: number }> = ({ children, k = 0.6 }) => (
  <span
    style={{
      fontSize: `${k}em`,
      marginLeft: "0.14em",
      letterSpacing: 0,
      // centra a unidade na altura de caixa alta do número, em vez de deixá-la na linha de base
      verticalAlign: `${((0.36 * (1 - k)) / k).toFixed(3)}em`,
    }}
  >
    {children}
  </span>
);

/** Escrita progressiva: o bloco é revelado da esquerda para a direita, com cursor na frente. */
const Write: React.FC<{
  at: number;
  dur: number;
  caret?: string;
  children: React.ReactNode;
}> = ({ at, dur, caret, children }) => {
  const f = useCurrentFrame();
  const p = easeOut(
    interpolate(f, [at, at + dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  if (p <= 0) return null;
  const rest = `${((1 - p) * 100).toFixed(2)}%`;
  return (
    <span style={{ position: "relative", display: "inline-block" }}>
      <span style={{ display: "inline-block", clipPath: `inset(-20% ${rest} -20% 0)` }}>{children}</span>
      {caret && p < 1 ? (
        <span
          style={{
            position: "absolute",
            top: "8%",
            bottom: "8%",
            left: `${(p * 100).toFixed(2)}%`,
            width: 3,
            background: caret,
            boxShadow: `0 0 14px ${caret}`,
          }}
        />
      ) : null}
    </span>
  );
};

/** A curva real de consolidação, desenhando-se. `zoom` reaproveita o mesmo traço ao fundo. */
const Curve: React.FC<{ l: Layout; progress: number; opacity: number; zoom?: number }> = ({
  l,
  progress,
  opacity,
  zoom = 1,
}) => {
  const { x0, x1, y0, y1 } = l.plot;
  const sMin = Math.min(...S);
  const sx = linScale(T[0], T[T.length - 1], x0, x1);
  const sy = linScale(sMin, S_INF, y0, y1); // recalque cresce para BAIXO: a curva afunda
  const d = line(T, S, sx, sy);
  const asym = sy(S_INF);
  return (
    <svg
      width="100%"
      height="100%"
      viewBox={l.sq ? "0 0 1080 1080" : "0 0 1920 1080"}
      style={{
        position: "absolute",
        inset: 0,
        opacity,
        transform: `scale(${zoom})`,
        transformOrigin: "50% 78%",
      }}
    >
      <GlowDefs id="s1glow" std={9} />
      {/* assíntota s∞ do ensaio (valor do próprio arquivo, não um enfeite) */}
      <line
        x1={x0}
        x2={x0 + (x1 - x0) * Math.min(1, progress * 1.15)}
        y1={asym}
        y2={asym}
        stroke={color.border}
        strokeWidth={2}
        strokeDasharray="10 12"
      />
      <DrawPath d={d} stroke={color.teal} progress={progress} width={5} filter="url(#s1glow)" />
      {progress > 0.995 ? (
        <text
          x={x1}
          y={asym - 16}
          fill={color.textDim}
          fontFamily={font.mono}
          fontSize={l.sq ? 20 : 24}
          textAnchor="end"
          opacity={0.9}
        >
          s∞
        </text>
      ) : null}
    </svg>
  );
};

const Scene: React.FC<{ l: Layout }> = ({ l }) => {
  const f = useCurrentFrame();

  const drawP = easeInOut(
    interpolate(f, [0, DRAW_END], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );

  // Flash de 2 quadros a 8 % de branco em cada corte de impacto.
  const flash = f === CUT_B || f === CUT_B + 1 || f === CUT_C || f === CUT_C + 1 ? 0.08 : 0;

  // Contador: sobe com easing de 5,2 s a 5,9 s e para exatamente no valor medido.
  const countT = easeOut(
    interpolate(f, [CUT_C, STOP_C], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );
  const counted = f >= HOLD_FROM ? SPEEDUP : SPEEDUP * countT;

  const beatA = f < CUT_B;
  const beatB = f >= CUT_B && f < CUT_C;
  const beatC = f >= CUT_C;

  const center: React.CSSProperties = {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
  };

  return (
    <AbsoluteFill style={{ background: color.bg, overflow: "hidden" }}>
      {/* ---------- A · 0,0–3,0 s: a curva se desenha, 11,35 s em âmbar ---------- */}
      {beatA ? (
        <>
          <Camera from={0} dur={CUT_B} zoom={0.03} drift={8} depth={0.5}>
            <Curve l={l} progress={drawP} opacity={1} />
          </Camera>
          <Camera from={0} dur={CUT_B} zoom={0.02} drift={-6} depth={1}>
            <div style={{ position: "absolute", left: l.pad, top: l.topA }}>
              <div
                style={{
                  fontFamily: font.mono,
                  fontWeight: 700,
                  fontSize: l.heroA,
                  lineHeight: 1,
                  color: color.amber,
                  letterSpacing: -4,
                  textShadow: `0 0 26px ${color.amber}44`,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <Write at={12} dur={16} caret={color.amber}>
                  {fmt.num(FEM_S, 2)}
                  <Unit>s</Unit>
                </Write>
              </div>
              <div
                style={{
                  fontFamily: font.sans,
                  fontWeight: 500,
                  fontSize: l.sub,
                  color: color.textDim,
                  marginTop: l.sq ? 20 : 28,
                  letterSpacing: -0.3,
                }}
              >
                <Write at={28} dur={14}>
                  cada simulação de elementos finitos
                </Write>
              </div>
            </div>
          </Camera>
          <SourceNote inAt={54} square={l.sq}>
            resultados/terzaghi/curves_settlement.json · recalque medido × s∞
          </SourceNote>
        </>
      ) : null}

      {/* ---------- B · 3,0–5,2 s: corte seco, 2,63 ms em teal ---------- */}
      {beatB ? (
        <>
          <Camera from={CUT_B} dur={CUT_C - CUT_B} zoom={0.05} drift={10} depth={0.4}>
            <Curve l={l} progress={1} opacity={0.15} zoom={1.55} />
          </Camera>
          <Camera from={CUT_B} dur={CUT_C - CUT_B} zoom={0.035} drift={-4} depth={1}>
            <div style={center}>
              <div
                style={{
                  fontFamily: font.mono,
                  fontWeight: 700,
                  fontSize: l.heroB,
                  lineHeight: 1,
                  color: color.teal,
                  letterSpacing: -6,
                  textShadow: `0 0 34px ${color.teal}55, 0 0 90px ${color.teal}22`,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {fmt.num(GP_MS, 2)}
                <Unit>ms</Unit>
              </div>
              <div
                style={{
                  fontFamily: font.sans,
                  fontWeight: 500,
                  fontSize: l.sub,
                  color: color.text,
                  marginTop: l.sq ? 24 : 34,
                  letterSpacing: -0.3,
                }}
              >
                <Write at={CUT_B + 3} dur={12}>
                  a mesma resposta, pelo modelo substituto
                </Write>
              </div>
            </div>
          </Camera>
          <SourceNote inAt={CUT_B + 10} square={l.sq}>
            resultados/ml/comparacao/comparacao_modelos.json · modelos.gp.timing
          </SourceNote>
        </>
      ) : null}

      {/* ---------- C · 5,2–7,0 s: contador até 4 317×, parado de 5,9 s ao fim ---------- */}
      {beatC ? (
        <>
          <Camera from={CUT_C} dur={210 - CUT_C} zoom={0.03} drift={6} depth={0.4}>
            <Curve l={l} progress={1} opacity={0.09} zoom={1.9} />
          </Camera>
          <Camera from={CUT_C} dur={210 - CUT_C} zoom={0.025} drift={-3} depth={1}>
            <div style={center}>
              <div
                style={{
                  fontFamily: font.mono,
                  fontSize: l.cap,
                  letterSpacing: 1,
                  marginBottom: l.sq ? 26 : 34,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <span style={{ color: color.amber }}>
                  {fmt.num(FEM_S, 2)}
                  <Unit k={0.78}>s</Unit>
                </span>
                <span style={{ color: color.textDim }}>{"  →  "}</span>
                <span style={{ color: color.teal }}>
                  {fmt.num(GP_MS, 2)}
                  <Unit k={0.78}>ms</Unit>
                </span>
              </div>
              <div
                style={{
                  fontFamily: font.mono,
                  fontWeight: 700,
                  fontSize: l.heroC,
                  lineHeight: 1,
                  color: color.teal,
                  letterSpacing: -6,
                  textShadow: `0 0 40px ${color.teal}66, 0 0 110px ${color.teal}22`,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {fmt.int(counted)}
                <span style={{ color: color.text, fontSize: "0.62em", marginLeft: "0.04em", verticalAlign: "0.14em" }}>×</span>
              </div>
              <div
                style={{
                  fontFamily: font.sans,
                  fontWeight: 500,
                  fontSize: l.sub,
                  color: color.textDim,
                  marginTop: l.sq ? 20 : 28,
                  letterSpacing: -0.3,
                  opacity: easeOut(
                    interpolate(f, [STOP_C, STOP_C + 8], [0, 1], {
                      extrapolateLeft: "clamp",
                      extrapolateRight: "clamp",
                    }),
                  ),
                }}
              >
                mais rápido, pela base medida
              </div>
            </div>
          </Camera>
          <SourceNote inAt={CUT_C + 6} square={l.sq} size={l.sq ? 16 : 19}>
            <div>
              {fmt.num(FEM_S, 3)} s (média medida no H5) ÷ {fmt.num(GP_MS, 4)} ms = {fmt.int(SPEEDUP)}× —
              base usada
            </div>
            <div style={{ marginTop: 4 }}>
              progress.json {fmt.num(FEM_PROGRESS_S, 2)} s → {fmt.int(SPEEDUP_PROGRESS)}× ·
              resultados/ml/comparacao/comparacao_modelos.json
            </div>
          </SourceNote>
        </>
      ) : null}

      {flash > 0 ? (
        <AbsoluteFill style={{ background: "#ffffff", opacity: flash, pointerEvents: "none" }} />
      ) : null}
      <Grain opacity={0.03} />
    </AbsoluteFill>
  );
};

export const Scene16x9: React.FC = () => <Scene l={L16} />;
export const Scene1x1: React.FC = () => <Scene l={L11} />;
