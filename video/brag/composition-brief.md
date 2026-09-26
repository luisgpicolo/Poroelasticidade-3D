# Hyperframes Composition Brief: Poro3D

## Objective
Create a short launch-style brag video for Poro3D announcing the result of the two MBA
USP/Esalq TCCs that came out of the same system.

## Output
- Composition source: `composition/src/index.html` (one source, two formats)
- Generated projects: `composition/square/` (1080×1080, principal) and
  `composition/landscape/` (1920×1080), built by `composition/build.mjs`
- Rendered video: `brag.mp4` (square) and `brag-landscape.mp4`
- Duration: 23,6 s (30 fps)

## Source Material
- Project root: `D:\Desktop\Poro3D` (HEAD `dc8fcbc`)
- Primary files read: `frontend/DESIGN.md` §2-§5, `frontend/src/app/page.tsx`,
  `frontend/src/app/solver/*`, `video/cinematic/BRIEF.md`,
  `video/cinematic/out/legenda_linkedin.md` (procedência), `resultados/**`, `data/training/fem/metadata.json`
- Product name: Poro3D
- Strongest claim: GP substituto 2,63 ms vs MEF 11,35 s → 4 317× mais rápido, R² = 0,99999
- Key UI to show (real captures, not recreations): landing hero (Volve → Norne), `/solver`
  (Volve card, Run Simulation, "Simulation running…"), result viewer (pressure, 101/101 frames)
- Copy that must appear verbatim: `4 317×`, `11,35 s`, `2,63 ms`, `R² = 0,99999`,
  `0,48 %`, `0,39 %`, `0,98 %`, `3 de 3 abaixo de 2 %`, `rota analítica · Terzaghi 1D`,
  `Luís Gustavo Picolo`, `poroelasticidade-3d.vercel.app`, `MBA USP/Esalq · 2026`

## Creative Direction
- Tone preset: cinematic (gancho) + polished (ritmo)
- Creative direction: "sala de controle científica — trailer contido"
- Interpretation: escala de trailer só no gancho; depois uma ideia por cena, holds longos,
  transições ≤ 0,4 s (wipe teal de 1 px, corte seco), câmera viva (push-in ≤ 6 %)
- Angle / hook / outro: ver `brag-plan.md`
- Avoid: linguagem genérica de SaaS, filler abstrato, redesign da UI, rainbow/jet,
  índigo/violeta, gradiente linear de tela cheia (banding), fade-in-up genérico em tudo

## Visual Identity
- Background `#000000`; text `#f4f4f5`; muted `#a1a1aa`; grid `#18181b`; border `#27272a`
- Accent teal `#2dd4bf`; warm amber `#fbbf24`
- Display: Space Grotesk (local woff2 from the frontend build); data: JetBrains Mono (local woff2)
- References: the real reservoir grid (Turbo), pressure field in the viewer, mono readouts

## Storyboard
Contract: `brag-plan.md`.
1. Gancho: a corrida — 4,2 s — 11,35 s vs 2,63 ms → 4 317×, R² = 0,99999
2. Revelação — 3,0 s — Poro3D + hero real Volve → Norne (sem cursor)
3. Fluxo — 3,0 s — card Volve, Run Simulation (clique em 8,74 s)
4. Resultado — 4,4 s — 101 quadros de pressão, rota declarada
5. Prova — 4,2 s — Terzaghi/Mandel/Cryer vs 2 %, selo 3/3, 500 · 5 · 313
6. Fecho — 4,8 s — dois TCCs (página 1), nome, URL, MBA USP/Esalq · 2026

## Audio
- Audio role: cinematic support contido
- Audio arc: intro baixa → impacto no 4 317× → a faixa sobe no clique de Run → sino no selo → fade-out
- Music: `assets/music/happy-beats-business-moves-vol-12-by-ende-dot-app.mp3` (CC BY 4.0, Sascha Ende / ende.app)
- Music treatment: fade-in 0–0,6 s, cama ~0,30, fade-out 22,0–23,6 s (volume lane)
- Music cue guidance: bundled preset `assets/music/cues/…vol-12….music-cues.json`; strong cues 8,74 s e 17,47 s; grade 14,73/15,29/15,84; 20,19 s
- Audio-reactive treatment: subtle — RMS/graves (`composition/data/audio-data.json`, extraído com
  `hyperframes-creative/scripts/extract-audio-data.py`) modulam a malha de pontos do Volve e o glow teal
- Audio-coupled moments: 4 317× (impacto + sino baixo), cliques (card Volve, Run), entrada do visualizador (impacto suave), selo 3/3 (sino), lockup (sino baixo)
- SFX selection guidance: `D:\Temp\brag-skill\assets\sfx\sfx-analysis.md` — só arquivos low/medium HF risk
- Exact SFX choice: decidido na composição após a animação existir
- Audio files: copiados em `composition/assets/`

## Hyperframes Instructions
Skills lidas (repo heygen-com/hyperframes, `skills/`, commit 8798e40): hyperframes-core,
-animation, -creative, -keyframes, -cli. Gate único antes do render: `npx hyperframes check`.
