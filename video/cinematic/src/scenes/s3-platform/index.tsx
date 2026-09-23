import React from "react";
import { AbsoluteFill, OffthreadVideo, Sequence, staticFile, useCurrentFrame, interpolate } from "remotion";
import { color, font, easeInOut, easeOut, fmt } from "../../theme";
import { Camera, Grain, LowerThird, SourceNote } from "../../ui";

/**
 * S3 — Plataforma (11,5–33,0 s · 645 quadros).
 *
 * Quatro capturas reais da interface corrigida de 22/09/2026, em cortes secos
 * com flash de 2 quadros a 8 % de branco (BRIEF §4):
 *
 *   a  0–149    herói: malha real do reservatório girando + troca de campo pela seta
 *   b  150–224  "Enter the platform" → painel (transição real do Next.js; os 15
 *               quadros finais da captura, painel parado, foram cedidos a S8)
 *   c  225–404  /solver: preset Volve, rolagem pelas propriedades, Run e execução
 *   d  405–644  resultado DESTA execução: pressão em Turbo, órbita, linha do
 *               tempo, troca de campo, perfis
 *
 * Os MP4 vêm de `scripts/capture/*.js` (Playwright determinístico, 30 fps,
 * viewport 1920×1080 a deviceScaleFactor 2) e vivem em `public/footage/`.
 *
 * PROCEDÊNCIA DAS CAPTURAS (22/09/2026, servidores reconstruídos do HEAD):
 * `a`, `c` e `d` saíram de http://localhost:3000 (frontend + serviço FEM real
 * no Docker). `b` saiu do build de produção em http://127.0.0.1:4310 porque o
 * painel quebra em :3000: `RecentSimulations` chama `capitalize(sim.geometry_type)`
 * e as execuções que vêm do backend FEM não trazem `geometry_type`, então a
 * rota /dashboard cai em "Page Content crashed". É a mesma build; muda só a
 * lista de simulações que a página recebe.
 *
 * ROTA DE CÁLCULO — honestidade (BRIEF). Desta vez o serviço FEM externo
 * ESTAVA no ar (`/api/v1/health` respondendo; um `POST /api/v1/solver/run` com
 * geometria de bloco rodou de verdade no worker FEniCSx). Mesmo assim a
 * execução do plano `c` é a rota analítica, e por um motivo que está no código
 * do backend: `validate_fem_payload` (backend/solver/consolidation.py) devolve
 * HTTP 422 "Structural reservoir FEM meshing is not implemented" para qualquer
 * requisição com `structure` — e todo preset de reservatório real carrega
 * `structure`. Preset real e rota FEM são, hoje, mutuamente exclusivos. O
 * plano escolhe o PRESET REAL (Volve), logo a rota é a analítica: a legenda
 * declara isso e NÃO menciona FEniCSx. `ROTA_FEM` é o único lugar a mudar
 * quando o worker aceitar malha estrutural.
 */

const ROTA_FEM = false;

const W = 1920;
const H = 1080;

/** 1:1 — faixa de título em cima, faixa de legenda embaixo, janela 1080×872. */
const SQ_TOP = 96;
const SQ_BOTTOM = 112;
const SQ_WIN_W = 1080;
const SQ_WIN_H = 1080 - SQ_TOP - SQ_BOTTOM;

type Shot = {
  key: string;
  file: string;
  from: number;
  dur: number;
  title: string;
  caption: string;
  /** Câmera do 16:9: push-in (<= 6 %), deriva lateral e tilt sutil. */
  cam: { zoom: number; drift: number; tilt: number };
  /**
   * 1:1 — trajetória da origem do recorte (px da captura), em quadros-chave
   * `[t normalizado, x, y]`. Entre chaves o movimento usa easing cúbico; com
   * chaves repetidas o recorte fica parado (é o que segura o enquadramento
   * enquanto a ação acontece num canto só).
   */
  crop: [number, number, number][];
  /** 1:1 — push-in do recorte; começa sempre em 1,000 (escala 1:1 de pixel). */
  sqZoom: number;
};

/**
 * A geometria do título de `c` é a que aparece NA TELA nesse plano: /solver com
 * o preset "Volve (real geometry)" preenche Length 5,400 m, Width 5,000 m e
 * Height 108 m, e o painel de pré-visualização repete "Footprint envelope
 * 5,400 × 5,000 m · Top relief 631.6 m · Active map cells 931 / 2,300".
 * Nenhum número aqui é nosso: todos são lidos do readout do preset.
 */
const VOLVE = { lengthKm: 5.4, widthKm: 5.0, heightM: 108 };
const GEOMETRIA = `Volve · ${fmt.num(VOLVE.lengthKm, 1)} km × ${fmt.num(
  VOLVE.widthKm,
  1,
)} km × ${fmt.int(VOLVE.heightM)} m`;

const SHOTS: Shot[] = [
  {
    key: "a",
    file: "footage/s3a_hero.mp4",
    from: 0,
    dur: 150,
    title: "Malha real no navegador",
    caption: "Next.js 15 · React 19 · Three.js",
    cam: { zoom: 0.05, drift: -14, tilt: 0.2 },
    // a malha ocupa x 950–1640, y 244–550 e a seta fica em x 1874: a janela
    // x 840–1920, y 0–872 deixa a malha girando perto do centro do quadrado e
    // mantém a seta dentro dele, com deriva lenta à esquerda
    crop: [
      [0, 840, 0],
      [1, 796, 0],
    ],
    sqZoom: 0.03,
  },
  {
    key: "b",
    file: "footage/s3b_enter.mp4",
    from: 150,
    dur: 75,
    title: "Entrar na plataforma",
    caption: "painel · histórico de execuções · estado do serviço",
    cam: { zoom: 0.04, drift: 10, tilt: -0.15 },
    // começa na chamada "Enter the platform" (título e botão em x 72–252,
    // y 400–710) e, depois do clique no quadro 12, acompanha o painel que a
    // transição abre (x 474–1494, y 436–1036 na captura)
    crop: [
      [0, 0, 200],
      [0.15, 0, 200],
      [0.75, 470, 200],
      [1, 470, 200],
    ],
    sqZoom: 0.025,
  },
  {
    key: "c",
    file: "footage/s3c_solver.mp4",
    from: 225,
    dur: 180,
    title: GEOMETRIA,
    caption: ROTA_FEM
      ? "FEniCSx no worker · Taylor-Hood P2-P1 · Euler implícito"
      : "rota analítica · Terzaghi 1D no servidor da aplicação",
    cam: { zoom: 0.05, drift: 12, tilt: 0.15 },
    // fica na coluna de configuração (x 106–960) durante toda a rolagem pelas
    // propriedades e atravessa para o painel "Simulation Status" (x 1000–1880)
    // no mesmo instante em que a captura sobe para ele: quadros 134–151 de 180,
    // isto é t = 0,74 a 0,84. A janela x 950–1920 emoldura o painel de status
    // (x 1000–1880) sem deixar entrar a sobra da coluna de configuração
    crop: [
      [0, 60, 100],
      [0.7, 60, 100],
      [0.86, 950, 100],
      [1, 950, 100],
    ],
    sqZoom: 0.03,
  },
  {
    key: "d",
    file: "footage/s3d_results.mp4",
    from: 405,
    dur: 240,
    title: "A resposta acoplada",
    caption: "campo de pressão · linha do tempo · perfis",
    cam: { zoom: 0.06, drift: -16, tilt: -0.2 },
    // segura o visualizador 3D (canvas medido em x 415–1532, y 125–1005) com a
    // trilha da linha do tempo (y 1024–1060) dentro do quadro — é ela que dá a
    // leitura da varredura — e, no quadro 198 de 240 (t = 0,825), atravessa
    // para o painel de perfis (x 1540–1900)
    crop: [
      [0, 420, 190],
      [0.8, 420, 190],
      [1, 860, 190],
    ],
    sqZoom: 0.035,
  },
];

/** Posição do recorte 1:1 no quadro `f`, interpolando os quadros-chave. */
const cropAt = (shot: Shot, f: number): [number, number] => {
  const t = Math.max(0, Math.min(1, shot.dur === 0 ? 0 : f / shot.dur));
  const keys = shot.crop;
  for (let i = 1; i < keys.length; i += 1) {
    if (t <= keys[i][0] || i === keys.length - 1) {
      const [t0, x0, y0] = keys[i - 1];
      const [t1, x1, y1] = keys[i];
      const k = t1 === t0 ? 1 : easeInOut(Math.max(0, Math.min(1, (t - t0) / (t1 - t0))));
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
    }
  }
  return [keys[0][1], keys[0][2]];
};

/** Flash de 2 quadros a 8 % de branco no ponto de corte (BRIEF §4). */
const Flash: React.FC<{ at: number }> = ({ at }) => {
  const f = useCurrentFrame();
  const on = f >= at && f < at + 2;
  if (!on) return null;
  return <AbsoluteFill style={{ background: "#ffffff", opacity: 0.08, pointerEvents: "none" }} />;
};

/* ── 16:9 ─────────────────────────────────────────────────────────────── */

const Shot16: React.FC<{ shot: Shot }> = ({ shot }) => (
  <AbsoluteFill style={{ background: color.bg, overflow: "hidden" }}>
    <Camera from={0} dur={shot.dur} zoom={shot.cam.zoom} drift={shot.cam.drift} tilt={shot.cam.tilt}>
      <OffthreadVideo
        src={staticFile(shot.file)}
        muted
        style={{ width: W, height: H, objectFit: "cover" }}
      />
    </Camera>
    {/* Véu inferior ESQUERDO: sem ele o lower third cai sobre o rodapé de
        licença da própria interface e nenhum dos dois se lê. A máscara
        horizontal mantém limpo o canto direito, onde ficam os readouts da
        interface (footprint, relevo, espessura, células ativas). */}
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 320,
        pointerEvents: "none",
        background: "linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.78) 46%, rgba(0,0,0,0) 100%)",
        maskImage: "linear-gradient(to right, #000 0%, #000 52%, transparent 74%)",
        WebkitMaskImage: "linear-gradient(to right, #000 0%, #000 52%, transparent 74%)",
      }}
    />
    <LowerThird title={shot.title} caption={shot.caption} inAt={10} outAt={shot.dur - 8} />
  </AbsoluteFill>
);

export const Scene16x9: React.FC = () => (
  <AbsoluteFill style={{ background: color.bg, overflow: "hidden" }}>
    {SHOTS.map((shot) => (
      <Sequence key={shot.key} from={shot.from} durationInFrames={shot.dur} name={`S3${shot.key}`}>
        <Shot16 shot={shot} />
      </Sequence>
    ))}
    <SourceNote inAt={12}>captura da interface local · 22/09/2026</SourceNote>
    {SHOTS.slice(1).map((shot) => (
      <Flash key={shot.key} at={shot.from} />
    ))}
    <Grain opacity={0.03} />
  </AbsoluteFill>
);

/* ── 1:1 ──────────────────────────────────────────────────────────────── */

const Shot11: React.FC<{ shot: Shot }> = ({ shot }) => {
  const f = useCurrentFrame();
  const [cx, cy] = cropAt(shot, f);
  const rise = easeOut(
    interpolate(f, [6, 20], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
  );

  return (
    <AbsoluteFill style={{ background: color.bg, overflow: "hidden" }}>
      {/* janela de recorte: a captura entra em escala 1:1 de pixel */}
      <div
        style={{
          position: "absolute",
          top: SQ_TOP,
          left: 0,
          width: SQ_WIN_W,
          height: SQ_WIN_H,
          overflow: "hidden",
        }}
      >
        <Camera from={0} dur={shot.dur} zoom={shot.sqZoom} drift={0} tilt={0}>
          <div style={{ position: "absolute", left: -cx, top: -cy, width: W, height: H }}>
            <OffthreadVideo src={staticFile(shot.file)} muted style={{ width: W, height: H }} />
          </div>
        </Camera>
      </div>

      {/* faixa superior: título da cena */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: SQ_TOP,
          background: color.bg,
          borderBottom: `1px solid ${color.border}`,
          display: "flex",
          alignItems: "center",
          paddingLeft: 40,
          paddingRight: 40,
        }}
      >
        <div
          style={{
            fontFamily: font.sans,
            fontWeight: 600,
            fontSize: 44,
            lineHeight: 1.05,
            color: color.text,
            letterSpacing: -0.8,
            opacity: rise,
            transform: `translateY(${((1 - rise) * 10).toFixed(2)}px)`,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "clip",
          }}
        >
          {shot.title}
        </div>
      </div>

      {/* faixa inferior: legenda técnica em mono */}
      <div
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: SQ_BOTTOM,
          background: color.bg,
          borderTop: `1px solid ${color.border}`,
          display: "flex",
          alignItems: "center",
          paddingLeft: 40,
          paddingRight: 40,
        }}
      >
        <div
          style={{
            fontFamily: font.mono,
            fontSize: 26,
            lineHeight: 1.25,
            color: color.teal,
            letterSpacing: 0.2,
            opacity: rise,
            transform: `translateY(${((1 - rise) * 8).toFixed(2)}px)`,
          }}
        >
          {shot.caption}
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const Scene1x1: React.FC = () => (
  <AbsoluteFill style={{ background: color.bg, overflow: "hidden" }}>
    {SHOTS.map((shot) => (
      <Sequence key={shot.key} from={shot.from} durationInFrames={shot.dur} name={`S3${shot.key}`}>
        <Shot11 shot={shot} />
      </Sequence>
    ))}
    {SHOTS.slice(1).map((shot) => (
      <Flash key={shot.key} at={shot.from} />
    ))}
    <Grain opacity={0.03} />
  </AbsoluteFill>
);
