"""Prepare the /brag composition assets from the real captures and project data.

Inputs (never edited):
  - UI captures of the frontend HEAD (Playwright, isolated distDir on :4330):
      D:/Temp/brag/cap/final/{hero-volve,hero-next,solver-before,solver-volve,
      solver-run,solver-running}.png and viewer/v000..v100.png (all 101 frames)
  - frontend/src/lib/reservoir-grids/volve.json (real Volve top surface)
  - tcc/TCC_Engenharia_de_Software.pdf, tcc/TCC_Data_Science.pdf (page 1 = cover)
  - skill assets: D:/Temp/brag-skill/assets (music CC BY 4.0, Kenney SFX CC0)
Outputs: video/brag/composition/assets/** and video/brag/work/**.

Usage: python prep_assets.py [--covers-only]
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path("D:/Desktop/Poro3D")
OUT = REPO / "video/brag"
ASSETS = OUT / "composition/assets"
WORK = OUT / "work"
CAP = Path("D:/Temp/brag/cap/final")
SKILL = Path("D:/Temp/brag-skill/assets")
FONTS = Path("D:/Temp/brag/fonts")
MUSIC = "happy-beats-business-moves-vol-12-by-ende-dot-app"
SFX = [
    "impact/impactSoft_medium_001.ogg",
    "impact/impactSoft_medium_003.ogg",
    "impact/impactBell_heavy_000.ogg",
    "impact/impactBell_heavy_003.ogg",
    "impact/impactBell_heavy_004.ogg",
    "impact/impactSoft_medium_000.ogg",
    "ui/click2.ogg",
]
DURATION = 23.6


def run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True)


def covers() -> None:
    import fitz  # PyMuPDF

    (ASSETS / "tcc").mkdir(parents=True, exist_ok=True)
    for src, dst in (("TCC_Engenharia_de_Software.pdf", "capa-es.png"), ("TCC_Data_Science.pdf", "capa-ds.png")):
        doc = fitz.open(REPO / "tcc" / src)
        page = doc[0]
        # Privacy (brag step-1 rule: no e-mail addresses on screen): blank the footnote line that
        # carries the author's e-mail, in memory only -- the PDF on disk is never written.
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                if any("@" in s["text"] for s in line["spans"]):
                    page.add_redact_annot(fitz.Rect(line["bbox"]) + (-2, -1, 2, 1), fill=(1, 1, 1))
        page.apply_redactions()
        pix = page.get_pixmap(dpi=110)  # 595pt -> ~909 px wide
        pix.save(ASSETS / "tcc" / dst)
        print("cover", dst, pix.width, pix.height, doc.page_count, "pages")


def ui() -> None:
    from PIL import Image

    (ASSETS / "ui").mkdir(parents=True, exist_ok=True)
    for name in ("hero-volve", "hero-next", "solver-before", "solver-volve", "solver-run", "solver-running"):
        Image.open(CAP / f"{name}.png").convert("RGB").save(ASSETS / "ui" / f"{name}.jpg", quality=93, subsampling=0)
    # Viewer: all 101 real frames -> 30 fps clip. 0.4 s held on F000, 101 frames, ~0.63 s held on F100.
    seq = WORK / "viewer_seq"
    if seq.exists():
        shutil.rmtree(seq)
    seq.mkdir(parents=True)
    frames = [0] * 12 + list(range(101)) + [100] * 19  # 12 + 101 + 19 = 132 frames = 4.4 s
    for i, f in enumerate(frames):
        shutil.copyfile(CAP / "viewer" / f"v{f:03d}.png", seq / f"s{i:04d}.png")
    run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "30", "-i", str(seq / "s%04d.png"),
         "-c:v", "libx264", "-crf", "12", "-preset", "slow", "-pix_fmt", "yuv420p", "-g", "15",
         "-movflags", "+faststart", str(ASSETS / "ui" / "viewer-101.mp4")])
    print("viewer clip frames", len(frames))
    # Square cut of the same frames: real UI pixels only, re-arranged for 1:1 (header with the app's
    # own Turbo colour bar + mesh region + the app's frame counter / scrubber / time readout).
    sq = WORK / "viewer_sq"
    if sq.exists():
        shutil.rmtree(sq)
    sq.mkdir(parents=True)
    for i, f in enumerate(frames):
        im = Image.open(CAP / "viewer" / f"v{f:03d}.png").convert("RGB")
        canvas = Image.new("RGB", (1080, 800), (0, 0, 0))
        hdr = im.crop((40, 48, 700, 120)).resize((990, 108), Image.LANCZOS)
        mesh = im.crop((560, 300, 1450, 800)).resize((1080, 607), Image.LANCZOS)
        fbox = im.crop((300, 1026, 394, 1062)).resize((141, 54), Image.LANCZOS)
        tbox = im.crop((1532, 1026, 1660, 1062)).resize((192, 54), Image.LANCZOS)
        scrub = im.crop((398, 1030, 1528, 1058)).resize((707, 18), Image.LANCZOS)
        canvas.paste(hdr, (30, 0))
        canvas.paste(mesh, (0, 120))
        canvas.paste(fbox, (0, 746))
        canvas.paste(scrub, (161, 764))
        canvas.paste(tbox, (888, 746))
        canvas.save(sq / f"s{i:04d}.png")
    run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "30", "-i", str(sq / "s%04d.png"),
         "-c:v", "libx264", "-crf", "12", "-preset", "slow", "-pix_fmt", "yuv420p", "-g", "15",
         "-movflags", "+faststart", str(ASSETS / "ui" / "viewer-101-square.mp4")])


def audio() -> None:
    (ASSETS / "music/cues").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SKILL / "music" / f"{MUSIC}.mp3", ASSETS / "music" / f"{MUSIC}.mp3")
    for ext in ("md", "json"):
        shutil.copyfile(SKILL / "music/cues" / f"{MUSIC}.music-cues.{ext}", ASSETS / "music/cues" / f"{MUSIC}.music-cues.{ext}")
    for rel in SFX:
        dst = ASSETS / "sfx" / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SKILL / "sfx" / rel, dst)
    # Audio-reactive data (hyperframes-creative/scripts/extract-audio-data.py) for the used window only.
    WORK.mkdir(parents=True, exist_ok=True)
    wav = WORK / "music-window.wav"
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(ASSETS / "music" / f"{MUSIC}.mp3"), "-t", str(DURATION),
         "-ac", "1", "-ar", "44100", str(wav)])
    run([sys.executable, "D:/Temp/brag/hf-repo/skills/hyperframes-creative/scripts/extract-audio-data.py",
         str(wav), "--fps", "30", "--bands", "8", "-o", str(OUT / "composition/data/audio-data.json")])


def fonts() -> None:
    (ASSETS / "fonts").mkdir(parents=True, exist_ok=True)
    for f in FONTS.glob("*.woff2"):
        shutil.copyfile(f, ASSETS / "fonts" / f.name)


def volve_points() -> None:
    """Real Volve top-surface nodes (active cells only), subsampled 2x, normalised to [-1, 1]."""
    d = json.loads((REPO / "frontend/src/lib/reservoir-grids/volve.json").read_text(encoding="utf-8"))
    top, active = d["top"], d["active"]
    nv, nu = len(top), len(top[0])
    zs = [z for row in top for z in row if z is not None]
    zmin, zmax = min(zs), max(zs)
    pts = []
    for j in range(0, nv, 2):
        for i in range(0, nu, 2):
            z = top[j][i]
            if z is None:
                continue
            cj, ci = min(j, len(active) - 1), min(i, len(active[0]) - 1)
            if not active[cj][ci]:
                continue
            x = (i / (nu - 1)) * 2 - 1
            y = ((j / (nv - 1)) * 2 - 1) * (d["width_m"] / d["length_m"])
            h = (z - zmin) / (zmax - zmin)
            pts.append([round(x, 3), round(y, 3), round(h, 3)])
    WORK.mkdir(parents=True, exist_ok=True)
    (OUT / "composition/data/volve-points.json").write_text(json.dumps({"source": d["credit"], "n": len(pts), "pts": pts}), encoding="utf-8")
    print("volve points", len(pts))


if __name__ == "__main__":
    if "--covers-only" in sys.argv:
        covers()
    else:
        fonts(); ui(); audio(); volve_points(); covers()
