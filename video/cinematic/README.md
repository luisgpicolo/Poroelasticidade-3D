# Poro3D — vídeo cinematográfico (setembro/2026)

Peça de 72 s para o LinkedIn e para a abertura da defesa dos dois TCCs, em dois formatos.
Feita em [Remotion](https://remotion.dev) (React → MP4), com trilha sintetizada do zero e
capturas da interface local.

- **O que o filme diz e por quê** → [`BRIEF.md`](BRIEF.md) (roteiro, identidade, linguagem
  cinematográfica, regra de honestidade). É o documento que manda; este README é o manual.
- **De onde vem cada número em tela** → [`out/legenda_linkedin.md`](out/legenda_linkedin.md) §5.
- **Decisões de captura da cena S3** (por que a rota é analítica, por que o plano `b` veio
  de outra porta) → cabeçalho de [`src/scenes/s3-platform/index.tsx`](src/scenes/s3-platform/index.tsx)
  e §4 da legenda.

---

## 1. O que é cada arquivo

### Entregáveis (`out/`)

| Arquivo | O que é |
|---|---|
| `poro3d_2026_16x9.mp4` | **Master 16:9.** 1920×1080 · 30 fps · H.264 High · CRF 18 · yuv420p (bt709, faixa limitada) · AAC 192 kbps 48 kHz estéreo · 2 160 quadros · 72,000 s. Site, YouTube, abertura da apresentação. |
| `poro3d_2026_1x1.mp4` | **Master 1:1.** 1080×1080, mesmas specs. Feed do LinkedIn — o autoplay é mudo, então toda informação é visual. |
| `poro3d_2026_16x9_mudo.mp4`, `poro3d_2026_1x1_mudo.mp4` | Os mesmos filmes **sem trilha**. São a saída direta do Remotion e a entrada do mux; servem de reserva para quem quiser outra trilha. |
| `poster_16x9.png`, `poster_1x1.png` | Quadro 195 (6,50 s) — o clímax do gancho, com `4 317×` parado e as duas bases do MEF declaradas no rodapé. Capa do post. |
| `trilha_72s.wav` | Trilha sozinha: 48 kHz · 16 bits · estéreo · 3 456 000 amostras (72,000 s exatos). −16,0 LUFS integrado, pico real −2,3 dBTP. |
| `cue_sheet.md` | Todo evento da trilha (cena, sub-pulso, whoosh, tick, riser, fades) em segundos **e em quadro**, mais as camadas e a medição final. |
| `trilha_preview.mp4` | Vídeo preto 1080p com a forma de onda — só para conferir a trilha de ouvido, não é entregável. |
| `legenda_linkedin.md` | Texto do post (legenda principal, versão curta, 3 comentários fixados, hashtags), a nota de operação e a **tabela de procedência de todo número do vídeo**. |

### Fonte

| Caminho | O que é |
|---|---|
| `src/theme.ts` | **Fonte única** de cores, fontes, fps, duração total, formatação pt-BR (`fmt`) e as curvas de easing. Nenhuma cena redefine cor ou fonte. |
| `src/timeline.ts` | **Fonte única** do início e da duração de cada cena, em quadros. O Root, o gerador de áudio (que lê este arquivo) e a legenda saem daqui. |
| `src/Root.tsx` | Registra `Poro3D-16x9` e `Poro3D-1x1` (o filme inteiro) e, para depuração, uma composição por cena (`s4Physics-16x9`, `s6Models-1x1`, …). |
| `src/index.ts` | Ponto de entrada do Remotion (`registerRoot`). |
| `src/ui/` | Primitivos compartilhados: `Camera` (push-in/deriva/tilt com parallax), `LowerThird`, `Progress`, `Grain`, `SourceNote`, `MeshBackdrop`, `Wipe` e `Plot` (escalas, eixos, grade, `DrawPath`, `Reveal`, `Dot`). Primitivo novo se exporta em `src/ui/index.ts`. |
| `src/scenes/sN-*/index.tsx` | Uma pasta por cena, exportando `Scene16x9` e `Scene1x1`. S1 gancho, S2 título, S3 plataforma, S4 física, S5 dados, S6 modelos, S7 engenharia, S8 fecho. |
| `src/scenes/index.ts` | Registro das cenas; substitui por `Placeholder` qualquer cena que ainda não exporte os dois formatos (o filme nunca deixa de renderizar). |
| `src/data/` | **Gerado.** JSONs copiados de `resultados/**` e `data/**` e os PNGs da página 1 dos dois TCCs. Não editar à mão: é o que os scripts da seção 2 reescrevem. |
| `public/footage/*.mp4` | **Gerado e fora do git.** As quatro capturas de interface da cena S3, servidas ao Remotion por `staticFile()`. |

### Scripts

| Caminho | O que faz |
|---|---|
| `scripts/sync-data.mjs` | Copia para `src/data/` os JSONs de `resultados/**` e `data/**` (cópia verbatim) e converte `features.npy` e a malha de Volve. Idempotente. |
| `scripts/render-covers.py` | Renderiza a página 1 de `tcc/*.pdf` em PNG a 144 dpi (PyMuPDF) para a cena S8. Rodar sempre que os PDFs forem regerados. |
| `scripts/capture/lib.js` | Biblioteca de captura: Playwright, viewport 1920×1080 com `deviceScaleFactor: 2`, laço determinístico de screenshots (nunca `recordVideo`), PNG → MP4 com Lanczos. |
| `scripts/capture/s3{a,b,c,d}_*.js` | Um script por plano da cena S3 — herói 3D, entrar na plataforma, solver, resultados. Cada um grava um `_meta.json` com o que leu da tela. |
| `scripts/audio/generate_audio.py` | Sintetiza a trilha (numpy/scipy, semente fixa 20260922), normaliza para −16 LUFS / ≤ −1 dBTP medindo com `ffmpeg ebur128`, escreve o WAV, o cue sheet e o preview. |
| `scripts/audio/mux.sh` | Cola a trilha num MP4 mudo: vídeo **copiado** (`-c:v copy`), áudio AAC 192 kbps 48 kHz estéreo, `-shortest`, `+faststart`. |

---

## 2. Regerar tudo do zero

Do diretório `video/cinematic`. Requisitos: Node 24, Python 3.12+ com `numpy`, `scipy` e
`pymupdf`, `ffmpeg` no PATH. No Windows, aponte os temporários para o disco D
(`TEMP=D:/Temp TMP=D:/Temp`) — o Remotion escreve muito enquanto codifica.

```bash
# 0. dependências
npm install

# 1. dados: JSONs de resultados/** e data/**, e as capas dos dois TCCs
node scripts/sync-data.mjs
python scripts/render-covers.py

# 2. capturas da interface (cena S3) — só se a interface mudou; ver §3
#    exigem os servidores locais no ar e Playwright instalado
cd D:/Temp/pw && NODE_PATH=D:/Temp/pw/node_modules PLAYWRIGHT_BROWSERS_PATH=D:/Temp/pw-browsers \
  node D:/Desktop/Poro3D/video/cinematic/scripts/capture/s3a_hero.js      # e s3b, s3c, s3d

# 3. trilha (~2 min): WAV + cue sheet + preview
python scripts/audio/generate_audio.py

# 4. tipos e render (um formato de cada vez, --concurrency=4)
npx tsc --noEmit
npm run render:16x9     # -> out/poro3d_2026_16x9_mudo.mp4
npm run render:1x1      # -> out/poro3d_2026_1x1_mudo.mp4

# 5. trilha sobre o filme (vídeo copiado, nada recodificado)
bash scripts/audio/mux.sh out/poro3d_2026_16x9_mudo.mp4 out/poro3d_2026_16x9.mp4
bash scripts/audio/mux.sh out/poro3d_2026_1x1_mudo.mp4  out/poro3d_2026_1x1.mp4

# 6. capas do post (clímax do gancho, 6,50 s)
npx remotion still src/index.ts Poro3D-16x9 out/poster_16x9.png --frame=195
npx remotion still src/index.ts Poro3D-1x1  out/poster_1x1.png  --frame=195
```

Estúdio interativo (recarrega a cada edição): `npm run studio`.

### Por que `--color-space=bt709` nos scripts de render

Sem essa opção o H.264 sai marcado como `yuvj420p` / faixa **completa** (`color_range=pc`).
Quem tocar o arquivo ignorando a marcação mostra preto esmagado e teal estourado — num
filme que é AMOLED `#000000` com teal, isso aparece. Com `--color-space=bt709` a saída é
`yuv420p`, faixa limitada, bt709 nas três marcações — que é o que o ffprobe da conferência
espera e o que as plataformas assumem.

### Conferência (é o que foi rodado na entrega)

```bash
# specs dos quatro MP4 — esperado: 2160 quadros, 72,000 s, 30/1, yuv420p, AAC 48 kHz estéreo
ffprobe -v error -show_entries stream=codec_type,codec_name,width,height,r_frame_rate,\
pix_fmt,color_range,nb_frames,sample_rate,channels -show_entries format=duration \
  -of default=nw=1 out/poro3d_2026_16x9.mp4

# loudness da trilha (e do master, depois do AAC) — esperado: I = -16,0 LUFS, TP <= -1 dBTP
ffmpeg -nostats -i out/trilha_72s.wav -af ebur128=peak=true -f null -
```

Folha de contato (um quadro por segundo, tempo carimbado, grade 9×8) — o jeito rápido de
olhar o filme inteiro de uma vez. **Selecione por índice de quadro, nunca com `fps=1`**:
o filtro `fps` reamostra por timestamp e pode entregar um quadro vizinho, o que desalinha
o carimbo em relação ao conteúdo.

```bash
ffmpeg -y -i out/poro3d_2026_16x9.mp4 \
  -vf "select='not(mod(n\,30))',scale=320:180,drawtext=fontfile='C\:/Windows/Fonts/consola.ttf':\
text='%{eif\:n\:d} s':x=w-tw-8:y=h-th-8:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=6" \
  -vsync 0 -q:v 2 D:/Temp/video/frames16/f%03d.jpg
ffmpeg -y -i D:/Temp/video/frames16/f%03d.jpg \
  -filter_complex "tile=9x8:margin=6:padding=4:color=#111111" -frames:v 1 D:/Temp/video/contact_16x9.png
```

---

## 3. Coisas que mordem

- **A trilha é casada ao quadro, não ao roteiro.** Os `TICKS` de `generate_audio.py` não
  guardam os tempos do BRIEF: guardam o quadro em que a animação da cena **termina** (o
  número "repousa"). Cada entrada é um quadro LOCAL da cena somado ao início lido de
  `src/timeline.ts` (`scene_fr(...)`), e tem em comentário de onde saiu — `STOP_C` em S1,
  o `<Hero at={HERO_AT}>` de S4 (40) mais os 9 quadros da entrada, o `at + 26` das barras
  de S6. Mudar a duração de uma cena NÃO desalinha os ticks das seguintes; mudar a
  animação interna de uma cena, sim. **Se você mexer numa cena, reconfira essa lista** e
  rode `python scripts/audio/generate_audio.py --cue-only` para reescrever o cue sheet.
- **A linha do tempo não é mais a do BRIEF §Roteiro ao pé da letra.** Na revisão crítica
  de 22/09, S8 passou de 5,0 s para 7,0 s (a cartela final tem de ficar parada ≥ 3 s) e
  os 2,0 s vieram de S2 (−0,5 s), S3b (−0,5 s: os 15 quadros finais da captura, painel
  parado), S5 (−0,5 s) e S7 (−0,5 s). Início de cada cena: 0 · 7,0 · 11,5 · 33,0 · 44,0 ·
  50,5 · 60,5 · 65,0 s; total inalterado (72,000 s). A fonte única é `src/timeline.ts`.
- **Cortes secos de verdade.** Toda cartela entra "pré-acesa": título e grade começam a
  entrar 8 quadros ANTES do corte (`interpolate(lf, [-8, 4])`), logo no quadro do corte já
  estão ~80 % em cena e o sub-pulso da trilha cai sobre imagem, não sobre preto. Quem
  criar cena nova deve fazer o mesmo — a folha de contato denuncia o tile preto.
- **`src/data/` é gerado.** Qualquer correção de número se faz no `resultados/**` de
  origem e depois `node scripts/sync-data.mjs`. Editar o JSON copiado quebra a regra de
  honestidade do BRIEF sem deixar rastro.
- **Determinismo.** Nada de `Math.random()` nem `Date` nas cenas: dois renders do mesmo
  commit têm de dar o mesmo arquivo. A trilha usa semente fixa pelo mesmo motivo.
- **`public/footage/` está fora do git** (`.gitignore`) e os MP4 pesam ~4 MB. Quem clonar o
  repositório precisa **recapturar** (seção 2, passo 2) antes de renderizar, ou o Remotion
  falha ao resolver o `staticFile()`.
- **Recaptura exige os servidores locais.** `http://localhost:3000` (frontend + backend FEM
  no Docker) para os planos `a`, `c` e `d`; `http://127.0.0.1:4310` (build de produção em
  modo nuvem) para o plano `b` — em `:3000` a rota `/dashboard` quebra, pelo motivo
  explicado no cabeçalho de `src/scenes/s3-platform/index.tsx`.
- **A rota do plano do solver é analítica**, e a legenda em tela declara isso. Para voltar a
  anunciar FEniCSx basta que o worker aceite malha estrutural: então vire `ROTA_FEM` para
  `true` em `src/scenes/s3-platform/index.tsx` e recapture com `COMPUTE=auto`. Enquanto isso
  não valer, **não** use a legenda "FEniCSx no worker · Taylor-Hood P2-P1 · Euler implícito".
- **Idioma.** Os textos do vídeo são em português; a interface capturada está em inglês.
  É esperado, está no BRIEF, e não se traduz nem se esconde.
