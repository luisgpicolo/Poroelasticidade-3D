# -*- coding: utf-8 -*-
"""Biblioteca tipografica das CARTELAS de marca do video de lancamento do Poro3D.

Complementa ``estilo_video.py`` (que cobre os GRAFICOS em matplotlib das cenas
S4/S5/S6). As cartelas S1/S2/S7a/S8 sao puramente tipograficas e geometricas, e
por isso sao desenhadas com **Pillow**, que da controle real de:

- **peso variavel** das fontes (eixo ``wght`` de Space Grotesk e JetBrains Mono);
- **tracking** (espacamento entre letras) por caractere;
- **linha rica**: varios trechos (fonte/cor/tamanho diferentes) numa unica linha
  alinhada pela MESMA linha de base;
- **escala sub-pixel** (rasteriza e reamostra com LANCZOS), impossivel de obter
  variando o tamanho inteiro da fonte quadro a quadro sem tremor.

Modelo de composicao de cada quadro (duas camadas):

1. camada de FORMAS desenhada com supersampling 3x e reduzida com LANCZOS
   (linhas de 2-3 px ficam com antialiasing limpo; ``ImageDraw`` e serrilhado);
2. camada de TEXTO desenhada a 1x direto pelo FreeType (o antialiasing nativo
   do rasterizador e melhor que qualquer reducao).

Identidade obrigatoria (``video/roteiro.md`` + ``frontend/DESIGN.md``):
fundo ``#000000``, teal ``#2dd4bf``, ambar ``#fbbf24``, texto ``#f4f4f5``,
texto fraco ``#a1a1aa``, grade ``#18181b``. Virgula decimal em todo numero.
"""
from __future__ import annotations

import os
from typing import Iterable, Sequence

from PIL import Image, ImageDraw, ImageFont

# --------------------------------------------------------------------- #
# paleta (espelha os tokens de frontend/src/app/globals.css)
# --------------------------------------------------------------------- #
BG = (0, 0, 0)              # --bg-base (AMOLED puro)
FG = (244, 244, 245)        # --text-primary   #f4f4f5
MUTED = (161, 161, 170)     # --text-secondary #a1a1aa
FAINT = (82, 82, 91)        # #52525b
GRID = (24, 24, 27)         # #18181b
GRID2 = (39, 39, 42)        # #27272a (bordas de card)
TEAL = (45, 212, 191)       # --accent-primary #2dd4bf
AMBER = (251, 191, 36)      # --accent-warm    #fbbf24

CANVAS = 1080
SS = 3                      # fator de supersampling da camada de formas

#: diretorio dos arquivos .ttf variaveis (baixados de github.com/google/fonts)
DIR_FONTES = os.environ.get("PORO3D_FONTES", "/work/fonts")

_ARQ = {
    "sg": "SpaceGrotesk.ttf",     # Space Grotesk  — eixo wght 300..700
    "jb": "JetBrainsMono.ttf",    # JetBrains Mono — eixo wght 100..800
}
_cache: dict[tuple[str, int, int], ImageFont.FreeTypeFont] = {}


def _fonte(familia: str, size: int, weight: int) -> ImageFont.FreeTypeFont:
    """Instancia (com cache) uma fonte variavel num peso especifico."""
    chave = (familia, int(size), int(weight))
    if chave not in _cache:
        f = ImageFont.truetype(os.path.join(DIR_FONTES, _ARQ[familia]), int(size))
        f.set_variation_by_axes([float(weight)])
        _cache[chave] = f
    return _cache[chave]


def sg(size: int, weight: int = 500) -> ImageFont.FreeTypeFont:
    """Space Grotesk (titulos/UI). ``weight`` em 300..700."""
    return _fonte("sg", size, max(300, min(700, weight)))


def jb(size: int, weight: int = 400) -> ImageFont.FreeTypeFont:
    """JetBrains Mono (TODO numero/rotulo tecnico). ``weight`` em 100..800."""
    return _fonte("jb", size, max(100, min(800, weight)))


# --------------------------------------------------------------------- #
# numeros em pt-BR
# --------------------------------------------------------------------- #
def fmt(x: float, casas: int = 2) -> str:
    """Numero com VIRGULA decimal (pt-BR)."""
    return f"{x:.{casas}f}".replace(".", ",")


def milhar(n: float) -> str:
    """Inteiro com separador de milhar pt-BR.

    Usa ESPACO COMUM, e nao o espaco fino U+2009 do resto do projeto: os TTF de
    JetBrains Mono empacotados em ``$PORO3D_FONTES`` nao trazem o glifo U+2009 e
    o Pillow desenha um retangulo vazio (tofu) no lugar. Onde o separador precisa
    ficar mais apertado que o espaco mono cheio (o contador de S1), o espacamento
    e feito por AVANCO, em ``Trecho.gap`` -- nao por caractere.
    """
    return f"{int(round(n)):,}".replace(",", " ")


# --------------------------------------------------------------------- #
# easing (nada de movimento linear — roteiro.md)
# --------------------------------------------------------------------- #
def a01(x: float) -> float:
    return float(min(1.0, max(0.0, x)))


def seg(i: float, a: float, b: float) -> float:
    """Progresso linear em [0,1] do quadro ``i`` dentro do intervalo [a, b]."""
    if b <= a:
        return 1.0 if i >= b else 0.0
    return a01((i - a) / (b - a))


def out_cubic(t: float) -> float:
    """Desaceleracao cubica: 1 - (1 - t)^3."""
    return 1.0 - (1.0 - t) ** 3


def in_cubic(t: float) -> float:
    return t ** 3


def in_out_cubic(t: float) -> float:
    return 4 * t ** 3 if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2


def out_back(t: float, s: float = 1.34) -> float:
    """Desaceleracao com leve ultrapassagem (pop dos cards)."""
    return 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2


def ent(i: float, a: float, b: float, ease=out_cubic) -> float:
    """Atalho: progresso suavizado de entrada no intervalo de quadros [a, b]."""
    return ease(seg(i, a, b))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def mistura(c1: tuple[int, int, int], c2: tuple[int, int, int],
            t: float) -> tuple[int, int, int]:
    """Interpola duas cores RGB (usado no pulso alternado dos adaptadores)."""
    t = a01(t)
    return tuple(int(round(lerp(c1[k], c2[k], t))) for k in range(3))


# --------------------------------------------------------------------- #
# linha rica: trechos com fonte/cor/tamanho proprios na mesma linha de base
# --------------------------------------------------------------------- #
class Trecho:
    """Um pedaco de texto de uma linha rica.

    ``gap`` e o avanco EXTRA (px) apos o trecho — usado para o "espaco fino"
    entre valor e unidade exigido pelo roteiro, sem depender do glifo U+2009.
    ``tracking`` e o espacamento adicional entre caracteres (px, pode ser
    negativo para apertar um logotipo).
    """

    __slots__ = ("texto", "font", "cor", "gap", "tracking", "dy")

    def __init__(self, texto: str, font: ImageFont.FreeTypeFont,
                 cor: tuple[int, int, int] = FG, gap: float = 0.0,
                 tracking: float = 0.0, dy: float = 0.0) -> None:
        self.texto = texto
        self.font = font
        self.cor = cor
        self.gap = gap
        self.tracking = tracking
        self.dy = dy          # deslocamento vertical do trecho (ex.: expoentes)


def largura(trechos: Sequence[Trecho]) -> float:
    """Largura de AVANCO da linha (soma dos avancos + tracking + gaps)."""
    w = 0.0
    for t in trechos:
        w += t.font.getlength(t.texto) + t.tracking * max(0, len(t.texto) - 1)
        w += t.gap
    if trechos:
        w -= trechos[-1].gap
    return w


class Bloco:
    """Linha rica ja rasterizada, com recorte apertado na tinta.

    Guarda o deslocamento do recorte em relacao ao ponto ``(0, linha de base)``
    para que o posicionamento seja sempre feito pela LINHA DE BASE — a
    referencia tipograficamente correta (nao pela caixa da tinta, que muda de
    altura conforme o texto tenha acentos ou descidas).
    """

    __slots__ = ("img", "ox", "oy", "adv")

    def __init__(self, img: Image.Image, ox: int, oy: int, adv: float) -> None:
        self.img = img      # RGBA opaco recortado
        self.ox = ox        # x do recorte relativo a origem da linha de base
        self.oy = oy        # y do recorte relativo a linha de base (negativo)
        self.adv = adv      # largura de avanco da linha

    @property
    def w(self) -> int:
        return self.img.width

    @property
    def h(self) -> int:
        return self.img.height


def render(trechos: Trecho | Sequence[Trecho]) -> Bloco:
    """Rasteriza uma linha rica num RGBA opaco recortado na tinta."""
    if isinstance(trechos, Trecho):
        trechos = [trechos]
    adv = largura(trechos)
    alturas = [t.font.size for t in trechos] or [16]
    pad = int(max(alturas) * 1.2) + 24
    lay = Image.new("RGBA", (int(adv) + 2 * pad, int(max(alturas) * 3) + 2 * pad),
                    (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    base_x, base_y = float(pad), float(max(alturas) * 2 + pad)
    x = base_x
    for t in trechos:
        if t.tracking:
            for ch in t.texto:
                d.text((x, base_y + t.dy), ch, font=t.font, fill=t.cor + (255,),
                       anchor="ls")
                x += t.font.getlength(ch) + t.tracking
        else:
            d.text((x, base_y + t.dy), t.texto, font=t.font, fill=t.cor + (255,),
                   anchor="ls")
            x += t.font.getlength(t.texto)
        x += t.gap
    caixa = lay.getbbox()
    if caixa is None:                       # linha vazia
        return Bloco(Image.new("RGBA", (1, 1), (0, 0, 0, 0)), 0, 0, adv)
    img = lay.crop(caixa)
    return Bloco(img, int(caixa[0] - base_x), int(caixa[1] - base_y), adv)


# --------------------------------------------------------------------- #
# composicao
# --------------------------------------------------------------------- #
def quadro() -> Image.Image:
    """Novo quadro 1080x1080 em preto AMOLED (RGBA para composicao)."""
    return Image.new("RGBA", (CANVAS, CANVAS), BG + (255,))


def camada_formas() -> tuple[Image.Image, ImageDraw.ImageDraw]:
    """Camada transparente de FORMAS em 3x (reduzida depois com LANCZOS)."""
    lay = Image.new("RGBA", (CANVAS * SS, CANVAS * SS), (0, 0, 0, 0))
    return lay, ImageDraw.Draw(lay)


def aplicar_formas(base: Image.Image, lay: Image.Image) -> None:
    """Reduz a camada 3x com LANCZOS e compoe sobre o quadro."""
    base.alpha_composite(lay.resize((CANVAS, CANVAS), Image.LANCZOS))


def _com_alpha(img: Image.Image, alpha: float) -> Image.Image:
    if alpha >= 1.0:
        return img
    out = img.copy()
    a = out.getchannel("A").point(lambda v: int(v * alpha))
    out.putalpha(a)
    return out


def compor(base: Image.Image, img: Image.Image, x: int, y: int,
           alpha: float = 1.0) -> None:
    """Compoe ``img`` (RGBA) em ``(x, y)`` RECORTANDO o que sai do quadro.

    ``Image.alpha_composite`` recusa destino fora dos limites; as capas de S8
    entram deslizando de FORA do quadro, entao o recorte e obrigatorio.
    """
    if alpha <= 0.001:
        return
    x, y = int(round(x)), int(round(y))
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(base.width, x + img.width), min(base.height, y + img.height)
    if x1 <= x0 or y1 <= y0:
        return                              # totalmente fora do quadro
    recorte = img.crop((x0 - x, y0 - y, x1 - x, y1 - y))
    base.alpha_composite(_com_alpha(recorte, alpha), (x0, y0))


def blit(base: Image.Image, bloco: Bloco, x: float, y: float,
         ancora: str = "lb", alpha: float = 1.0, escala: float = 1.0) -> None:
    """Compoe um :class:`Bloco` no quadro.

    ``ancora``: primeira letra = horizontal (``l`` esquerda / ``c`` centro /
    ``r`` direita, medidos na LARGURA DE AVANCO), segunda = vertical
    (``b`` linha de base / ``c`` centro da tinta).

    ``escala`` reamostra o bloco ja rasterizado (LANCZOS) — permite animar de
    0,96 a 1,00 sem o tremor que a mudanca de corpo da fonte causaria.
    """
    if alpha <= 0.001 or bloco.w <= 1:
        return
    img = bloco.img
    ox, oy, adv = bloco.ox, bloco.oy, bloco.adv
    if escala != 1.0:
        nw = max(1, int(round(img.width * escala)))
        nh = max(1, int(round(img.height * escala)))
        img = img.resize((nw, nh), Image.LANCZOS)
        ox, oy, adv = ox * escala, oy * escala, adv * escala

    px = x - {"l": 0.0, "c": adv / 2.0, "r": adv}[ancora[0]] + ox
    if ancora[1] == "b":
        py = y + oy
    else:                                   # centro da tinta
        py = y - img.height / 2.0
    compor(base, img, px, py, alpha)


def texto(base: Image.Image, trechos, x: float, y: float, ancora: str = "lb",
          alpha: float = 1.0, escala: float = 1.0) -> Bloco:
    """Atalho: rasteriza e compoe numa chamada. Devolve o Bloco (reaproveitavel)."""
    b = render(trechos)
    blit(base, b, x, y, ancora, alpha, escala)
    return b


def escurecer(base: Image.Image, alpha: float) -> None:
    """Fade to black global: ``alpha`` = 0 (intacto) .. 1 (preto)."""
    if alpha <= 0:
        return
    veu = Image.new("RGBA", base.size, BG + (int(255 * a01(alpha)),))
    base.alpha_composite(veu)


# --------------------------------------------------------------------- #
# primitivas geometricas (coordenadas em px do canvas 1080; convertidas p/ 3x)
# --------------------------------------------------------------------- #
def _s(v: float) -> float:
    return v * SS


def linha(d: ImageDraw.ImageDraw, p0, p1, cor, lw: float = 2.0,
          alpha: float = 1.0) -> None:
    if alpha <= 0.001:
        return
    d.line([(_s(p0[0]), _s(p0[1])), (_s(p1[0]), _s(p1[1]))],
           fill=cor + (int(255 * a01(alpha)),), width=max(1, int(round(_s(lw)))))


def linha_parcial(d: ImageDraw.ImageDraw, p0, p1, frac: float, cor,
                  lw: float = 2.0, alpha: float = 1.0) -> None:
    """Segmento desenhado de ``p0`` ate ``frac`` do caminho ate ``p1``."""
    frac = a01(frac)
    if frac <= 0.0:
        return
    px = (p0[0] + (p1[0] - p0[0]) * frac, p0[1] + (p1[1] - p0[1]) * frac)
    linha(d, p0, px, cor, lw, alpha)


def retangulo(d: ImageDraw.ImageDraw, caixa, cor=None, borda=None,
              lw: float = 2.0, raio: float = 0.0, alpha: float = 1.0) -> None:
    """Retangulo (opcionalmente arredondado) em coordenadas de canvas."""
    if alpha <= 0.001:
        return
    a = int(255 * a01(alpha))
    xy = [_s(caixa[0]), _s(caixa[1]), _s(caixa[2]), _s(caixa[3])]
    kw = dict(fill=(cor + (a,)) if cor else None,
              outline=(borda + (a,)) if borda else None,
              width=max(1, int(round(_s(lw)))))
    if raio > 0:
        d.rounded_rectangle(xy, radius=_s(raio), **kw)
    else:
        d.rectangle(xy, **kw)


def brilho(d: ImageDraw.ImageDraw, caixa, cor, raio: float = 12.0,
           camadas: int = 7, alcance: float = 22.0, alpha: float = 1.0) -> None:
    """Halo falso: contornos concentricos cada vez mais largos e transparentes.

    Usado para "acender" o nucleo do dominio sem depender de blur gaussiano
    (que seria caro a 3x, quadro a quadro).
    """
    if alpha <= 0.001:
        return
    for k in range(camadas, 0, -1):
        g = alcance * k / camadas
        a = alpha * 0.16 * (1.0 - (k - 1) / camadas) ** 1.6
        retangulo(d, (caixa[0] - g, caixa[1] - g, caixa[2] + g, caixa[3] + g),
                  borda=cor, lw=2.4, raio=raio + g, alpha=a)


def salvar(img: Image.Image, pasta: str, i: int) -> str:
    """Grava ``quadro_%04d.png`` (RGB, sem canal alfa) e devolve o caminho."""
    os.makedirs(pasta, exist_ok=True)
    caminho = os.path.join(pasta, "quadro_%04d.png" % i)
    img.convert("RGB").save(caminho, compress_level=1)
    return caminho


def sequencia(pasta: str, n_quadros: int, desenha) -> None:
    """Gera ``n_quadros`` chamando ``desenha(i) -> Image`` e grava a sequencia."""
    os.makedirs(pasta, exist_ok=True)
    for i in range(n_quadros):
        salvar(desenha(i), pasta, i)
    print(f"  {os.path.basename(pasta)}: {n_quadros} quadros -> {pasta}")
