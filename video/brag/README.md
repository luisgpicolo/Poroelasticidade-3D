# LinkedIn results film (/brag)

A 23.6 s film announcing the results of the two MBA theses, made with the
[/brag](https://github.com/latent-spaces/brag) skill (full workflow) and
[Hyperframes](https://hyperframes.heygen.com/) 0.8.78.

- `brag.mp4`: square 1080×1080, the main LinkedIn feed version. `brag-landscape.mp4`: 1920×1080.
  The MP4 files are not in git, so rebuild them with the steps below.
- `brag.jpg` / `brag-landscape.jpg`: posters, also baked in as frame 0.
- `share-copy.txt`: the post caption plus music and data credits.
- `brag-plan.md`: storyboard, audio direction and a source for every number shown on screen.
- `composition/src/index.html`: the single source for both formats. `composition/build.mjs`
  generates `composition/square/` and `composition/landscape/` from it.

## Rebuilding

Run from `video/brag/`, with Node 24, ffmpeg 8 and Python with PyMuPDF on PATH. Keep temporary
files on D: (see `D:\Temp\brag\env.sh`, which sets the Hyperframes browser, caches and TEMP).

```bash
source /d/Temp/brag/env.sh
python scripts/prep_assets.py          # real UI captures, 101 viewer frames, TCC covers, music, SFX
                                       # (add --covers-only if only the PDFs changed)
node composition/build.mjs             # writes composition/square and composition/landscape
(cd composition/square    && hyperframes check && hyperframes render --quality delivery --fps 30 --output ../../brag.mp4)
(cd composition/landscape && hyperframes check && hyperframes render --quality delivery --fps 30 --output ../../brag-landscape.mp4)
bash scripts/finish.sh brag.mp4 brag.jpg 3.3                     # -16 LUFS, true peak under -1 dBTP, poster as frame 0
bash scripts/finish.sh brag-landscape.mp4 brag-landscape.jpg 3.3
```

`prep_assets.py` reads the UI captures from `D:\Temp\brag\cap\final` (Playwright against the
HEAD frontend served from an isolated distDir on 127.0.0.1:4330). If that folder is gone,
capture the screens again before running it.

Music: "Happy Beats & Business Moves Vol. 12" by Sascha Ende (ende.app), CC BY 4.0. SFX: Kenney, CC0.
