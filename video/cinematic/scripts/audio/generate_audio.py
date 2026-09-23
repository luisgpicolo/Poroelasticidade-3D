#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
Poro3D — trilha sonora do filme de 72 s, sintetizada do zero (numpy/scipy).

Sem samples de terceiros: tudo sai de osciladores, ruído filtrado e envelopes.
Determinístico (RNG com semente fixa) — duas execuções produzem o mesmo WAV.

Camadas
  1. Cama ambiente  drone grave em Ré (D1 = 36,708 Hz) + harmônicos, chorus por
     detune, passa-baixa lento cuja abertura evolui com o filme (escuro no gancho,
     abrindo no título, luminoso nas cenas de dados, resolvendo no fecho).
  2. Sub-pulso      ~150 ms, 80 → 58 Hz, em cada corte de impacto (timeline.ts).
  3. Whoosh         ruído com varredura de banda, ~340 ms, chegando em cada wipe.
  4. Tick           clique filtrado nos instantes em que um número-herói repousa.
  5. Riser          1,5 s antes do título (7,0 s) e antes do fecho (67,0 s).
  6. Ar/grão        ruído rosa muito baixo, cola as camadas.
  + fade final de 1,0 s.

Saídas
  out/trilha_72s.wav        48 kHz · 16 bits · estéreo · exatamente 72,000 s
  out/cue_sheet.md          todos os eventos + a medição final
  out/trilha_preview.mp4    vídeo preto 1080p com a onda (conferência do revisor)

Normalização: −16 LUFS integrado, pico ≤ −1 dBTP, medidos com `ffmpeg -af ebur128`
em laço de ajuste (limitador com look-ahead + ganho de make-up).

Uso:  python scripts/audio/generate_audio.py [--no-preview]
"""

from __future__ import annotations

import argparse
import math
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile
from scipy.ndimage import minimum_filter1d, uniform_filter1d

# --------------------------------------------------------------------------- #
# Constantes globais
# --------------------------------------------------------------------------- #

SR = 48_000
DURATION = 72.0                      # exatamente 72,000 s
N = int(round(SR * DURATION))        # 3 456 000 amostras
SEED = 20260922                      # semente fixa: render determinístico

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent.parent          # video/cinematic
OUT_DIR = PROJECT / "out"
TIMELINE_TS = PROJECT / "src" / "timeline.ts"

WAV_OUT = OUT_DIR / "trilha_72s.wav"
CUE_OUT = OUT_DIR / "cue_sheet.md"
PREVIEW_OUT = OUT_DIR / "trilha_preview.mp4"

TARGET_LUFS = -16.0
TARGET_TP = -1.0                     # dBTP
LIMIT_CEILING_DB = -1.8              # teto do limitador (amostra) → folga de TP

# console do Windows costuma ser cp1252: força UTF-8 nas mensagens
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, OSError):
        pass

rng = np.random.default_rng(SEED)
t = np.arange(N, dtype=np.float64) / SR


# --------------------------------------------------------------------------- #
# Linha do tempo (lida de src/timeline.ts para não divergir da imagem)
# --------------------------------------------------------------------------- #

FALLBACK_SCENES = [
    ("s1Hook", 0.0, 7.0), ("s2Title", 7.0, 4.5), ("s3Platform", 11.5, 21.5),
    ("s4Physics", 33.0, 11.0), ("s5Data", 44.0, 6.5), ("s6Models", 50.5, 10.0),
    ("s7Eng", 60.5, 4.5), ("s8Close", 65.0, 7.0),
]


def read_scenes() -> list[tuple[str, float, float]]:
    """Extrai (chave, início_s, duração_s) de src/timeline.ts."""
    try:
        src = TIMELINE_TS.read_text(encoding="utf-8")
    except OSError:
        return list(FALLBACK_SCENES)
    pat = re.compile(r"(\w+)\s*:\s*\{\s*from:\s*s\(([\d.]+)\)\s*,\s*dur:\s*s\(([\d.]+)\)\s*\}")
    found = [(m.group(1), float(m.group(2)), float(m.group(3))) for m in pat.finditer(src)]
    return found if len(found) >= 2 else list(FALLBACK_SCENES)


SCENES = read_scenes()
SCENE_STARTS = [s for _, s, _ in SCENES]
IMPACTS = SCENE_STARTS[1:]           # cortes de impacto = início de cada cena após a 1ª

FPS = 30


def fr(n: int) -> float:
    """Quadro do filme (30 fps) → segundos. Os ticks são casados ao quadro, não ao roteiro."""
    return n / FPS


SCENE_FRAME = {key: int(round(start * FPS)) for key, start, _ in SCENES}


def scene_fr(key: str, local: int) -> float:
    """Quadro LOCAL de uma cena → segundos do filme (o início vem de timeline.ts)."""
    return fr(SCENE_FRAME[key] + local)


# Instantes em que um número-herói repousa. Conferidos NO CÓDIGO DAS CENAS (o roteiro do
# BRIEF dá só a ordem dos beats; quem manda é o quadro em que a animação termina). Os
# quadros são LOCAIS à cena e somados ao início lido de timeline.ts — mudar a duração de
# uma cena não desalinha os ticks das seguintes:
#
#   S1  src/scenes/s1-hook/index.tsx        STOP_C = 177 — o contador para em 4 317×.
#   S4  src/scenes/s4-physics/index.tsx     PANEL = 82 quadros; <Hero at={HERO_AT}> com
#                                           HERO_AT = 40 e a entrada termina em at+9 = 49.
#                                           → 82·k + 49  (k = 0, 1, 2)
#   S6  src/scenes/s6-models/index.tsx      barras: at = 8 + 6·i, crescem por 26 quadros
#                                           (o valor só fica opaco quando a barra para) → 34 + 6·i
#                                           Pareto: beat 2 começa em +104, <HeroNum at={52}>,
#                                           repousa em at+9 → 104 + 61 = 165
TICKS: list[tuple[float, str]] = [
    (scene_fr("s1Hook", 177), "S1 · 4 317× repousa"),
    (scene_fr("s4Physics", 82 * 0 + 49), "S4 · L2 Terzaghi 0,48 %"),
    (scene_fr("s4Physics", 82 * 1 + 49), "S4 · L2 Mandel 0,39 %"),
    (scene_fr("s4Physics", 82 * 2 + 49), "S4 · L2 Cryer 0,98 %"),
    (scene_fr("s6Models", 34 + 6 * 0), "S6 · barra GP 0,21 %"),
    (scene_fr("s6Models", 34 + 6 * 1), "S6 · barra MLP 1,22 %"),
    (scene_fr("s6Models", 34 + 6 * 2), "S6 · barra PINN 1,69 %"),
    (scene_fr("s6Models", 34 + 6 * 3), "S6 · barra FNO 5,69 %"),
    (scene_fr("s6Models", 34 + 6 * 4), "S6 · barra RF 6,21 %"),
    (scene_fr("s6Models", 104 + 61), "S6 · Pareto 4 317×"),
]

_S2_START = dict((k, s) for k, s, _ in SCENES)["s2Title"]
_S8_START = dict((k, s) for k, s, _ in SCENES)["s8Close"]
RISERS: list[tuple[float, float, str]] = [      # (início, fim/alvo, rótulo) — 1,5 s antes do corte
    (_S2_START - 1.5, _S2_START, "antes do título (S2)"),
    (_S8_START - 1.5, _S8_START, "antes do fecho (S8)"),
]

WHOOSH_LEAD = 0.22                   # o whoosh chega ao pico no quadro do corte
FADE_OUT = 1.0                       # fade final


# --------------------------------------------------------------------------- #
# Utilidades
# --------------------------------------------------------------------------- #

def db(x: float) -> float:
    return 10.0 ** (x / 20.0)


def add(bus: np.ndarray, block: np.ndarray, at: float) -> None:
    """Soma `block` (n,2) no barramento estéreo a partir do tempo `at` (s), com corte nas bordas."""
    i0 = int(round(at * SR))
    if i0 >= N:
        return
    if i0 < 0:
        block = block[-i0:]
        i0 = 0
    n = min(len(block), N - i0)
    if n > 0:
        bus[i0:i0 + n] += block[:n]


def stereo(mono: np.ndarray, pan: float = 0.0) -> np.ndarray:
    """Pan de potência constante; pan ∈ [-1, 1]."""
    a = (pan + 1.0) * math.pi / 4.0
    return np.stack([mono * math.cos(a), mono * math.sin(a)], axis=1)


def pink(n: int) -> np.ndarray:
    """Ruído rosa por filtro IIR (Voss/Paul Kellet em forma de SOS aproximada)."""
    w = rng.standard_normal(n)
    b = [0.049922035, -0.095993537, 0.050612699, -0.004408786]
    a = [1.0, -2.494956002, 2.017265875, -0.522189400]
    return signal.lfilter(b, a, w)


def bandpass(x: np.ndarray, lo: float, hi: float, order: int = 4) -> np.ndarray:
    lo = max(lo, 20.0)
    hi = min(hi, SR / 2 - 200.0)
    sos = signal.butter(order, [lo, hi], btype="bandpass", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def lowpass(x: np.ndarray, fc: float, order: int = 4) -> np.ndarray:
    sos = signal.butter(order, min(fc, SR / 2 - 200.0), btype="lowpass", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def highpass(x: np.ndarray, fc: float, order: int = 2) -> np.ndarray:
    sos = signal.butter(order, max(fc, 10.0), btype="highpass", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def smoothstep_env(times: list[float], values: list[float], smooth_s: float = 0.6) -> np.ndarray:
    """Envelope por interpolação linear + suavização (sem cantos, sem cliques)."""
    env = np.interp(t, times, values)
    w = max(3, int(smooth_s * SR) | 1)
    return uniform_filter1d(env, size=w, mode="nearest")


# --------------------------------------------------------------------------- #
# 1. Cama ambiente — drone em Ré com chorus e passa-baixa evolutivo
# --------------------------------------------------------------------------- #

D1 = 36.7081                         # Ré1 (A4 = 440 Hz)

def build_bed() -> np.ndarray:
    """Pilha de harmônicos de D1, três vozes levemente detonadas por parcial, em estéreo."""
    partials = [1, 2, 3, 4, 5, 6, 8, 10, 12]
    amps = {1: 1.00, 2: 0.62, 3: 0.30, 4: 0.22, 5: 0.10, 6: 0.12, 8: 0.07, 10: 0.04, 12: 0.03}
    detunes = [-0.0016, 0.0, +0.0019]     # ~±2,8 cents → chorus lento
    left = np.zeros(N)
    right = np.zeros(N)

    for k in partials:
        for vi, d in enumerate(detunes):
            f = D1 * k * (1.0 + d)
            # vibrato muito lento (0,05–0,11 Hz) — respiração, não trêmulo
            lfo_f = 0.05 + 0.02 * ((k * 3 + vi) % 4)
            lfo_ph = 2 * math.pi * ((k * 7 + vi * 5) % 11) / 11.0
            fm = 1.0 + 0.0011 * np.sin(2 * math.pi * lfo_f * t + lfo_ph)
            ph = 2 * math.pi * f * t * fm + lfo_ph * 3.0
            v = np.sin(ph) * (amps[k] / (1.0 + 0.25 * vi))
            # a voz central vai ao centro; as detonadas abrem o estéreo
            if vi == 0:
                left += v * 0.95
                right += v * 0.45
            elif vi == 2:
                left += v * 0.45
                right += v * 0.95
            else:
                left += v * 0.8
                right += v * 0.8

    bed = np.stack([left, right], axis=1)
    bed /= np.max(np.abs(bed)) + 1e-12
    return bed


def brightness_curve() -> np.ndarray:
    """0 = escuro (gancho) … 1 = luminoso (cenas de dados). Evolução por cena.

    Os instantes seguem os cortes de timeline.ts (S3 11,5 · S4 33,0 · S5 44,0 · S6 50,5 ·
    S7 60,5 · S8 65,0) — revisão de 22/09, quando S8 passou a 7,0 s.
    """
    times = [0.0, 3.0, 5.5, 6.95, 7.05, 11.5, 23.0, 33.0, 41.0, 44.0,
             47.0, 50.5, 55.5, 60.5, 63.4, 65.0, 69.0, 72.0]
    vals = [0.06, 0.10, 0.16, 0.22, 0.44, 0.48, 0.52, 0.50, 0.58, 0.70,
            0.78, 0.86, 0.90, 0.72, 0.62, 0.50, 0.38, 0.30]
    return smoothstep_env(times, vals, smooth_s=0.8)


def bed_gain_curve() -> np.ndarray:
    """Dinâmica da cama: quase constante, com respiro antes dos cortes e swell nos dados.

    O respiro antes do fecho (0,52) fica em 64,9 s, logo antes do corte de S8 em 65,0 s
    (timeline.ts); os demais instantes acompanham os cortes revistos em 22/09.
    """
    times = [0.0, 0.4, 3.0, 6.90, 7.02, 10.0, 11.5, 20.0, 33.0, 44.0,
             50.5, 56.5, 60.5, 64.9, 65.05, 67.5, 70.5, 72.0]
    vals = [0.0, 0.55, 0.62, 0.40, 0.88, 0.80, 0.84, 0.80, 0.84, 0.92,
            0.98, 1.00, 0.88, 0.52, 0.86, 0.80, 0.72, 0.62]
    g = smoothstep_env(times, vals, smooth_s=0.35)
    # ducking curto em cada corte de impacto: o corte fica seco, o sub respira
    for imp in IMPACTS:
        i0 = int((imp - 0.05) * SR)
        i1 = int((imp + 0.45) * SR)
        if i0 < 0 or i1 > N:
            continue
        nd = int(0.05 * SR)
        duck = np.concatenate([
            np.linspace(1.0, 0.60, nd),                                  # abre espaço para o sub
            0.60 + 0.40 * (np.linspace(0.0, 1.0, (i1 - i0) - nd) ** 1.6),  # volta em ~0,45 s
        ])
        g[i0:i1] *= duck
    return g


def evolving_lowpass(x: np.ndarray, bright: np.ndarray) -> np.ndarray:
    """Passa-baixa lento: banco fixo de cortes com crossfade guiado por `bright`."""
    cutoffs = [140.0, 320.0, 700.0, 1600.0, 3600.0]
    pos = np.clip(bright, 0.0, 1.0) * (len(cutoffs) - 1)
    out = np.zeros((N, 2))
    for i, fc in enumerate(cutoffs):
        w = np.clip(1.0 - np.abs(pos - i), 0.0, 1.0)    # crossfade linear entre cortes vizinhos
        if not np.any(w > 0):
            continue
        band = np.stack([lowpass(x[:, 0], fc, 4), lowpass(x[:, 1], fc, 4)], axis=1)
        out += band * w[:, None]
        del band
    return out


def build_ambient() -> np.ndarray:
    bed = build_bed()
    bright = brightness_curve()
    filtered = evolving_lowpass(bed, bright)
    filtered *= bed_gain_curve()[:, None]

    # brilho aéreo: ruído rosa em banda alta, presente só quando o filme abre
    air_l = bandpass(pink(N), 1200.0, 7000.0)
    air_r = bandpass(pink(N), 1100.0, 6500.0)
    air = np.stack([air_l, air_r], axis=1)
    air /= np.max(np.abs(air)) + 1e-12
    air *= (0.024 * np.clip(bright - 0.25, 0.0, 1.0))[:, None]

    # grão: ruído rosa grave muito baixo, constante — cola cartela e captura
    grain_l = lowpass(pink(N), 400.0)
    grain_r = lowpass(pink(N), 380.0)
    grain = np.stack([grain_l, grain_r], axis=1)
    grain /= np.max(np.abs(grain)) + 1e-12
    grain *= 0.012

    return filtered * 0.9 + air + grain


# --------------------------------------------------------------------------- #
# 2. Sub-pulso (corte de impacto)
# --------------------------------------------------------------------------- #

def sub_pulse(dur: float = 0.15, f0: float = 80.0, f1: float = 58.0) -> np.ndarray:
    n = int(dur * SR)
    tt = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-tt / 0.045)
    ph = 2 * math.pi * np.cumsum(f) / SR
    env = np.exp(-tt / 0.042) * (1.0 - np.exp(-tt / 0.0025))
    body = np.sin(ph) * env
    # transiente curtíssimo para o sub "existir" em caixa de celular
    click = highpass(rng.standard_normal(n), 900.0) * np.exp(-tt / 0.006) * 0.06
    mono = body * 0.95 + click
    return stereo(mono, 0.0) * 0.72


# --------------------------------------------------------------------------- #
# 3. Whoosh (wipe entre cenas)
# --------------------------------------------------------------------------- #

def whoosh(dur: float = 0.34, pan_dir: int = +1) -> np.ndarray:
    n = int(dur * SR)
    tt = np.arange(n) / SR
    x = tt / dur
    noise = rng.standard_normal(n)

    centers = np.array([220.0, 480.0, 1000.0, 2100.0, 4200.0, 7500.0])
    bands = [bandpass(noise, c / 1.7, c * 1.7, order=3) for c in centers]
    # centro varre para cima e cai um pouco no fim (o ar "passa" pela câmera)
    sweep = 300.0 * (1.0 - x) + 5200.0 * np.sin(math.pi * np.clip(x * 0.92, 0, 1)) + 400.0 * x
    pos = np.interp(np.log(np.clip(sweep, 150, 8000)), np.log(centers), np.arange(len(centers)))
    mono = np.zeros(n)
    for i, b in enumerate(bands):
        mono += b * np.clip(1.0 - np.abs(pos - i), 0.0, 1.0)

    env = np.sin(math.pi * np.clip(x, 0, 1)) ** 1.6
    env *= np.interp(x, [0.0, 0.62, 0.75, 1.0], [0.0, 1.0, 0.55, 0.0])   # pico no corte
    mono *= env
    mono /= np.max(np.abs(mono)) + 1e-12

    pan = np.linspace(-0.55 * pan_dir, 0.55 * pan_dir, n)
    a = (pan + 1.0) * math.pi / 4.0
    out = np.stack([mono * np.cos(a), mono * np.sin(a)], axis=1)
    return out * 0.30


# --------------------------------------------------------------------------- #
# 4. Tick (número-herói repousa)
# --------------------------------------------------------------------------- #

def tick(pan: float = 0.0, bright: float = 1.0) -> np.ndarray:
    n = int(0.09 * SR)
    tt = np.arange(n) / SR
    noise = bandpass(rng.standard_normal(n), 1800.0 * bright, 5200.0 * bright, order=3)
    env = np.exp(-tt / 0.016) * (1.0 - np.exp(-tt / 0.0006))
    body = np.sin(2 * math.pi * 2240.0 * bright * tt) * np.exp(-tt / 0.011) * 0.35
    wood = np.sin(2 * math.pi * 430.0 * tt) * np.exp(-tt / 0.030) * 0.16
    mono = noise * env * 0.7 + body + wood
    mono /= np.max(np.abs(mono)) + 1e-12
    return stereo(mono, pan) * 0.165


# --------------------------------------------------------------------------- #
# 5. Riser (1,5 s antes do título e do fecho)
# --------------------------------------------------------------------------- #

def riser(dur: float = 1.5) -> np.ndarray:
    n = int(dur * SR)
    tt = np.arange(n) / SR
    x = tt / dur
    noise = rng.standard_normal(n)

    centers = np.array([300.0, 700.0, 1500.0, 3200.0, 6500.0])
    bands = [bandpass(noise, c / 1.8, c * 1.8, order=3) for c in centers]
    sweep = 260.0 * np.exp(np.log(7000.0 / 260.0) * (x ** 1.6))
    pos = np.interp(np.log(np.clip(sweep, 200, 7500)), np.log(centers), np.arange(len(centers)))
    mono = np.zeros(n)
    for i, b in enumerate(bands):
        mono += b * np.clip(1.0 - np.abs(pos - i), 0.0, 1.0)

    # pulsação acelerando (8 → 20 Hz), profundidade discreta
    rate = 8.0 + 12.0 * (x ** 2)
    trem = 1.0 - 0.28 * (0.5 + 0.5 * np.sin(2 * math.pi * np.cumsum(rate) / SR))
    mono *= trem

    # varredura senoidal grave por baixo, tensão sem melodia
    f = 110.0 * np.exp(np.log(4.0) * (x ** 1.4))
    sweep_sine = np.sin(2 * math.pi * np.cumsum(f) / SR) * 0.35

    env = (x ** 2.2)
    env *= np.interp(x, [0.0, 0.94, 1.0], [1.0, 1.0, 0.0])      # corta seco no alvo
    mono = (mono * 0.85 + sweep_sine) * env
    mono /= np.max(np.abs(mono)) + 1e-12

    spread = np.linspace(0.12, 0.0, n)
    out = np.stack([mono * (1 + spread), mono * (1 - spread)], axis=1)
    return out * 0.30


# --------------------------------------------------------------------------- #
# Mixagem
# --------------------------------------------------------------------------- #

def build_mix() -> np.ndarray:
    mix = build_ambient()

    for i, imp in enumerate(IMPACTS):
        add(mix, sub_pulse(), imp)
        add(mix, whoosh(pan_dir=+1 if i % 2 == 0 else -1), imp - WHOOSH_LEAD)

    for i, (ts, _label) in enumerate(TICKS):
        pan = 0.18 * (-1 if i % 2 else 1)
        add(mix, tick(pan=pan, bright=1.0 if ts < 50 else 1.06), ts)

    for start, end, _label in RISERS:
        add(mix, riser(dur=end - start), start)

    # fade de entrada curto (o filme começa do preto) e fade final de 1,0 s
    nin = int(0.30 * SR)
    mix[:nin] *= (np.linspace(0, 1, nin) ** 2)[:, None]
    nout = int(FADE_OUT * SR)
    fade = 0.5 * (1 + np.cos(np.linspace(0, math.pi, nout)))
    mix[-nout:] *= fade[:, None]

    # corta DC e infrassom inaudível que só rouba headroom
    mix[:, 0] = highpass(mix[:, 0], 24.0)
    mix[:, 1] = highpass(mix[:, 1], 24.0)
    return mix


# --------------------------------------------------------------------------- #
# Limitador + medição EBU R128 via ffmpeg
# --------------------------------------------------------------------------- #

def soft_limit(x: np.ndarray, ceiling_db: float = LIMIT_CEILING_DB) -> np.ndarray:
    ceiling = db(ceiling_db)
    mag = np.max(np.abs(x), axis=1)
    need = np.minimum(1.0, ceiling / np.maximum(mag, 1e-9))
    look = int(0.003 * SR)
    need = minimum_filter1d(need, size=2 * look + 1, mode="nearest")     # look-ahead
    need = uniform_filter1d(need, size=int(0.012 * SR) | 1, mode="nearest")   # attack/release suaves
    out = x * need[:, None]
    return np.clip(out, -ceiling, ceiling)


def measure(path: Path) -> tuple[float, float]:
    """(LUFS integrado, true peak dBTP) via ffmpeg ebur128."""
    p = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
         "-af", "ebur128=peak=true", "-f", "null", "-"],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    log = p.stderr
    tail = log[log.rfind("Summary:"):] if "Summary:" in log else log
    mi = re.search(r"I:\s*(-?[\d.]+)\s*LUFS", tail)
    mp = re.search(r"Peak:\s*(-?[\d.]+)\s*dBFS", tail)
    if not mi or not mp:
        raise RuntimeError("não consegui ler a medição do ebur128:\n" + tail[-2000:])
    return float(mi.group(1)), float(mp.group(1))


def write_float_wav(path: Path, x: np.ndarray) -> None:
    wavfile.write(str(path), SR, x.astype(np.float32))


def normalize(mix: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Laço de ajuste até −16 LUFS com pico ≤ −1 dBTP."""
    tmp_dir = Path("D:/Temp/video")
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp = tmp_dir / "_trilha_norm_tmp.wav"

    x = mix / (np.max(np.abs(mix)) + 1e-12) * db(-3.0)
    lufs = tp = float("nan")
    for i in range(8):
        y = soft_limit(x)
        write_float_wav(tmp, y)
        lufs, tp = measure(tmp)
        print(f"  iteração {i + 1}: I = {lufs:+.2f} LUFS · TP = {tp:+.2f} dBTP")
        if abs(lufs - TARGET_LUFS) <= 0.20 and tp <= TARGET_TP:
            x = y
            break
        gain = db(TARGET_LUFS - lufs)
        if tp > TARGET_TP:
            gain = min(gain, db(TARGET_TP - 0.25 - tp))
        x = x * gain
    else:
        y = soft_limit(x)
        write_float_wav(tmp, y)
        lufs, tp = measure(tmp)
        x = y
    try:
        tmp.unlink()
    except OSError:
        pass
    return x, lufs, tp


def to_int16(x: np.ndarray) -> np.ndarray:
    """16 bits com dither TPDF de 1 LSB (determinístico)."""
    d = (rng.random(x.shape) - rng.random(x.shape)) / 32768.0
    y = np.clip(x + d, -1.0, 1.0 - 1.0 / 32768.0)
    return np.round(y * 32767.0).astype(np.int16)


# --------------------------------------------------------------------------- #
# Cue sheet e preview
# --------------------------------------------------------------------------- #

def ptbr(v: float, digits: int = 2) -> str:
    """Número em pt-BR (vírgula decimal), como no resto do projeto."""
    return f"{v:.{digits}f}".replace("-", "−").replace(".", ",")


def write_cue_sheet(lufs: float, tp: float, peak_dbfs: float) -> None:
    rows: list[tuple[float, str, str]] = []
    rows.append((0.0, "fade-in", "entrada de 0,30 s a partir do silêncio (filme começa do preto)"))
    for key, start, dur in SCENES:
        rows.append((start, "cena", f"{key} — {ptbr(dur, 1)} s"))
    for imp in IMPACTS:
        rows.append((imp - WHOOSH_LEAD, "whoosh", "ruído com varredura de banda, 340 ms, pico no corte"))
        rows.append((imp, "sub-pulso", "80 → 58 Hz, 150 ms"))
    for ts, label in TICKS:
        rows.append((ts, "tick", label))
    for start, end, label in RISERS:
        rows.append((start, "riser", f"1,5 s — {label} (resolve em {ptbr(end, 1)} s)"))
    rows.append((DURATION - FADE_OUT, "fade-out", "1,0 s até o silêncio"))
    rows.sort(key=lambda r: (r[0], r[1]))

    lines = [
        "# Trilha — cue sheet (72,000 s)",
        "",
        "Gerada por `scripts/audio/generate_audio.py` (síntese própria, sem samples de terceiros;",
        f"semente fixa {SEED} → render determinístico). Tempos em segundos do filme.",
        "",
        "| t (s) | quadro @30 fps | evento | detalhe |",
        "|---:|---:|---|---|",
    ]
    for ts, kind, detail in rows:
        lines.append(f"| {ptbr(ts)} | {int(round(ts * 30))} | {kind} | {detail} |")

    lines += [
        "",
        "## Camadas",
        "",
        "| camada | conteúdo |",
        "|---|---|",
        "| cama ambiente | drone em Ré (D1 = 36,708 Hz) + 9 parciais, 3 vozes por parcial com detune "
        "de ±2,8 cents (chorus), passa-baixa evolutivo de 140 Hz a 3,6 kHz |",
        "| evolução | escuro no gancho (0–7 s) → abre no título (7 s) → mais luminoso nas cenas de "
        "dados (44–60,5 s, brilho máximo em S6) → resolve no fecho (65–72 s) |",
        "| sub-pulso | senoide 80 → 58 Hz com decaimento de 42 ms + transiente curto, em cada corte |",
        "| whoosh | ruído branco com banco de 6 filtros passa-faixa cruzados numa varredura 300 Hz → "
        "5,2 kHz, pan alternado L↔R |",
        "| tick | clique passa-faixa 1,8–5,2 kHz + corpo em 2,24 kHz, decaimento de 16 ms |",
        "| riser | ruído varrendo 260 Hz → 7 kHz com trêmulo acelerando (8 → 20 Hz) e senoide "
        "110 → 440 Hz por baixo; corta seco no alvo |",
        "| ar / grão | ruído rosa em banda alta (segue o brilho) e ruído rosa grave constante |",
        "",
        "## Medição final (ffmpeg `ebur128=peak=true`)",
        "",
        "| grandeza | alvo | medido |",
        "|---|---|---|",
        f"| loudness integrado | −16,0 LUFS | {ptbr(lufs, 1)} LUFS |",
        f"| true peak | ≤ −1,0 dBTP | {ptbr(tp, 1)} dBTP |",
        f"| pico de amostra | — | {ptbr(peak_dbfs, 1)} dBFS |",
        "| formato | 48 kHz · 16 bits · estéreo | idem |",
        f"| duração | 72,000 s | {ptbr(DURATION, 3)} s ({N:,} amostras) |".replace(",", " ", 0)
        .replace(f"({N:,}", f"({N:,}".replace(",", " ")),
        "",
        "## Uso",
        "",
        "```bash",
        "# trilha sobre o filme mudo (AAC 192 kbps, vídeo copiado)",
        "bash scripts/audio/mux.sh out/poro3d_2026_16x9_mudo.mp4 out/poro3d_2026_16x9.mp4",
        "```",
        "",
    ]
    CUE_OUT.write_text("\n".join(lines), encoding="utf-8")


def build_preview() -> None:
    """Vídeo preto 1080p com onda + espectro — só para conferência do revisor."""
    fc = (
        "color=c=black:s=1920x1080:r=30:d=72[bg];"
        "[0:a]showwaves=s=1920x420:mode=cline:colors=0x2dd4bf:rate=30,format=yuva420p[w];"
        "[0:a]showspectrum=s=1920x360:slide=scroll:mode=combined:color=intensity:"
        "scale=log:legend=0,format=yuva420p[s];"
        "[bg][w]overlay=0:170[v1];[v1][s]overlay=0:660[v]"
    )
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(WAV_OUT),
           "-filter_complex", fc, "-map", "[v]", "-map", "0:a",
           "-c:v", "libx264", "-preset", "medium", "-crf", "22", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "192k", "-shortest", str(PREVIEW_OUT)]
    subprocess.run(cmd, check=True)


# --------------------------------------------------------------------------- #

def main() -> int:
    ap = argparse.ArgumentParser(description="Gera a trilha de 72 s do filme Poro3D.")
    ap.add_argument("--no-preview", action="store_true", help="não gerar out/trilha_preview.mp4")
    ap.add_argument("--cue-only", action="store_true",
                    help="não sintetizar: remede out/trilha_72s.wav e reescreve o cue sheet")
    args = ap.parse_args()

    if args.cue_only:
        sr, data = wavfile.read(str(WAV_OUT))
        peak = 20 * math.log10(np.max(np.abs(data.astype(np.float64) / 32768.0)) + 1e-12)
        lufs_m, tp_m = measure(WAV_OUT)
        write_cue_sheet(lufs_m, tp_m, peak)
        print(f"→ {CUE_OUT}  (I = {lufs_m:+.2f} LUFS · TP = {tp_m:+.2f} dBTP · {sr} Hz)")
        return 0

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print(f"cenas lidas de timeline.ts: {[k for k, _, _ in SCENES]}")
    print(f"cortes de impacto: {IMPACTS}")

    print("sintetizando…")
    mix = build_mix()
    assert mix.shape == (N, 2), mix.shape

    print("normalizando (−16 LUFS · ≤ −1 dBTP):")
    final, lufs, tp = normalize(mix)
    peak_dbfs = 20 * math.log10(np.max(np.abs(final)) + 1e-12)

    wavfile.write(str(WAV_OUT), SR, to_int16(final))
    print(f"→ {WAV_OUT}  ({N} amostras · {N / SR:.3f} s)")

    lufs_f, tp_f = measure(WAV_OUT)
    print(f"medição do WAV final: I = {lufs_f:+.2f} LUFS · TP = {tp_f:+.2f} dBTP · pico {peak_dbfs:+.2f} dBFS")

    write_cue_sheet(lufs_f, tp_f, peak_dbfs)
    print(f"→ {CUE_OUT}")

    if not args.no_preview:
        print("preview…")
        build_preview()
        print(f"→ {PREVIEW_OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
