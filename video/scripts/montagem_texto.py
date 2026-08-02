# -*- coding: utf-8 -*-
"""Gera as CAMADAS DE TEXTO (PNG RGBA) da montagem final do video do Poro3D.

Duas sequencias completas, quadro a quadro, de 2460 quadros cada
(82,000 s @ 30 fps):

* ``ov1x1/``  1080x1080 — moldura do formato quadrado do LinkedIn: faixa
  superior com o titulo da cena, janela de midia 1080x608 com borda
  ``#18181b``, faixa inferior com a legenda tecnica em JetBrains Mono e a
  barra de progresso teal de 4 px que avanca ao longo dos 82 s.
* ``ov16x9/`` 1920x1080 — master: *lower third* no canto inferior esquerdo
  (com gradiente escuro por tras) sobre as capturas de UI. As cartelas
  1080x1080 entram em pillarbox PRETO PURO, SEM fios de enquadramento: os dois
  fios ``#18181b`` de 2 px que havia antes acendiam e apagavam conforme o video
  alternava cartela e captura, e num painel OLED eles ficam visiveis contra o
  preto absoluto. O pillarbox correto num video AMOLED e invisivel.

A camada tambem carrega dois efeitos que resolvi em pixel, e nao com filtros
do ffmpeg, para que os TEMPOS do roteiro fiquem exatos:

* o **wipe teal de 300 ms** na saida de S2 (9 quadros opacos: a cena nova
  entra por tras de uma barra teal que varre o quadro);
* o **fade to black de 500 ms** no fim (15 quadros de veu preto crescente).

Tipografia e paleta vem de ``estilo_cartela.py`` — a MESMA biblioteca que
desenhou as cartelas S1/S2/S7a/S8; a montagem nao introduz fonte nem cor nova.

Uso (dentro da imagem poro3d-train):
    PORO3D_FONTES=/work/fonts PORO3D_TRAB=/work/montagem \
        python /repo/video/scripts/montagem_texto.py
"""
from __future__ import annotations

import os
import sys

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import estilo_cartela as E  # noqa: E402  (paleta, fontes, easing, linha rica)

# --------------------------------------------------------------------- #
# diretorios
# --------------------------------------------------------------------- #
TRAB = os.environ.get("PORO3D_TRAB", "/work/montagem")
SRC = os.path.join(TRAB, "src")            # quadros extraidos dos ativos
OUT1 = os.path.join(TRAB, "ov1x1")
OUT2 = os.path.join(TRAB, "ov16x9")

FPS = 30

# --------------------------------------------------------------------- #
# linha do tempo — ordem e duracoes do roteiro (video/roteiro.md)
# --------------------------------------------------------------------- #
# kind: 'cartela' (ativo 1080x1080, ocupa o quadro inteiro no 1:1) ou
#       'ui'      (captura 1920x1080, entra na janela 1080x608 no 1:1)
TOMADAS = [
    dict(id="s1_gancho", kind="cartela", n=210),
    dict(id="s2_titulo", kind="cartela", n=150),

    dict(id="s3a_home_dashboard", kind="ui", n=120, entrada=0,
         titulo="A plataforma", tag="PLATAFORMA",
         legenda="Next.js 15 · React 19 · Three.js",
         fonte="localhost:3000  ·  guia → dashboard", passo=(1, 4)),
    # A legenda declara a geometria que esta VISIVEL nos campos da tela
    # (35 800 x 46 300 x 219 m). A frase generica anterior ("geometria real de
    # campo publicado") deixava o espectador do master 16:9 -- onde a UI e
    # legivel -- comparando a legenda com o texto descritivo do preset, que
    # ainda fala em "~30x30 km" (defeito de copy do frontend, registrado no
    # README do video).
    dict(id="s3b_solver_config", kind="ui", n=120,
         titulo="A plataforma", tag="PLATAFORMA",
         legenda="Groningen · caixa de 35,8 × 46,3 km × 219 m · preset TNO/Zenodo",
         fonte="localhost:3000/solver", passo=(2, 4)),
    dict(id="s3c_run", kind="ui", n=120,
         titulo="A plataforma", tag="PLATAFORMA",
         legenda="FEniCSx no worker · Taylor-Hood P2-P1 · Euler implícito",
         fonte="localhost:3000/solver  ·  execução real", passo=(3, 4)),
    dict(id="s3d_viewer3d", kind="ui", n=120,
         titulo="A plataforma", tag="PLATAFORMA",
         legenda="campo de pressão · plano de corte · linha do tempo",
         fonte="localhost:3000/simulations/fem-…", passo=(4, 4)),

    dict(id="s4a_terzaghi", kind="cartela", n=105),
    dict(id="s4b_mandel", kind="cartela", n=105),
    dict(id="s4c_cryer", kind="cartela", n=90),
    dict(id="s4d_convergencia", kind="cartela", n=90),

    dict(id="s5a_lhs", kind="cartela", n=90),
    dict(id="s5b_amostra", kind="cartela", n=90),
    dict(id="s5c_svd", kind="cartela", n=90),

    dict(id="s6a_barras", kind="cartela", n=105),
    dict(id="s6b_pareto", kind="cartela", n=105),
    dict(id="s6c_sobol", kind="cartela", n=105),
    dict(id="s6d_uq", kind="cartela", n=105),

    dict(id="s7a_hexagonal", kind="cartela", n=90),
    # A faixa de S7 e por SUB-TOMADA, e nao uma so para a cena inteira: a
    # tomada do trace no Tempo e a do MLflow/Dagster nao tratam de arquitetura
    # hexagonal, e a faixa e um dos poucos textos legiveis em celular ali.
    dict(id="s7b_trace", kind="ui", n=120,
         titulo="Observabilidade", tag="ENGENHARIA",
         legenda="rastreamento ponta a ponta: API → worker (11,51 s)",
         fonte="localhost:3001  ·  Grafana Explore + Tempo", passo=(2, 3)),
    dict(id="s7c_mlflow_dagster", kind="ui", n=90,
         titulo="Pipeline e testes", tag="ENGENHARIA",
         legenda="313 testes · CI verde · MLflow + DVC + Dagster",
         fonte="localhost:5000  ·  localhost:3002", passo=(3, 3)),

    dict(id="s8_fecho", kind="cartela", n=240),
]

TOTAL = sum(t["n"] for t in TOMADAS)          # 2460 quadros = 82,000 s

Q_WIPE_N = 9                                   # wipe teal   = 300 ms
Q_FADE_N = 15                                  # fade to black = 500 ms
IDX_S2 = 1
IDX_S3A = 2


def _inicios():
    ini, acc = [], 0
    for t in TOMADAS:
        ini.append(acc)
        acc += t["n"]
    return ini


INI = _inicios()
Q_WIPE0 = INI[IDX_S2] + TOMADAS[IDX_S2]["n"] - Q_WIPE_N   # 351 (0-based)
Q_FADE0 = TOTAL - Q_FADE_N                                # 2445 (0-based)

# --------------------------------------------------------------------- #
# geometria
# --------------------------------------------------------------------- #
W1 = H1 = 1080
JAN_Y0, JAN_H = 196, 608                # janela de midia 1080x608 no 1:1
JAN_Y1 = JAN_Y0 + JAN_H                 # 804
MARG = 64
BARRA_H = 4

W2, H2 = 1920, 1080
CART_X = (W2 - 1080) // 2               # 420 — pillarbox das cartelas


def _lim(v, a, b):
    return a if v < a else (b if v > b else v)


def cabe(txt, familia, tam_max, tam_min, largura, peso):
    """Maior corpo em [tam_min, tam_max] cuja linha cabe em ``largura`` px."""
    f = E.jb if familia == "jb" else E.sg
    for tam in range(int(tam_max), int(tam_min) - 1, -1):
        if f(tam, peso).getlength(txt) <= largura:
            return tam
    return int(tam_min)


# --------------------------------------------------------------------- #
# gradiente do lower third (montado uma vez, em baixa resolucao, e ampliado)
# --------------------------------------------------------------------- #
_CACHE = {}
LT_H = 320            # veu comeca em y = 760
LT_RAMPA = 140        # 760..900 sobe; 900..1080 fica no patamar
LT_MAX = 0.90         # patamar (as capturas de UI tem conteudo claro embaixo)


def grad_lower_third():
    """Veu do lower third: rampa suave no topo e PATAMAR sob o texto.

    Um degrade puro deixaria o titulo no meio da rampa (foi o que aconteceu na
    primeira montagem: a legenda sumia sobre a tabela de atributos do trace).
    Com o patamar, todo o bloco de texto pousa num fundo uniforme.
    """
    if "lt" not in _CACHE:
        nx, ny = 128, 64
        m = Image.new("L", (nx, ny))
        p = m.load()
        for y in range(ny):
            v = y / (ny - 1.0) * LT_H                  # px dentro da faixa
            a = LT_MAX * (v / LT_RAMPA) ** 1.7 if v < LT_RAMPA else LT_MAX
            for x in range(nx):
                u = x / (nx - 1.0) * W2
                if u <= 1150:
                    h = 1.0
                elif u >= 1680:
                    h = 0.0
                else:
                    h = (1.0 - (u - 1150) / 530.0) ** 1.6
                p[x, y] = int(round(255 * a * h))
        m = m.resize((W2, LT_H), Image.BICUBIC)
        g = Image.new("RGBA", (W2, LT_H), (0, 0, 0, 0))
        g.putdata([(0, 0, 0, a) for a in m.getdata()])
        _CACHE["lt"] = g
    return _CACHE["lt"]


# --------------------------------------------------------------------- #
# barra de progresso (somente no 1:1)
# --------------------------------------------------------------------- #
def barra_progresso(base, p):
    d = ImageDraw.Draw(base)
    y0 = H1 - BARRA_H
    d.rectangle([0, y0, W1 - 1, H1 - 1], fill=E.GRID + (255,))
    x = int(round(W1 * _lim(p, 0.0, 1.0)))
    if x > 0:
        d.rectangle([0, y0, x - 1, H1 - 1], fill=E.TEAL + (255,))


# --------------------------------------------------------------------- #
# moldura 1:1 (somente sobre as capturas de UI)
# --------------------------------------------------------------------- #
def _cantos(d, x0, y0, x1, y1, cor, lado=26, lw=2):
    """Marcas de corte nos quatro cantos da janela — estetica de instrumento."""
    c = cor + (255,)
    d.rectangle([x0, y0, x0 + lado, y0 + lw - 1], fill=c)
    d.rectangle([x0, y0, x0 + lw - 1, y0 + lado], fill=c)
    d.rectangle([x1 - lado, y0, x1, y0 + lw - 1], fill=c)
    d.rectangle([x1 - lw + 1, y0, x1, y0 + lado], fill=c)
    d.rectangle([x0, y1 - lw + 1, x0 + lado, y1], fill=c)
    d.rectangle([x0, y1 - lado, x0 + lw - 1, y1], fill=c)
    d.rectangle([x1 - lado, y1 - lw + 1, x1, y1], fill=c)
    d.rectangle([x1 - lw + 1, y1 - lado, x1, y1], fill=c)


def moldura_1x1(base, t, a_leg=1.0, dy_leg=0.0):
    """Faixas + janela do formato 1:1.

    A estrutura entra em CORTE SECO (o roteiro pede corte nos pontos de
    impacto); ``a_leg``/``dy_leg`` animam apenas o bloco de legenda inferior
    na troca de sub-tomada dentro da mesma cena.
    """
    d = ImageDraw.Draw(base)

    # faixa superior: filete teal + titulo da cena + tag + passos da cena
    d.rectangle([MARG, 84, MARG + 3, 127], fill=E.TEAL + (255,))
    E.texto(base, E.Trecho(t["titulo"], E.sg(44, 600), E.FG), MARG + 28, 124)
    E.texto(base, E.Trecho(t["tag"], E.jb(20, 500), E.FAINT, tracking=3.4),
            W1 - MARG, 100, "rb")
    k, tot = t["passo"]
    lp, gap = 28, 12
    for i in range(tot):
        x = (W1 - MARG) - (tot - i) * (lp + gap) + gap
        cor = E.TEAL if (i + 1) == k else E.GRID2
        d.rectangle([x, 118, x + lp - 1, 121], fill=cor + (255,))

    # borda da janela de midia (#18181b, 2 px) + marcas de canto
    g = E.GRID + (255,)
    d.rectangle([0, JAN_Y0 - 2, W1 - 1, JAN_Y0 - 1], fill=g)
    d.rectangle([0, JAN_Y1, W1 - 1, JAN_Y1 + 1], fill=g)
    d.rectangle([0, JAN_Y0 - 2, 1, JAN_Y1 + 1], fill=g)
    d.rectangle([W1 - 2, JAN_Y0 - 2, W1 - 1, JAN_Y1 + 1], fill=g)
    _cantos(d, 0, JAN_Y0 - 2, W1 - 1, JAN_Y1 + 1, E.GRID2)

    # faixa inferior: legenda tecnica (mono 26) + origem do que esta na tela
    larg = W1 - 2 * MARG
    tam = cabe(t["legenda"], "jb", 26, 17, larg, 400)
    E.texto(base, E.Trecho(t["legenda"], E.jb(tam, 400), E.FG),
            MARG, 892 + dy_leg, "lb", a_leg)
    tam2 = cabe(t["fonte"], "jb", 20, 14, larg, 300)
    E.texto(base, E.Trecho(t["fonte"], E.jb(tam2, 300), E.FAINT),
            MARG, 936 + dy_leg, "lb", a_leg)


# --------------------------------------------------------------------- #
# lower third 16:9
# --------------------------------------------------------------------- #
def lower_third(base, t, a=1.0, dy=0.0):
    if a <= 0.004:
        return
    base.alpha_composite(E._com_alpha(grad_lower_third(), a), (0, H2 - LT_H))

    lay = Image.new("RGBA", (W2, H2), (0, 0, 0, 0))
    ImageDraw.Draw(lay).rectangle(
        [48, int(round(918 + dy)), 51, int(round(1040 + dy))],
        fill=E.TEAL + (255,))
    base.alpha_composite(E._com_alpha(lay, a))

    E.texto(base, E.Trecho(t["titulo"], E.sg(40, 600), E.FG),
            76, 952 + dy, "lb", a)
    tam = cabe(t["legenda"], "jb", 24, 16, 1120, 400)
    E.texto(base, E.Trecho(t["legenda"], E.jb(tam, 400), E.MUTED),
            76, 1000 + dy, "lb", a)
    tam2 = cabe(t["fonte"], "jb", 18, 13, 1120, 300)
    E.texto(base, E.Trecho(t["fonte"], E.jb(tam2, 300), E.FAINT),
            76, 1036 + dy, "lb", a)


# --------------------------------------------------------------------- #
# wipe teal de 300 ms (saida de S2)
# --------------------------------------------------------------------- #
def _barra_wipe(base, x_borda, larg=22, rastro=110):
    """Barra teal com rastro luminoso na borda de varredura."""
    w, h = base.size
    lay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    x0 = _lim(x_borda - larg - rastro, 0, w)
    x1 = _lim(x_borda - larg, 0, w)
    if x1 > x0:
        tira = Image.new("RGBA", (64, 1), (0, 0, 0, 0))
        tp = tira.load()
        for i in range(64):
            tp[i, 0] = E.TEAL + (int(round(255 * 0.34 * (i / 63.0) ** 2.2)),)
        lay.alpha_composite(tira.resize((x1 - x0, h), Image.BICUBIC), (x0, 0))
    a = _lim(x_borda - larg, 0, w)
    b = _lim(x_borda, 0, w)
    if b > a:
        ImageDraw.Draw(lay).rectangle([a, 0, b - 1, h - 1],
                                      fill=E.TEAL + (255,))
    base.alpha_composite(lay)


def wipe_1x1(k, s2_png, s3a_f0):
    """Quadro opaco ``k`` (0..8) do wipe teal na saida de S2 — formato 1:1."""
    q = Image.open(s2_png).convert("RGBA")

    novo = Image.new("RGBA", (W1, H1), E.BG + (255,))
    novo.paste(s3a_f0.resize((W1, JAN_H), Image.LANCZOS), (0, JAN_Y0))
    moldura_1x1(novo, TOMADAS[IDX_S3A])

    borda = int(round((W1 + 80) * (k + 1) / Q_WIPE_N))
    corte = min(borda, W1)
    if corte > 0:
        q.paste(novo.crop((0, 0, corte, H1)), (0, 0))
    _barra_wipe(q, borda)
    return q


def wipe_16x9(k, s2_png, s3a_f0):
    q = Image.new("RGBA", (W2, H2), E.BG + (255,))
    q.paste(Image.open(s2_png).convert("RGBA"), (CART_X, 0))

    novo = s3a_f0.copy()
    lower_third(novo, TOMADAS[IDX_S3A])

    borda = int(round((W2 + 120) * (k + 1) / Q_WIPE_N))
    corte = min(borda, W2)
    if corte > 0:
        q.paste(novo.crop((0, 0, corte, H2)), (0, 0))
    _barra_wipe(q, borda)
    return q


# --------------------------------------------------------------------- #
# geracao
# --------------------------------------------------------------------- #
#: permite regerar apenas um dos formatos (ex.: PORO3D_FMTS=16x9)
FMTS = set(os.environ.get("PORO3D_FMTS", "1x1,16x9").split(","))


def gerar():
    os.makedirs(OUT1, exist_ok=True)
    os.makedirs(OUT2, exist_ok=True)

    s3a_f0 = Image.open(os.path.join(SRC, "s3a_f0.png")).convert("RGBA")
    s2_pngs = [os.path.join(SRC, "s2_%03d.png" % (141 + k))
               for k in range(Q_WIPE_N)]

    for j, t in enumerate(TOMADAS):
        g0 = INI[j]
        ui = t["kind"] == "ui"
        ent1 = t.get("entrada", 8)          # quadros de entrada da legenda 1:1
        ent2 = t.get("entrada", 10)         # idem no lower third 16:9
        for i in range(t["n"]):
            g = g0 + i
            no_wipe = Q_WIPE0 <= g < Q_WIPE0 + Q_WIPE_N

            # ------------------------ 1:1 ------------------------
            q1 = None
            if "1x1" not in FMTS:
                pass
            elif no_wipe:
                q1 = wipe_1x1(g - Q_WIPE0, s2_pngs[g - Q_WIPE0], s3a_f0)
            else:
                q1 = Image.new("RGBA", (W1, H1), (0, 0, 0, 0))
                if ui:
                    a = E.out_cubic(_lim((i + 1) / ent1, 0, 1)) if ent1 else 1.0
                    moldura_1x1(q1, t, a, 12.0 * (1.0 - a))
            if q1 is not None:
                barra_progresso(q1, (g + 1) / TOTAL)

            # ------------------------ 16:9 -----------------------
            q2 = None
            if "16x9" not in FMTS:
                pass
            elif no_wipe:
                q2 = wipe_16x9(g - Q_WIPE0, s2_pngs[g - Q_WIPE0], s3a_f0)
            else:
                q2 = Image.new("RGBA", (W2, H2), (0, 0, 0, 0))
                if ui:
                    a = E.out_cubic(_lim((i + 1) / ent2, 0, 1)) if ent2 else 1.0
                    lower_third(q2, t, a, 16.0 * (1.0 - a))

            # ----------------- fade to black final ----------------
            if g >= Q_FADE0:
                a = E.in_cubic((g - Q_FADE0 + 1) / float(Q_FADE_N))
                if q1 is not None:
                    E.escurecer(q1, a)
                if q2 is not None:
                    E.escurecer(q2, a)

            if q1 is not None:
                q1.save(os.path.join(OUT1, "q_%05d.png" % (g + 1)),
                        compress_level=6)
            if q2 is not None:
                q2.save(os.path.join(OUT2, "q_%05d.png" % (g + 1)),
                        compress_level=6)
        print("  %-22s %4d quadros  (global %4d..%4d)"
              % (t["id"], t["n"], g0 + 1, g0 + t["n"]), flush=True)

    print("TOTAL %d quadros = %.3f s" % (TOTAL, TOTAL / float(FPS)))


if __name__ == "__main__":
    print("wipe: quadros globais %d..%d | fade: %d..%d | total: %d (%.3f s)"
          % (Q_WIPE0 + 1, Q_WIPE0 + Q_WIPE_N, Q_FADE0 + 1, TOTAL, TOTAL,
             TOTAL / float(FPS)), flush=True)
    gerar()
