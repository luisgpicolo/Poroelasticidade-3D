# -*- coding: utf-8 -*-
"""Blocos de montagem das apresentacoes de defesa dos dois TCCs.

As apresentacoes seguem a mesma logica dos documentos: nao sao editadas a mao,
sao geradas por script a partir do template oficial. Assim uma correcao no
numero de um resultado se propaga por regeracao, e nao por garimpo em caixa de
texto.

Template: tcc/templates/Template_Apresentacao.pptx (copia do oficial
"Template Apresentacao (251, 252).pptx"). Dele vem o fundo, a faixa de rodape
com o logo do MBA, a numeracao de paginas e as fontes. Nada disso e
reimplementado aqui — os slides nascem dos layouts do proprio template.

Geometria util, medida no mestre:
    faixa de rodape comeca em y = 6,79"; o logo ocupa x = 0,20..0,99
    titulo do layout:  x = 0,59  y = 0,59  largura 11,75
    area de conteudo:  x = 0,59  y = 1,45 .. 6,55  (5,10" de altura)

Tipografia: Arial em tudo, a mesma dos dois TCCs. O tema do template declara
Aptos, que nao existe em instalacoes mais antigas do Office nem no LibreOffice
usado para conferir — texto em Aptos apareceria com metrica trocada e poderia
transbordar sem que a revisao percebesse.
"""
import copy
import os

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

TCC = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(TCC)
ASSETS = os.path.join(REPO, "tcc-assets")
RENDERS = os.path.join(ASSETS, "renders")
TEMPLATE = os.path.join(TCC, "templates", "Template_Apresentacao.pptx")

# Paleta. O escuro e o claro sao os do proprio tema (dk1/lt1); o amarelo e a
# cor institucional do MBA (accent1). O verde-azulado escuro e a unica adicao:
# vem da identidade da plataforma Poro3D e serve para destacar numero medido.
# Evita-se deliberadamente a familia indigo/violeta, banida no projeto.
ESCURO = RGBColor(0x23, 0x23, 0x22)
MUDO = RGBColor(0x6B, 0x6B, 0x68)
ACENTO = RGBColor(0x0F, 0x76, 0x6E)
AMARELO = RGBColor(0xFE, 0xC9, 0x00)
CLARO = RGBColor(0xFD, 0xFD, 0xFB)

FONTE = "Arial"

# Coordenadas em polegadas.
MARGEM_X = 0.59
LARGURA = 11.75
TOPO_TITULO = 0.55
TOPO_CONTEUDO = 1.45
FUNDO_CONTEUDO = 6.55
ALTURA_CONTEUDO = FUNDO_CONTEUDO - TOPO_CONTEUDO

LAYOUT_TITULO = 0
LAYOUT_CONTEUDO = 1
LAYOUT_SECAO = 2
LAYOUT_BRANCO = 4


def abrir():
    """Abre o template sem mexer nos slides de amostra.

    O template traz tres: rosto, um de conteudo vazio e o de encerramento. O
    rosto e o encerramento sao aproveitados (o primeiro tem o logo grande e o
    fio vertical; o ultimo, o "Obrigado(a)!"). O do meio sai apenas no fim, em
    `encerramento()`.

    A ordem importa. O python-pptx batiza cada parte nova pela CONTAGEM de
    partes existentes, nao pela primeira lacuna: remover o slide 2 antes de
    acrescentar faria a terceira adicao pedir o nome `slide3.xml`, que ainda
    esta ocupado pelo slide de encerramento, e o pacote sairia com duas partes
    de mesmo nome. Acrescentar primeiro e remover depois evita a colisao.
    """
    return Presentation(TEMPLATE)


def _remover_slide(prs, indice):
    ids = prs.slides._sldIdLst
    alvo = list(ids)[indice]
    rid = alvo.get(
        "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
    )
    prs.part.drop_rel(rid)
    ids.remove(alvo)


def mover_para_o_fim(prs, indice):
    """Empurra um slide para a ultima posicao.

    O python-pptx so sabe acrescentar no fim, entao o slide de encerramento,
    que vem do template, precisa ser reposicionado depois que o conteudo entra.
    """
    ids = prs.slides._sldIdLst
    alvo = list(ids)[indice]
    ids.remove(alvo)
    ids.append(alvo)


def _texto(slide, x, y, w, h, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP):
    cx = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = cx.text_frame
    tf.word_wrap = True
    tf.margin_left = 0
    tf.margin_right = 0
    tf.margin_top = 0
    tf.margin_bottom = 0
    tf.vertical_anchor = anchor
    p = tf.paragraphs[0]
    p.alignment = align
    return cx, tf


def _run(par, texto, tam, negrito=False, cor=ESCURO, italico=False, fonte=FONTE):
    r = par.add_run()
    r.text = texto
    r.font.name = fonte
    r.font.size = Pt(tam)
    r.font.bold = negrito
    r.font.italic = italico
    r.font.color.rgb = cor
    return r


def capa(prs, titulo, aluno, orientador):
    """Preenche o slide de rosto do template, preservando a formatacao.

    Escreve em `run.text`, e nao em `text_frame.text`: atribuir ao text_frame
    colapsaria os paragrafos num unico run sem estilo, levando embora o corpo
    20 pt em negrito do titulo e o 14 pt dos nomes.
    """
    s = prs.slides[0]
    caixa = next(sh for sh in s.shapes if sh.has_text_frame and "Título do Trabalho" in sh.text_frame.text)
    pars = caixa.text_frame.paragraphs
    pars[0].runs[0].text = titulo
    pars[2].runs[0].text = aluno
    pars[3].runs[0].text = orientador
    return s


def _novo(prs, layout=LAYOUT_BRANCO):
    lay = prs.slide_layouts[layout]
    s = prs.slides.add_slide(lay)
    _numerar(s, lay)
    return s


def _numerar(slide, layout):
    """Clona o marcador de numero de pagina do layout para o slide.

    O `add_slide` do python-pptx copia os placeholders de conteudo do layout,
    mas ignora de proposito os de data, rodape e numero de slide. Sem esta
    copia a apresentacao sai inteira sem numeracao — e numa defesa a banca
    precisa poder dizer "volte ao slide 12".
    """
    origem = next(
        (p for p in layout.placeholders if p.placeholder_format.idx == 4), None
    )
    if origem is None:
        return
    slide.shapes._spTree.append(copy.deepcopy(origem._element))


def titulo_de(slide, texto, tam=26):
    cx, tf = _texto(slide, MARGEM_X, TOPO_TITULO, LARGURA, 0.85)
    _run(tf.paragraphs[0], texto, tam, negrito=True)
    return cx


def rodape_fonte(slide, texto):
    """Linha de procedencia, no rodape da area de conteudo.

    Toda figura de dado real carrega a sua: e a mesma exigencia das normas do
    TCC, e numa defesa serve para a banca saber de onde veio o numero. A 10 pt
    ela nao compete com o conteudo, mas ainda e legivel por quem se aproxima —
    a 9 pt da primeira versao virava enfeite.
    """
    cx, tf = _texto(slide, MARGEM_X, FUNDO_CONTEUDO + 0.02, LARGURA, 0.24)
    _run(tf.paragraphs[0], texto, 10, cor=MUDO)
    return cx


def secao(prs, numero, titulo, subtitulo=""):
    """Slide divisor: numero grande em amarelo institucional e o nome da parte."""
    s = _novo(prs)
    cx, tf = _texto(s, MARGEM_X, 2.30, 3.0, 2.2)
    _run(tf.paragraphs[0], numero, 120, negrito=True, cor=AMARELO)

    cx2, tf2 = _texto(s, MARGEM_X + 2.6, 2.75, LARGURA - 2.6, 1.6)
    _run(tf2.paragraphs[0], titulo, 34, negrito=True)
    if subtitulo:
        p = tf2.add_paragraph()
        p.space_before = Pt(10)
        _run(p, subtitulo, 16, cor=MUDO)
    return s


def figura(prs, titulo, caminho, legenda=None, fonte=None, altura_max=None):
    """Slide dominado por uma figura, centralizada e escalada sem deformar."""
    s = _novo(prs)
    titulo_de(s, titulo)

    # Num slide 16:9, uma figura 4:3 e limitada pela altura, e cada decimo de
    # polegada recuperado no topo vira largura. Por isso o slide de figura sobe
    # o inicio do conteudo e desce o fim: e o que separa um grafico que ocupa
    # metade da tela de um que ocupa dois tercos.
    topo = TOPO_CONTEUDO - 0.18
    # Quando ha linha de fonte, a area da figura tem de parar ACIMA dela: a
    # linha e desenhada em FUNDO_CONTEUDO + 0,02, e deixar a figura descer ate
    # FUNDO_CONTEUDO + 0,10 empurrava legenda e fonte para a mesma faixa, com
    # cinco pontos entre uma e outra.
    fundo = (FUNDO_CONTEUDO - 0.06) if fonte else (FUNDO_CONTEUDO + 0.10)
    reservado = 0.46 if legenda else 0.0
    disponivel = (fundo - topo) - reservado
    if altura_max:
        disponivel = min(disponivel, altura_max)

    with Image.open(caminho) as im:
        lp, ap = im.size
    proporcao = ap / lp
    larg = LARGURA
    alt = larg * proporcao
    if alt > disponivel:
        alt = disponivel
        larg = alt / proporcao
    # Centro da COLUNA DE TEXTO, nao do slide. Tudo no deck vive nessa coluna
    # — titulo, corpo, tabelas, fios de tabela, linha de fonte —, inclusive a
    # legenda logo abaixo. Centrar a figura no eixo do slide a deslocava 15 pt
    # a direita da propria legenda, e o desalinhamento aparecia mais do que a
    # assimetria de 0,2" que ele pretendia corrigir.
    x = MARGEM_X + (LARGURA - larg) / 2
    y = topo + (disponivel - alt) / 2
    s.shapes.add_picture(caminho, Inches(x), Inches(y), Inches(larg), Inches(alt))

    if legenda:
        cx, tf = _texto(s, MARGEM_X, topo + disponivel + 0.14, LARGURA, 0.32,
                        align=PP_ALIGN.CENTER)
        _run(tf.paragraphs[0], legenda, 12, cor=MUDO)
    if fonte:
        rodape_fonte(s, fonte)
    return s


def figura_com_texto(prs, titulo, caminho, itens, fonte=None, largura_fig=6.9):
    """Figura mais leitura ao lado — ou embaixo, quando a figura e larga.

    Uma figura de tres paineis lado a lado tem proporcao perto de 3:1. Metida
    numa coluna de 6,9", ela fica com 2,1" de altura e os rotulos internos
    encolhem ao ponto de ninguem ler de longe, enquanto sobra uma faixa vazia
    embaixo. Nesses casos a figura ocupa a largura inteira e a leitura desce
    para uma linha de colunas sob ela.
    """
    with Image.open(caminho) as im:
        lp, ap = im.size
    proporcao = ap / lp

    if proporcao < 0.42:
        return _figura_larga_com_texto(prs, titulo, caminho, itens, fonte, proporcao)

    s = _novo(prs)
    titulo_de(s, titulo)
    larg = largura_fig
    alt = larg * proporcao
    if alt > ALTURA_CONTEUDO:
        alt = ALTURA_CONTEUDO
        larg = alt / proporcao
    y = TOPO_CONTEUDO + (ALTURA_CONTEUDO - alt) / 2
    s.shapes.add_picture(caminho, Inches(MARGEM_X), Inches(y), Inches(larg), Inches(alt))

    x_txt = MARGEM_X + largura_fig + 0.5
    w_txt = LARGURA - largura_fig - 0.5
    cx, tf = _texto(s, x_txt, TOPO_CONTEUDO, w_txt, ALTURA_CONTEUDO,
                    anchor=MSO_ANCHOR.MIDDLE)
    for i, item in enumerate(itens):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        if i:
            p.space_before = Pt(14)
        if isinstance(item, tuple):
            _run(p, item[0], 15, negrito=True, cor=ACENTO)
            _run(p, "  " + item[1], 15)
        else:
            _run(p, item, 15)
    if fonte:
        rodape_fonte(s, fonte)
    return s


def _figura_larga_com_texto(prs, titulo, caminho, itens, fonte, proporcao):
    """Figura larga em cima, ocupando a tela inteira; leitura em colunas embaixo."""
    s = _novo(prs)
    titulo_de(s, titulo)

    topo = TOPO_CONTEUDO - 0.18
    larg = LARGURA
    alt = larg * proporcao
    # Reserva para a linha de leitura. Sobe para 1,45" porque a 1,30" a coluna
    # mais longa descia ate encostar na linha de fonte: sem sobreposicao, por
    # estarem em faixas horizontais diferentes, mas de longe as duas linhas
    # pareciam uma so.
    reserva = 1.45
    limite = (FUNDO_CONTEUDO - topo) - reserva
    if alt > limite:
        alt = limite
        larg = alt / proporcao
    x = MARGEM_X + (LARGURA - larg) / 2  # mesmo eixo do texto, ver figura()
    s.shapes.add_picture(caminho, Inches(x), Inches(topo), Inches(larg), Inches(alt))

    y_txt = topo + alt + 0.22
    n = len(itens)
    folga = 0.45
    w = (LARGURA - folga * (n - 1)) / n
    for i, item in enumerate(itens):
        cx, tf = _texto(s, MARGEM_X + i * (w + folga), y_txt, w,
                        FUNDO_CONTEUDO - y_txt)
        p = tf.paragraphs[0]
        if isinstance(item, tuple):
            _run(p, item[0], 14, negrito=True, cor=ACENTO)
            _run(p, "  " + item[1], 14)
        else:
            _run(p, item, 14)
    if fonte:
        rodape_fonte(s, fonte)
    return s


def marcadores(prs, titulo, itens, tam=17):
    """Lista de leitura. Cada item pode ser texto ou (rotulo, explicacao).

    O bloco e ancorado no MEIO da area de conteudo. Ancorado no topo, uma lista
    de tres itens deixava dois tercos da tela em branco embaixo — o defeito
    mais frequente da primeira versao deste deck.
    """
    s = _novo(prs)
    titulo_de(s, titulo)
    cx, tf = _texto(s, MARGEM_X, TOPO_CONTEUDO, LARGURA, ALTURA_CONTEUDO,
                    anchor=MSO_ANCHOR.MIDDLE)
    for i, item in enumerate(itens):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        if i:
            p.space_before = Pt(18)
        if isinstance(item, tuple):
            _run(p, item[0], tam, negrito=True, cor=ACENTO)
            _run(p, "  " + item[1], tam)
        else:
            _run(p, item, tam)
    return s


_FONTE_ARIAL = "C:/Windows/Fonts/arialbd.ttf"
_medidas = {}


def _corpo_que_cabe(valores, largura_cm_pol, maximo):
    """Maior corpo, ate `maximo`, em que o valor mais longo cabe na coluna.

    Sem isto, "10-60 min" a 54 pt transborda a propria coluna e encosta no
    numero seguinte: de longe as duas colunas leem-se como uma frase so. Mede
    com a metrica real do Arial Bold, nao por contagem de caracteres, porque um
    "1" e um "m" tem larguras muito diferentes.
    """
    from PIL import ImageFont

    limite_px = largura_cm_pol * 96.0
    corpo = maximo
    while corpo > 22:
        chave = int(corpo)
        if chave not in _medidas:
            try:
                _medidas[chave] = ImageFont.truetype(
                    _FONTE_ARIAL, int(round(corpo * 96.0 / 72.0))
                )
            except OSError:
                return maximo  # sem a fonte no disco, mantem o pedido
        f = _medidas[chave]
        if max(f.getlength(v) for v in valores) <= limite_px:
            return corpo
        corpo -= 2
    return corpo


def numeros(prs, titulo, blocos, nota=None):
    """Numeros grandes lado a lado. Cada bloco e (valor, rotulo)."""
    s = _novo(prs)
    titulo_de(s, titulo)
    n = len(blocos)
    # Folga generosa entre colunas: a 54 pt, duas colunas vizinhas com menos de
    # meia polegada entre elas leem-se como uma frase so, de longe.
    folga = 0.8 if n <= 2 else 0.6
    larg = (LARGURA - folga * (n - 1)) / n
    corpo = _corpo_que_cabe([v for v, _ in blocos], larg, 54 if n <= 2 else 50)
    y = TOPO_CONTEUDO + 1.15
    for i, (valor, rotulo) in enumerate(blocos):
        x = MARGEM_X + i * (larg + folga)
        cx, tf = _texto(s, x, y, larg, 1.35, align=PP_ALIGN.LEFT)
        _run(tf.paragraphs[0], valor, corpo, negrito=True, cor=ACENTO)
        cx2, tf2 = _texto(s, x, y + 1.32, larg, 1.6, align=PP_ALIGN.LEFT)
        _run(tf2.paragraphs[0], rotulo, 15, cor=ESCURO)
    if nota:
        rodape_fonte(s, nota)
    return s


_LINHA_XML = (
    '<a:ln%s xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'w="%d" cap="flat" cmpd="sng" algn="ctr">'
    '<a:solidFill><a:srgbClr val="%s"/></a:solidFill>'
    "</a:ln%s>"
)


def _fio(cel, lado, cor_hex, pt):
    """Fio horizontal numa celula.

    O python-pptx nao expoe bordas de celula, entao o elemento vai a mao. A
    ordem dentro de `<a:tcPr>` e imposta pelo esquema — as linhas vem antes do
    preenchimento —, por isso a insercao e no inicio.
    """
    from pptx.oxml import parse_xml

    tcPr = cel._tc.get_or_add_tcPr()
    tag = qn("a:ln" + lado)
    for e in tcPr.findall(tag):
        tcPr.remove(e)
    el = parse_xml(_LINHA_XML % (lado, int(pt * 12700), cor_hex, lado))
    tcPr.insert(0, el)


def tabela(prs, titulo, cabecalho, linhas, larguras=None, fonte=None, tam=14,
           alinhar_direita=()):
    """Tabela sobria, no padrao das tabelas dos TCCs: sem grade e sem faixa
    colorida, apenas fios horizontais acima e abaixo do cabecalho e ao pe.

    O estilo herdado do tema pinta o cabecalho de amarelo cheio e alterna
    faixas creme nas linhas — legivel, porem barulhento ao lado de um grafico
    cientifico, e diferente das tabelas do documento que a banca leu.
    """
    s = _novo(prs)
    titulo_de(s, titulo)
    n_lin = len(linhas) + 1
    n_col = len(cabecalho)
    alt_linha = 0.40 if tam <= 13 else 0.46
    altura = min(ALTURA_CONTEUDO - 0.2, alt_linha * n_lin)
    # Centrada na vertical, pela mesma razao dos marcadores: uma tabela de
    # quatro linhas encostada no topo deixa 60% da tela vazia.
    y = TOPO_CONTEUDO + max(0.0, (ALTURA_CONTEUDO - altura) / 2 - 0.25)
    forma = s.shapes.add_table(n_lin, n_col, Inches(MARGEM_X), Inches(y),
                               Inches(LARGURA), Inches(altura))
    tbl = forma.table
    tbl.first_row = False
    tbl.horz_banding = False
    if larguras:
        total = sum(larguras)
        for j, w in enumerate(larguras):
            tbl.columns[j].width = Inches(LARGURA * w / total)

    cinza = "B7B7B4"
    for j, texto in enumerate(cabecalho):
        cel = tbl.cell(0, j)
        cel.fill.background()
        cel.margin_left = Inches(0.06)
        cel.margin_right = Inches(0.06)
        cel.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = cel.text_frame.paragraphs[0]
        if j in alinhar_direita:
            p.alignment = PP_ALIGN.RIGHT
        _run(p, texto, tam, negrito=True)
        _fio(cel, "T", "232322", 1.0)
        _fio(cel, "B", "232322", 0.75)

    for i, linha in enumerate(linhas, start=1):
        for j, texto in enumerate(linha):
            cel = tbl.cell(i, j)
            cel.fill.background()
            cel.margin_left = Inches(0.06)
            cel.margin_right = Inches(0.06)
            cel.vertical_anchor = MSO_ANCHOR.MIDDLE
            p = cel.text_frame.paragraphs[0]
            if j in alinhar_direita:
                p.alignment = PP_ALIGN.RIGHT
            destaque = texto.strip().startswith("✓")
            _run(p, texto, tam, cor=ACENTO if destaque else ESCURO,
                 negrito=destaque)
            if i == len(linhas):
                _fio(cel, "B", "232322", 1.0)
            else:
                _fio(cel, "B", cinza, 0.5)
    if fonte:
        rodape_fonte(s, fonte)
    return s


def nota(slide, texto):
    """Escreve a nota do apresentador.

    Fica so no modo apresentador do PowerPoint, nunca na projecao. Serve para
    ensaiar: o que dizer, e em quanto tempo.
    """
    slide.notes_slide.notes_text_frame.text = texto
    return slide


def encerramento(prs):
    """Fecha a apresentacao: tira o slide de conteudo vazio do template e leva o
    "Obrigado(a)!" para a ultima posicao.

    Chamar SO depois de todo o conteudo estar acrescentado — ver a nota sobre
    nomes de parte em `abrir()`.
    """
    _remover_slide(prs, 1)  # o de conteudo vazio que veio do template
    mover_para_o_fim(prs, 1)  # o de encerramento, agora em segundo lugar

    # "Obrigado(a)!" e a forma neutra do modelo, para servir a qualquer aluno.
    # Quem apresenta tem nome na capa; a forma dupla so denuncia que o slide
    # veio de um template e nao foi lido.
    ultimo = prs.slides[len(prs.slides) - 1]
    for sh in ultimo.shapes:
        if sh.has_text_frame and "Obrigado" in sh.text_frame.text:
            for p in sh.text_frame.paragraphs:
                for r in p.runs:
                    if "Obrigado" in r.text:
                        r.text = "Obrigado!"


def salvar(prs, caminho):
    prs.save(caminho)
    print("gerado: " + caminho + "  (%d slides)" % len(prs.slides))
