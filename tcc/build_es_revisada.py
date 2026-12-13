# -*- coding: utf-8 -*-
"""Versao Revisada do TCC de Engenharia de Software (pos-defesa, dez. 2026).

Aplica os pareceres da banca sobre
o texto depositado, que continua sendo gerado por build_es.py. Parte do template
oficial e le os numeros dos benchmarks em
resultados/reexecucao-2026-12/estatisticas.json, de modo que texto, tabela e
graficos nao divirjam. Figuras em tcc-assets/revisada/.

Uso:
    python tcc/render_es_revisada.py
    python tcc/build_es_revisada.py
"""
import copy
import datetime
import json
import os
import re
import shutil

import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt
from docx.text.paragraph import Paragraph

TEMPLATE = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "templates", "Template_TCC_PT.docx"
)
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "tcc", "TCC_Engenharia_de_Software_Revisada.docx")
ASSETS = os.path.join(REPO, "tcc-assets")
REV = os.path.join(ASSETS, "revisada")
BENCH = os.path.join(REPO, "resultados", "reexecucao-2026-12")

JUST = WD_ALIGN_PARAGRAPH.JUSTIFY
LEFT = WD_ALIGN_PARAGRAPH.LEFT
CENTER = WD_ALIGN_PARAGRAPH.CENTER
RIGHT = WD_ALIGN_PARAGRAPH.RIGHT

# Dados do orientador (Manual p. 40-41: titulacao, instituicao e "E-mail:")
ORIENTADOR_NOME = "Eduardo Mendes"
ORIENTADOR_TITULACAO = "Doutor"
ORIENTADOR_INSTITUICAO = "MBA em Engenharia de Software USP/Esalq"
ORIENTADOR_EMAIL = os.environ.get("ORIENTADOR_EMAIL", "")

# ---------------------------------------------------------------------------
# 1. Copia fresca do template
# ---------------------------------------------------------------------------
shutil.copyfile(TEMPLATE, OUT)
doc = docx.Document(OUT)


def delete_paragraph(p):
    p._element.getparent().remove(p._element)


def clear_runs(p):
    for r in list(p.runs):
        r._element.getparent().remove(r._element)


def fmt(p, align=JUST, fi=None, ls=1.5, before=0.0, after=0.0):
    pf = p.paragraph_format
    pf.alignment = align
    pf.first_line_indent = fi
    pf.line_spacing = ls
    pf.space_before = Pt(before)
    pf.space_after = Pt(after)
    return p


# ---------------------------------------------------------------------------
# 1b. Numeros da reexecucao dos benchmarks (media e desvio das repeticoes)
# ---------------------------------------------------------------------------
with open(os.path.join(BENCH, "estatisticas.json"), encoding="utf-8") as fh:
    ST = json.load(fh)
TZ, MD, CR = ST["terzaghi"], ST["mandel"], ST["cryer"]
EXT = {3: "três", 4: "quatro", 5: "cinco"}
N_EXT = EXT[ST["n"]]


def vg(x, casas):
    s = f"{x:,.{casas}f}"
    return s.replace(",", "@").replace(".", ",").replace("@", ".")


def p(ag):
    """Erro medio em porcentagem, duas casas."""
    return vg(100 * ag["media"], 2)


def en(ag):
    return f"{100 * ag['media']:.2f}"


EN_N = {3: "three", 4: "four", 5: "five"}


def d1(x):
    return vg(x, 1)


def d3(x):
    return vg(x, 3)


def tempo(d):
    return f"{vg(d['tempo_s']['media'], 1)} ± {vg(d['tempo_s']['dp'], 1)}"


with open(os.path.join(BENCH, "complementos.json"), encoding="utf-8") as fh:
    CP = json.load(fh)
MD_PICO, MD_PICO_A = CP["mandel_pico"], CP["mandel_pico_exato"]
CR_PICO, CR_PICO_A = CP["cryer_pico"], CP["cryer_pico_exato"]
TMAX = max(d["tempo_s"]["media"] for d in MD + CR)
GDL_TZ = [9 * (2 * n + 1) * 3 + 4 * (n + 1) for n in (4, 8, 16, 32)]
LINHAS_BENCH = [["Terzaghi (1D)", "1 × 1 × %d" % d["malha"][2], vg(g, 0),
                 p(d["l2_aggregate"]), tempo(d)] for d, g in zip(TZ, GDL_TZ)]
LINHAS_BENCH += [["Mandel (2D)", "%d × %d × %d" % tuple(d["malha"]), vg(d["ndofs"], 0),
                  p(d["l2_aggregate"]), tempo(d)] for d in MD]
LINHAS_BENCH += [["Cryer (3D)", f"R/{round(0.5 / d['malha'])}", vg(d["ndofs"], 0),
                  p(d["l2_center"]), tempo(d)] for d in CR]
# larguras das figuras (cm)
W_P1, W_P2, W_P3, W_P4, W_P5 = 15.6, 15.6, 15.6, 15.6, 12.0
W_F6, W_F7, W_F8, W_F9, W_F10 = 12.0, 15.6, 12.0, 12.5, 12.5

# ---------------------------------------------------------------------------
# 2. Cabecalho: preenche curso/ano preservando o logo (unico texto alterado).
#    Separador: hifen, como diz o texto do Manual (p. 40: "separado por um
#    hifen (-)"); o anexo e o template usam meia-risca, mas a regra escrita
#    prevalece e atende a exigencia de nao usar tracos de pausa.
# ---------------------------------------------------------------------------
HEADER_TXT = ("Trabalho de Conclusão de Curso apresentado para obtenção do "
              "título de especialista em Engenharia de Software - 2026 ")
hp = doc.sections[0].header.paragraphs[0]
placed = False
for r in hp.runs:
    has_drawing = (r._element.findall(".//" + qn("w:drawing"))
                   or r._element.findall(".//" + qn("w:pict")))
    if has_drawing:
        continue
    if not placed:
        r.text = HEADER_TXT
        placed = True
    else:
        r.text = ""
assert placed, "cabecalho: nenhum run de texto encontrado"

# ---------------------------------------------------------------------------
# 3. Folha de rosto (titulo em caixa de sentenca: Manual p. 40-41)
# ---------------------------------------------------------------------------
TITULO = "Arquitetura hexagonal para simulador de poroelasticidade 3D com FEniCSx"
assert len(TITULO.split()) <= 15
ps = doc.paragraphs
assert ps[0].text.startswith("Título"), ps[0].text[:40]
clear_runs(ps[0])
ps[0].add_run(TITULO).bold = True

assert ps[3].text.startswith("nome completo"), ps[3].text[:40]
clear_runs(ps[3])
r = ps[3].add_run("Luís Gustavo Picolo")
r = ps[3].add_run("1")
r.font.superscript = True
ps[3].add_run("*")
ps[3].add_run("; " + ORIENTADOR_NOME)
r = ps[3].add_run("2")
r.font.superscript = True

assert ps[5].text.startswith("1*"), ps[5].text[:40]
clear_runs(ps[5])
r = ps[5].add_run("1")
r.font.size = Pt(9)
r.font.superscript = True
r = ps[5].add_run("*")
r.font.size = Pt(9)
r = ps[5].add_run(" Engenheiro de Petróleo. E-mail autor correspondente: luisgpicolo@gmail.com")
r.font.size = Pt(9)

partes_or = [x for x in (ORIENTADOR_TITULACAO, ORIENTADOR_INSTITUICAO) if x]
linha_or = ". ".join(partes_or)
if ORIENTADOR_EMAIL:
    linha_or += ". E-mail: " + ORIENTADOR_EMAIL
else:
    print("AVISO: titulacao/e-mail do orientador nao preenchidos (Manual p. 40-41)")
if not ORIENTADOR_TITULACAO:
    print("AVISO: ORIENTADOR_TITULACAO vazio")
assert not linha_or.endswith(".")
assert ps[6].text.startswith("2"), ps[6].text[:40]
clear_runs(ps[6])
r = ps[6].add_run("2")
r.font.size = Pt(9)
r.font.superscript = True
r = ps[6].add_run(" " + linha_or)
r.font.size = Pt(9)

# remove as linhas em branco de preenchimento (indices 7..25 do template)
for q in list(doc.paragraphs[7:26]):
    assert q.text.strip() == "", q.text
    delete_paragraph(q)

# quebra de pagina antes da 2a pagina (titulo + resumo)
ps = doc.paragraphs
assert ps[7].text.startswith("Título"), ps[7].text[:40]
pb = ps[7].insert_paragraph_before()
fmt(pb, align=LEFT, ls=1.0)
pb.add_run().add_break(WD_BREAK.PAGE)

# ---------------------------------------------------------------------------
# 4. Pagina do resumo
# ---------------------------------------------------------------------------
ps = doc.paragraphs
clear_runs(ps[8])
ps[8].add_run(TITULO).bold = True

assert ps[10].text.startswith("Resumo"), ps[10].text[:30]
clear_runs(ps[10])
ps[10].add_run("Resumo").bold = True

RESUMO = (
    "Prever como o subsolo responde à extração ou à injeção de fluidos exigiu conciliar "
    "simulações por elementos finitos, precisas e demoradas, com soluções analíticas, "
    "imediatas e restritas. Em códigos científicos, contudo, o modelo físico costumou ficar "
    "preso a um único motor de cálculo. Este trabalho projetou, implementou e avaliou a "
    "arquitetura hexagonal da Poro3D, uma plataforma web de poroelasticidade tridimensional, "
    "para que o motor pudesse ser trocado sem alterar o núcleo do sistema. Conduziu-se um "
    "estudo de caso único, no qual cinco critérios foram confrontados com evidências do "
    "código-fonte, dos testes, de medições de desempenho e da interface. O sistema foi "
    "dividido em quatro contextos independentes, e uma única porta atendeu a dois motores, um "
    "de elementos finitos e outro analítico. A troca de motor "
    "ocorreu apenas por configuração; nenhuma dependência cruzada foi encontrada entre os "
    f"contextos; e 313 testes foram aprovados sem a biblioteca numérica instalada. Em {N_EXT} "
    "repetições, o solver reproduziu as soluções clássicas de Terzaghi, Mandel e Cryer com "
    f"erros de {p(TZ[-1]['l2_aggregate'])}%, {p(MD[-1]['l2_aggregate'])}% e "
    f"{p(CR[-1]['l2_center'])}%, abaixo do limite de 2%. Separar a interface do cálculo consumiu "
    "menos de 0,1% do tempo de uma simulação. O desacoplamento custou complexidade adicional e maior "
    "dependência de testes de integração, mas obrigou o sistema a declarar a origem de cada "
    "resultado, benefício relevante para o software científico."
)
TITLE_EN = "Hexagonal architecture for a 3D poroelasticity simulator with FEniCSx"
ABSTRACT = (
    "Predicting how the subsurface responds to fluid extraction or injection required "
    "reconciling finite element simulations, accurate but slow, with analytical solutions, "
    "immediate but restricted. In scientific codes, however, the physical model was usually "
    "tied to a single computing engine. This work designed, implemented and evaluated the "
    "hexagonal architecture of Poro3D, a web platform for three-dimensional poroelasticity, so "
    "that the engine could be replaced without changing the system core. A single case study "
    "was conducted, in which five criteria were compared with evidence from the source code, "
    "the tests, performance measurements and the interface. The system was divided into four "
    "independent contexts, and a single domain interface was implemented by a finite element "
    "solver and by an analytical one. The engine was switched through configuration alone; no "
    "cross dependency was found between contexts; and 313 tests passed without the numerical "
    f"library installed. Over {EN_N[ST['n']]} repetitions, the solver reproduced the classical "
    f"solutions of Terzaghi, Mandel and Cryer with errors of {en(TZ[-1]['l2_aggregate'])}%, "
    f"{en(MD[-1]['l2_aggregate'])}% and {en(CR[-1]['l2_center'])}%, below the 2% limit. Task "
    "dispatch consumed less than 0.1% of the duration of a simulation. Decoupling added "
    "complexity and increased the reliance on integration tests, but it forced the system to "
    "state the origin of each result, a relevant benefit for scientific software."
)
KEYWORDS = ("ports and adapters; bounded contexts; interchangeable solvers; finite element "
            "method; research software engineering.")
assert len(ABSTRACT.split()) <= 250, len(ABSTRACT.split())
print(f"abstract: {len(ABSTRACT.split())} palavras")
n_words = len(RESUMO.split())
assert n_words <= 250, f"resumo com {n_words} palavras (max 250)"
print(f"resumo: {n_words} palavras")

assert ps[12].text.startswith("O resumo é"), ps[12].text[:30]
clear_runs(ps[12])
fmt(ps[12], align=JUST, fi=None, ls=1.0)
ps[12].add_run(RESUMO)

PALAVRAS_CHAVE = ("portas e adaptadores; contextos delimitados; solvers "
                  "intercambiáveis; método dos elementos finitos; "
                  "engenharia de software de pesquisa.")
assert ps[13].text.startswith("Palavras-chave"), ps[13].text[:30]
clear_runs(ps[13])
fmt(ps[13], align=JUST, fi=None, ls=1.0)
ps[13].add_run("Palavras-chave: ").bold = True
ps[13].add_run(PALAVRAS_CHAVE)

# ---------------------------------------------------------------------------
# 5. Remove bloco de titulo em ingles/instrucoes e TUDO apos o heading
#    'Introdução'; o conteudo e reconstruido programaticamente
# ---------------------------------------------------------------------------
ps = doc.paragraphs
intro_idx = next(i for i, q in enumerate(ps) if q.text.strip() == "Introdução")
for q in list(ps[14:intro_idx - 1]):
    delete_paragraph(q)
ref_intro = ps[intro_idx - 1]


def antes(texto, align=JUST, bold=False, quebra=False, prefixo=None):
    q = ref_intro.insert_paragraph_before()
    fmt(q, align=align, fi=None, ls=1.0)
    if quebra:
        q.paragraph_format.page_break_before = True
    if prefixo:
        q.add_run(prefixo).bold = True
    q.add_run(texto).bold = bold
    return q


antes("", align=LEFT)
antes("", align=LEFT)
antes(TITLE_EN, align=CENTER, bold=True)
antes("", align=LEFT)
antes("Abstract", align=LEFT, bold=True)
antes("", align=LEFT)
antes(ABSTRACT)
antes(KEYWORDS, prefixo="Keywords: ")
ps = doc.paragraphs
intro_idx = next(i for i, q in enumerate(ps) if q.text.strip() == "Introdução")
fmt(ps[intro_idx - 1], align=LEFT, ls=1.0)
fmt(ps[intro_idx], align=LEFT, fi=None, ls=1.5)
ps[intro_idx].paragraph_format.keep_with_next = True
for q in list(ps[intro_idx + 1:]):
    delete_paragraph(q)
for t in list(doc.tables):
    t._element.getparent().remove(t._element)

# ---------------------------------------------------------------------------
# 6. Helpers de conteudo
# ---------------------------------------------------------------------------
FIG = {"n": 0}
TAB = {"n": 0}


def _last_block():
    for el in reversed(doc.element.body):
        if el.tag != qn("w:sectPr"):
            return el
    return None


def _is_blank(el):
    return (el is not None and el.tag == qn("w:p")
            and not "".join(el.itertext()).strip()
            and not el.findall(".//" + qn("w:drawing"))
            and not el.findall(".//" + qn("w:br")))


def blank(ls=1.5, keep=False):
    """Linha em branco unica entre blocos: se o bloco anterior ja e uma
    linha em branco, reaproveita-a (com o maior espacamento) em vez de
    empilhar duas."""
    last = _last_block()
    if _is_blank(last):
        p = Paragraph(last, doc._body)
        if (p.paragraph_format.line_spacing or 1.0) < ls:
            p.paragraph_format.line_spacing = ls
    else:
        p = doc.add_paragraph()
        fmt(p, align=LEFT, fi=None, ls=ls)
    if keep:
        p.paragraph_format.keep_with_next = True
    return p


def heading(text, page_break=False):
    blank()
    p = doc.add_paragraph()
    fmt(p, align=LEFT, fi=None, ls=1.5)
    p.paragraph_format.keep_with_next = True
    if page_break:
        p.paragraph_format.page_break_before = True
    p.add_run(text).bold = True
    blank(keep=True)
    return p


def subheading(text):
    blank()
    p = doc.add_paragraph()
    fmt(p, align=LEFT, fi=Cm(1.25), ls=1.5)
    p.paragraph_format.keep_with_next = True
    p.add_run(text).bold = True
    blank(keep=True)
    return p


def body(text):
    p = doc.add_paragraph()
    fmt(p, align=JUST, fi=Cm(1.25), ls=1.5)
    p.add_run(text)
    return p


FONTE_MET = "Dados originais da pesquisa"
FONTE_RES = "Resultados originais da pesquisa"


def figure(path, width_cm, caption, fonte=FONTE_RES):
    FIG["n"] += 1
    assert os.path.isfile(path), path
    blank(ls=1.0)
    p = doc.add_paragraph()
    fmt(p, align=CENTER, fi=None, ls=1.0)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(path, width=Cm(width_cm))
    c = doc.add_paragraph()
    fmt(c, align=JUST, fi=None, ls=1.0)
    c.paragraph_format.keep_with_next = True
    c.add_run(f"Figura {FIG['n']}. {caption}")
    f = doc.add_paragraph()
    fmt(f, align=JUST, fi=None, ls=1.0)
    f.add_run(f"Fonte: {fonte}")
    blank(ls=1.0)
    return FIG["n"]


def _set_cell_border_bottom(cell, sz="8"):
    tcPr = cell._tc.get_or_add_tcPr()
    borders = OxmlElement("w:tcBorders")
    bottom = OxmlElement("w:bottom")
    bottom.set(qn("w:val"), "single")
    bottom.set(qn("w:sz"), sz)
    bottom.set(qn("w:space"), "0")
    bottom.set(qn("w:color"), "000000")
    borders.append(bottom)
    tcPr.append(borders)


def table(title, headers, rows, widths_cm, aligns, fonte=FONTE_RES,
          nota=None, label=None, font_pt=11, keep_together=True):
    """Tabela no padrao USP/Esalq (Manual, Tab. 9): titulo acima, Arial 11,
    bordas apenas no topo, sob o cabecalho e no fim; primeira coluna a
    esquerda, cabecalhos das demais centralizados, texto justificado e
    numeros a direita; Fonte e Nota abaixo, sem ponto final.

    aligns: por coluna, 'l' (esquerda), 'j' (justificado), 'c' ou 'r'.
    """
    if label is None:
        TAB["n"] += 1
        label = f"Tabela {TAB['n']}"
    blank(ls=1.0)
    tp = doc.add_paragraph()
    fmt(tp, align=JUST, fi=None, ls=1.0)
    tp.paragraph_format.keep_with_next = True
    tp.add_run(f"{label}. {title}")

    t = doc.add_table(rows=len(rows) + 1, cols=len(headers))
    t.alignment = 1  # center
    t.autofit = False
    tblPr = t._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge, val in (("top", "single"), ("left", "nil"), ("bottom", "single"),
                      ("right", "nil"), ("insideH", "nil"), ("insideV", "nil")):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), val)
        if val == "single":
            el.set(qn("w:sz"), "8")
            el.set(qn("w:space"), "0")
            el.set(qn("w:color"), "000000")
        borders.append(el)
    tblPr.append(borders)

    amap = {"l": LEFT, "j": JUST, "c": CENTER, "r": RIGHT}
    data = [headers] + rows
    for i, row in enumerate(data):
        for j, val in enumerate(row):
            cell = t.cell(i, j)
            cell.width = Cm(widths_cm[j])
            cp = cell.paragraphs[0]
            if i == 0:
                align = LEFT if j == 0 else CENTER
            else:
                align = amap[aligns[j]]
            fmt(cp, align=align, fi=None, ls=1.0)
            r = cp.add_run(str(val))
            r.font.size = Pt(font_pt)
        # nenhuma linha se parte entre paginas
        trPr = t.rows[i]._tr.get_or_add_trPr()
        cs = OxmlElement("w:cantSplit")
        cs.set(qn("w:val"), "true")
        trPr.append(cs)
        if i == 0:
            for cell in t.rows[0].cells:
                _set_cell_border_bottom(cell)
            th = OxmlElement("w:tblHeader")
            th.set(qn("w:val"), "true")
            trPr.append(th)
    for j, w in enumerate(widths_cm):
        t.columns[j].width = Cm(w)
    if keep_together:
        for row in t.rows:
            for cell in row.cells:
                for cp in cell.paragraphs:
                    cp.paragraph_format.keep_with_next = True

    f = doc.add_paragraph()
    fmt(f, align=JUST, fi=None, ls=1.0)
    f.add_run(f"Fonte: {fonte}")
    if nota:
        f.paragraph_format.keep_with_next = True
        np_ = doc.add_paragraph()
        fmt(np_, align=JUST, fi=None, ls=1.0)
        np_.add_run(nota)
    blank(ls=1.0)
    return label


with open(os.path.join(BENCH, "sensibilidade_passo.json"), encoding="utf-8") as fh:
    SP = {(d["nz"], d["passos"]): d["l2_aggregate"] for d in json.load(fh)}
COD = {"n": 0}


def codigo(titulo, texto):
    """Listagem em fonte monoespacada, entre dois fios, como nas tabelas."""
    COD["n"] += 1
    blank(ls=1.0)
    t = doc.add_paragraph()
    fmt(t, align=JUST, fi=None, ls=1.0)
    t.paragraph_format.keep_with_next = True
    t.add_run(f"Código {COD['n']}. {titulo}")
    linhas = texto.split("\n")
    for n, linha in enumerate(linhas):
        q = doc.add_paragraph()
        fmt(q, align=LEFT, fi=None, ls=1.0)
        q.paragraph_format.keep_with_next = True
        r = q.add_run(linha.replace("  ", "\u00a0\u00a0"))
        r.font.name = "Courier New"
        r._element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:cs"), "Courier New")
        r.font.size = Pt(9)
        if n in (0, len(linhas) - 1):
            b = OxmlElement("w:pBdr")
            e = OxmlElement("w:top" if n == 0 else "w:bottom")
            for a, v in (("val", "single"), ("sz", "8"), ("space", "2"), ("color", "000000")):
                e.set(qn("w:" + a), v)
            b.append(e)
            q._element.get_or_add_pPr().insert_element_before(
                b, "w:shd", "w:tabs", "w:suppressAutoHyphens", "w:spacing", "w:ind", "w:jc", "w:rPr")
    f = doc.add_paragraph()
    fmt(f, align=JUST, fi=None, ls=1.0)
    f.add_run("Fonte: Dados originais da pesquisa")
    blank(ls=1.0)


# ---------------------------------------------------------------------------
# 7. Introducao (maximo de duas paginas; objetivo no ultimo paragrafo)
# ---------------------------------------------------------------------------
blank(keep=True)
body(
    "A extração de gás do campo de Groningen, nos Países Baixos, compactou o "
    "reservatório e foi associada a uma sequência de sismos induzidos, o que "
    "motivou restrições à produção (van Thienen-Visser e Breunese, 2015). No "
    "sentido oposto, o armazenamento geológico de dióxido de carbono depende de "
    "prever se a pressão de injeção pode comprometer a rocha que sela o "
    "reservatório (Rutqvist, 2012). Nos dois casos, a pergunta de engenharia é a "
    "mesma: o que acontece com a rocha quando a pressão do fluido muda? A teoria "
    "que a responde é a poroelasticidade, formalizada por Biot (1941), segundo a "
    "qual a deformação do sólido e o escoamento do fluido em um meio poroso "
    "saturado se influenciam mutuamente (Wang, 2000)."
)
body(
    "As consequências dessa resposta ultrapassam o laboratório. Dela dependem a segurança de quem "
    "vive sobre um campo de gás, a estabilidade de obras apoiadas em solos moles e a confiança em "
    "projetos que pretendem guardar carbono por séculos. Quem toma essas decisões raramente precisa "
    "de um único cálculo. Precisa comparar hipóteses, variar propriedades incertas da rocha e "
    "explicar o resultado a pessoas que não são especialistas em simulação."
)
body(
    "As ferramentas disponíveis atendem a essa necessidade apenas em parte. O Método dos Elementos "
    "Finitos [MEF], disponível em bibliotecas como o FEniCSx (Baratta et al., 2023), representa "
    "geometrias complexas com fidelidade, mas pode exigir de minutos a horas por cenário. Soluções "
    "analíticas, como a de Terzaghi (1943), respondem de imediato, porém só valem para geometrias "
    "simples. Modelos de aprendizado de máquina surgem como um meio-termo, aprendendo com "
    "simulações anteriores (Kovachki et al., 2023). Nenhuma alternativa dispensa as demais: explorar "
    "hipóteses pede rapidez, e sustentar uma decisão pede o cálculo completo."
)
body(
    "Reunir essas alternativas em uma só ferramenta é um problema de software. Códigos científicos "
    "costumam crescer em torno da biblioteca numérica escolhida no início do projeto (Logg et al., "
    "2012), e trocá-la mais tarde pode significar recomeçar. Johanson e Hasselbring (2018) atribuem "
    "parte dessa dificuldade a um distanciamento histórico entre a engenharia de software e a ciência "
    "computacional, distância que trabalhos recentes procuram reduzir (Arvanitou et al., 2021; Cohen "
    "et al., 2021)."
)
body(
    "Há, contudo, um princípio conhecido para lidar com esse tipo de situação: isolar as decisões com "
    "maior chance de mudar (Parnas, 1972). A arquitetura hexagonal o leva à fronteira do sistema, "
    "fazendo com que a tecnologia se adapte às regras do negócio, e não o contrário (Cockburn e "
    "Garrido de Paz, 2024). São menos comuns os relatos que apliquem essa ideia a um simulador "
    "tridimensional e discutam o que ela entrega e quanto custa. Essa lacuna motivou a construção da "
    "Poro3D, uma plataforma de simulação que pode ser usada no navegador, sem instalação, em "
    "<https://poroelasticidade-3d.vercel.app>."
)
body(
    "O objetivo deste trabalho foi projetar, implementar e avaliar a arquitetura hexagonal da "
    "plataforma Poro3D, de modo que o motor de cálculo pudesse ser trocado sem modificação do núcleo "
    "do sistema. Cinco critérios orientaram a avaliação: ao menos quatro partes do sistema, aqui "
    "chamadas contextos, independentes entre si; motores de cálculo numérico e analítico "
    "intercambiáveis por configuração; um módulo de análise autônomo, com seus próprios modelos; "
    "testes das regras de negócio executáveis sem a biblioteca numérica; e erro inferior a 2% frente "
    "às soluções clássicas de Terzaghi (1943), Mandel (1953) e Cryer (1963)."
)

# ---------------------------------------------------------------------------
# 8. Metodologia
# ---------------------------------------------------------------------------
SUBS = [
    "A plataforma Poro3D",
    "Arquitetura hexagonal e contextos delimitados",
    "Portas e adaptadores: motores intercambiáveis",
    "Verificação numérica",
    "Operação da plataforma",
    "Análise dos resultados e ameaças à validade",
]
heading("Metodologia")
body(
    "A pesquisa foi aplicada quanto à natureza, quantitativa quanto à abordagem, com discussão "
    "qualitativa dos resultados, e exploratória quanto aos objetivos. O delineamento foi o de estudo de "
    "caso único (Gil, 2002), adequado a fenômenos da engenharia de software que dificilmente se "
    "separam do seu contexto (Runeson e Höst, 2009): o efeito de uma arquitetura só aparece em um "
    "sistema completo. O caso foi a plataforma Poro3D, e o trabalho enquadrou-se na linha de Back-end "
    "do curso, no tema de padrões de projeto, e secundariamente em Infraestrutura e DevOps. Cada "
    "critério foi associado a uma evidência (Tabela 1), para que a conclusão dependesse de medições, e "
    "não de impressões."
)
table(
    "Critérios de avaliação, evidências coletadas e formas de verificação",
    ["Critério", "Evidência", "Forma de verificação"],
    [
        ["Contextos independentes", "Código-fonte",
         "Busca por importações cruzadas"],
        ["Motores intercambiáveis", "Testes automatizados",
         "Troca por configuração"],
        ["Análise autônoma", "Código-fonte",
         "Portas e modelos próprios"],
        ["Testes sem o FEniCSx", "Registro dos testes",
         "Execução sem serviços externos"],
        ["Erro inferior a 2%", "Saída dos benchmarks",
         "Comparação com soluções exatas"],
    ],
    widths_cm=[5.0, 4.5, 6.5], aligns=["l", "j", "j"], fonte=FONTE_MET,
)
body(
    "O código-fonte, em <https://github.com/luisgpicolo/Poroelasticidade-3D>, foi reunido aos "
    "registros das medições e às instruções para repeti-las, condição mínima para que outros "
    "pesquisadores possam reproduzir um estudo computacional (Peng, 2011). O Apêndice A apresenta os "
    "trechos centrais do código, e o Apêndice B indica onde está a evidência de cada resultado."
)
body(
    "Os dados numéricos foram gerados por simulações do próprio sistema. As "
    "geometrias de reservatório vieram de conjuntos públicos, com licença e crédito "
    "registrados em cada arquivo: Namorado, no modelo sintético UNISIM-I (Avansi e "
    "Schiozer, 2015); Johansen (Eigestad et al., 2009); Groningen (Osinga e "
    "Leeuwenburgh, 2025); Norne e Volve, campos recorrentes na literatura de "
    "reservatórios (Behl e Tyagi, 2023; Maleki et al., 2019); e formações do atlas "
    "norueguês de armazenamento de dióxido de carbono (Halland et al., 2011). Não "
    "houve participantes humanos, experimentação com animais nem risco ambiental, o "
    "que dispensou a submissão ao Comitê de Ética em Pesquisa, nos termos do art. 1º, "
    "parágrafo único, incisos II e III, da Resolução nº 510 (Conselho Nacional de "
    "Saúde [CNS], 2016)."
)

subheading("Fundamentação teórica")
body(
    "Uma esponja encharcada ajuda a entender o fenômeno simulado. Quando ela é "
    "comprimida, quem resiste no primeiro instante é a água retida nos poros, cuja "
    "pressão sobe; à medida que a água escapa, a pressão cai e o sólido passa a "
    "sustentar a carga, deformando-se. Solos e rochas saturados comportam-se do mesmo "
    "modo, em um processo chamado consolidação, ilustrado na Figura 1."
)
figure(os.path.join(REV, "P1_poro.png"), W_P1,
       "Consolidação de um meio poroso saturado: a carga é sustentada primeiro pelo "
       "fluido e, com a drenagem, transferida ao sólido", fonte=FONTE_MET)
body(
    "Esse acoplamento tem uma consequência que orientou todo o projeto. Se o sólido e "
    "o fluido dependem um do outro, as duas equações precisam ser resolvidas juntas a "
    "cada instante, o que torna caro o cálculo tridimensional. Quando a geometria se "
    "reduz a uma coluna, porém, o mesmo fenômeno admite a solução em série de Terzaghi "
    "(1943), avaliada quase sem custo. Existem, assim, duas formas legítimas de "
    "responder à mesma pergunta, com fidelidade e custo muito diferentes, e a "
    "arquitetura precisou acomodar ambas."
)
body(
    "Do lado do software, três conceitos sustentaram as decisões. O primeiro foi o ocultamento de "
    "informação, segundo o qual cada módulo deve esconder uma decisão sujeita a mudança (Parnas, "
    "1972); aqui, a decisão a esconder foi o motor de cálculo. O segundo foi o Domain-Driven Design "
    "[DDD], que divide um sistema em contextos delimitados, cada qual com modelo e vocabulário "
    "próprios (Evans, 2003). O terceiro foi a distinção entre verificar, isto é, checar se as equações "
    "foram resolvidas corretamente, e validar, isto é, checar se elas descrevem a realidade (Oberkampf "
    "e Trucano, 2002). Este trabalho limitou-se à verificação."
)

body(
    "A arquitetura hexagonal reúne os dois primeiros conceitos. Em uma organização em camadas "
    "tradicional, as regras de negócio costumam depender da infraestrutura situada abaixo "
    "delas, e qualquer troca de tecnologia sobe pelo sistema. No padrão de portas e "
    "adaptadores, essa direção se inverte: o domínio define a interface, e a infraestrutura "
    "passa a depender dele (Vernon, 2013). O termo hexagonal não se refere ao número de lados, "
    "mas à ideia de que o sistema tem várias faces equivalentes, sem um lado superior ou "
    "inferior privilegiado (Cockburn e Garrido de Paz, 2024)."
)
body(
    "Nenhuma dessas escolhas é gratuita. Bass et al. (2021) tratam a arquitetura como um "
    "conjunto de decisões que favorecem alguns atributos de qualidade à custa de outros. Neste "
    "trabalho, buscaram-se sobretudo modificabilidade, isto é, a facilidade de trocar partes, e "
    "testabilidade, a facilidade de verificá-las; em troca, aceitou-se maior número de "
    "elementos e alguma sobrecarga em execução. A avaliação procurou medir os dois lados dessa "
    "balança, e não apenas os benefícios."
)

subheading(SUBS[0])
body(
    "A plataforma foi concebida para três públicos: o engenheiro que precisa comparar cenários, o "
    "estudante que quer enxergar o que as equações descrevem e o pesquisador que deseja acrescentar um "
    "novo método. Para atendê-los, o uso foi organizado em seis passos, ilustrados na Figura 2, que "
    "levam da escolha de um reservatório à comparação da influência de cada propriedade. A sequência "
    "acompanha o raciocínio de quem estuda um caso, e não a ordem interna do programa."
)
figure(os.path.join(REV, "P5_percurso.png"), 14.0,
       "Percurso de uso da plataforma Poro3D, da escolha do reservatório à comparação dos resultados",
       fonte=FONTE_MET)
body(
    "O terceiro passo merece atenção, porque nele o usuário decide quem fará o cálculo. Foram "
    "oferecidos três modos, resumidos na Figura 3. O modo nuvem, padrão da versão publicada, usa a "
    "solução analítica e não exige instalação. Os modos local e túnel recorrem ao cálculo por elementos "
    "finitos, executado em um computador preparado para isso. Quando o serviço escolhido não responde, "
    "a interface volta à nuvem e informa o motivo, pois trocar o método em silêncio levaria o usuário a "
    "interpretar um resultado que não pediu."
)
figure(os.path.join(REV, "P6_modos.png"), 14.0,
       "Modos de cálculo oferecidos ao usuário e comportamento quando o serviço escolhido não responde",
       fonte=FONTE_MET)

subheading(SUBS[1])
body(
    "A primeira decisão de projeto foi onde traçar as fronteiras. Simular, visualizar, analisar e gerir "
    "usuários são atividades que mudam por motivos diferentes: um novo método numérico não deveria "
    "afetar o controle de acesso, e um novo gráfico não deveria afetar o cálculo. Por isso, o sistema "
    "foi dividido em quatro contextos. O de simulação (Simulation) constituiu o núcleo; os de "
    "visualização (Visualization) e de análise (Analytics) lhe dão apoio; e o de gestão de usuários "
    "(User Management) recebeu estrutura mais simples, por tratar de um problema já resolvido por "
    "ferramentas prontas."
)
body(
    "A segunda decisão foi uma regra: as dependências apontam apenas para dentro. As regras de negócio "
    "declaram portas, que são descrições daquilo de que precisam, e cada tecnologia se encaixa nelas "
    "por meio de um adaptador, como mostra a Figura 4. O efeito é semelhante ao de uma tomada "
    "padronizada: o aparelho não precisa saber de onde vem a energia. Por ser verificável no código, a "
    "regra pôde ser tratada como hipótese a testar, e não apenas como intenção."
)
figure(os.path.join(REV, "P2_hexagonal.png"), 15.0,
       "Arquitetura hexagonal da plataforma Poro3D: os quatro contextos no centro e os adaptadores de "
       "entrada e de saída ligados às portas",
       fonte=FONTE_MET)
body(
    "A terceira decisão foi como os contextos conversariam sem se conhecer. Adotaram-se eventos: sempre "
    "que algo relevante acontece a uma simulação, o fato é anunciado, e quem tiver interesse reage a "
    "ele. A Figura 5 acompanha o caso mais importante, em que o término de uma simulação oferece "
    "material para treinar os modelos de aprendizado de máquina. Os mesmos anúncios são guardados em "
    "ordem, técnica conhecida como “event sourcing”, o que preserva a história de cada simulação e "
    "permite saber como um resultado foi obtido."
)
figure(os.path.join(REV, "P4_eventos.png"), 15.0,
       "Comunicação entre contextos por eventos: o término de uma simulação torna-se material de "
       "treinamento sem dependência direta entre as partes", fonte=FONTE_MET)

subheading(SUBS[2])
body(
    "A porta mais importante do sistema, denominada SolverPort, descreve o que se espera de qualquer "
    "motor de cálculo: dizer se um problema pode ser resolvido e devolver a solução a cada instante de "
    "tempo. Nada em sua definição menciona elementos finitos, e foi essa omissão deliberada que abriu "
    "espaço para motores diferentes."
)
body(
    "Dois motores foram adaptados a essa porta (Figura 6). O primeiro resolve as equações completas em "
    "três dimensões com a biblioteca FEniCSx (Baratta et al., 2023), calculando deformação e pressão em "
    "um único sistema. O segundo avalia a série de Terzaghi (1943), válida para uma coluna. A escolha "
    "entre eles ocorre no momento da execução, por configuração."
)
figure(os.path.join(REV, "P3_solverport.png"), 15.0,
       "Seleção do motor de cálculo: as regras de negócio conhecem apenas a porta, e a fábrica escolhe "
       "o adaptador no momento da execução", fonte=FONTE_MET)
body(
    "Uma decisão merece justificativa. Quando o FEniCSx não está instalado, o caminho mais cômodo seria "
    "recorrer automaticamente à solução analítica. Optou-se pelo contrário, interrompendo a execução "
    "com uma mensagem clara. Apresentar um resultado unidimensional no lugar de um cálculo "
    "tridimensional, sem aviso, comprometeria a confiança na ferramenta. Em um simulador, a "
    "procedência do número importa mais do que a disponibilidade da resposta."
)

subheading(SUBS[3])
body(
    "Para saber se o cálculo por elementos finitos é confiável, ele foi comparado a três problemas cuja "
    "solução exata é conhecida, em ordem crescente de dificuldade: a coluna de Terzaghi (1943), "
    "unidimensional; a placa de Mandel (1953), bidimensional; e a esfera de Cryer (1963), "
    "tridimensional. Os dois últimos exibem um comportamento contraintuitivo, o efeito Mandel-Cryer, em "
    "que a pressão sobe acima do valor inicial antes de cair. Como ele só surge quando sólido e fluido "
    "são tratados em conjunto, serve de teste para a formulação inteira."
)
body(
    "Cada problema foi resolvido com as propriedades do arenito de Berea, em malhas progressivamente "
    f"refinadas e com {N_EXT} repetições. A qualidade foi medida pelo erro L2 relativo, que expressa, em "
    "porcentagem, a distância entre a curva calculada e a exata. Em um teste complementar, reduziu-se "
    "também o passo de tempo, para distinguir o erro da malha do erro da discretização temporal. Os "
    "cálculos usaram um computador de mesa com processador Intel Core i5-7400."
)

subheading(SUBS[4])
body(
    "A infraestrutura foi tratada como meio, e não como objeto de estudo. Interessou saber se a "
    "arquitetura se mantinha verificável fora da máquina em que foi desenvolvida, o que motivou "
    "descrever todo o ambiente em arquivos versionados e submeter cada alteração a verificações "
    "automáticas de qualidade, de segurança e de correção física. Duas perguntas orientaram a "
    "avaliação: quanto custa separar a interface do cálculo e se cada perfil de usuário acessa apenas "
    "o que lhe cabe."
)

subheading(SUBS[5])
body(
    "Os resultados foram confrontados com a literatura de arquitetura de software e de computação "
    "científica. As ameaças à validade foram organizadas nas quatro categorias de Runeson e Höst "
    "(2009): validade de construto, validade interna, validade externa e confiabilidade."
)

# ---------------------------------------------------------------------------
# 9. Resultados e Discussao
# ---------------------------------------------------------------------------
heading("Resultados e Discussão")
subheading(SUBS[0])
body(
    "A plataforma resultante está disponível em <https://poroelasticidade-3d.vercel.app>, com interface "
    "em inglês. A página de abertura (Figura 7) apresenta um reservatório real, que o visitante pode "
    "girar, antes de qualquer fórmula ou formulário. A escolha foi intencional: mostrar primeiro o "
    "objeto de estudo, a rocha, e só depois os números que a descrevem."
)
figure(os.path.join(REV, "landing.png"), 14.0,
       "Página de abertura da plataforma Poro3D, com a geometria real do campo de Volve (interface em "
       "inglês)")
body(
    "A simulação começa em um catálogo de 14 modelos (Figura 8), entre os quais cinco reservatórios e "
    "quatro formações com geometria real. Cada cartão informa a origem dos dados. Ao partir de um "
    "modelo pronto, o usuário obtém um primeiro resultado sem construir uma malha, tarefa que costuma "
    "afastar quem não domina elementos finitos, e pode então alterar uma propriedade por vez e observar "
    "o que muda."
)
figure(os.path.join(REV, "catalogo.png"), 10.8,
       "Catálogo de reservatórios, com a origem de cada modelo indicada no cartão (interface em inglês)")
body(
    "O resultado é explorado em três dimensões, com uma linha do tempo que permite acompanhar a pressão "
    "se dissipando. Na Figura 9, o reservatório de Groningen, o mesmo que motivou este trabalho, aparece "
    "colorido pela pressão do fluido. As cores quentes marcam regiões ainda pressurizadas, e as frias, "
    "aquelas em que o fluido já escapou. A leitura é imediata mesmo para quem desconhece as equações, e "
    "esse era o propósito."
)
figure(os.path.join(REV, "viewer.png"), 12.5,
       "Pressão do fluido sobre a geometria real do reservatório de Groningen (interface em inglês); o "
       "cabeçalho identifica o resultado como solução analítica de Terzaghi")
body(
    "Essa clareza traz um risco. O mesmo visualizador exibe resultados do cálculo completo e da solução "
    "analítica, e uma imagem tridimensional sugere uma física tridimensional, o que não é o caso da "
    "Figura 9, calculada coluna a coluna. Por isso, o cabeçalho declara sempre o método utilizado. "
    "Registra-se ainda uma limitação: a interface não foi avaliada com usuários, de modo que a "
    "facilidade de uso permanece como hipótese, e não como resultado."
)

subheading(SUBS[1])
body(
    "A regra de dependência resistiu à verificação: nenhum dos quatro contextos importa código de outro, "
    "e nenhuma regra de negócio importa adaptadores. O dado importa menos pelo zero do que pelo que "
    "ele permite. Cada parte pode ser alterada, testada ou substituída sem que as demais precisem ser "
    "reabertas, benefício que Evans (2003) atribui a contextos bem delimitados."
)
body(
    "O teste mais exigente dessa independência foi retirar tudo o que não era essencial. Sem a "
    "biblioteca numérica, sem banco de dados e sem rede de serviços, 313 testes foram aprovados em "
    "pouco mais de um minuto; os 59 restantes, que exigem esses recursos, foram ignorados. Para uma equipe científica, isso muda a rotina: um estudante pode "
    "modificar uma regra e conferi-la em um computador comum, sem instalar um ambiente de elementos "
    "finitos. É a propriedade que Cockburn e Garrido de Paz (2024) associam à arquitetura hexagonal, a "
    "de exercitar o núcleo isolado do mundo exterior."
)
body(
    "A cobertura dos testes mostra onde essa garantia vale. O total de 29,6% parece baixo, mas esconde "
    "uma distribuição desigual, apresentada na Tabela 2: quanto mais próximo do núcleo, maior a "
    "cobertura. A arquitetura não eliminou a parte difícil de testar; ela a deslocou para a borda, onde "
    "o sistema conversa com serviços externos e depende de testes mais caros."
)
table(
    "Cobertura de testes por parte do sistema, sem serviços externos",
    ["Parte do sistema", "Papel na arquitetura", "Cobertura (%)"],
    [
        ["Portas, eventos e contratos", "Linguagem comum do sistema", "100,0"],
        ["Fábrica de motores", "Escolha do motor de cálculo", "95,8"],
        ["Regras da simulação", "Núcleo do domínio", "94,7"],
        ["Motor analítico", "Adaptador sem serviços externos", "88,3"],
        ["Registro de eventos", "História das simulações", "85,6"],
        ["Serviços externos", "Adaptadores de borda", "0,0"],
        ["Sistema completo", "Todas as partes", "29,6"],
    ],
    widths_cm=[5.6, 7.2, 3.2], aligns=["l", "j", "r"],
)
body(
    "O módulo de análise foi o caso em que a independência mais se fez notar. Ele treina modelos de "
    "aprendizado de máquina, calcula a influência de cada propriedade e estima incertezas sem conhecer o "
    "motor que gerou os dados. Recebe apenas o anúncio de que uma simulação terminou, o que atende ao "
    "terceiro critério. Há nisso uma vantagem metodológica: como todo dado de treinamento chega pelo "
    "mesmo caminho, sabe-se de qual simulação ele veio, cuidado essencial quando um modelo aprende com "
    "resultados de outro."
)

subheading(SUBS[2])
body(
    "A troca de motor funcionou como previsto. Alterar uma única configuração bastou para que o sistema "
    "passasse do cálculo completo à solução analítica, sem mudança nas regras de negócio. Quando a "
    "biblioteca numérica não estava disponível, o sistema recusou a execução em vez de improvisar."
)
body(
    "O resultado ilustra o princípio de Parnas (1972). O que ficou escondido atrás da porta foi a decisão "
    "mais incerta do projeto, e revê-la passou a custar um adaptador, e não uma reescrita. O contraste é "
    "com a organização em torno da biblioteca numérica descrita por Logg et al. (2012), na qual a mesma "
    "troca alcançaria o sistema inteiro. Projetos científicos recentes também investem em modularidade, "
    "como o PorePy (Keilegavlen et al., 2021), voltado a meios fraturados. A ênfase, contudo, difere: "
    "ali, a flexibilidade está nos modelos físicos construídos sobre uma base numérica; aqui, a própria "
    "base se tornou substituível."
)
body(
    "Há, porém, um limite que os testes sozinhos não revelam. Os dois motores obedecem à mesma porta, "
    "mas não resolvem os mesmos problemas: o analítico trata apenas a coluna com drenagem na base e "
    "recusa poços ou fluxo imposto. A porta torna os motores substituíveis na "
    "forma, não no alcance. Em termos práticos, a arquitetura elimina o custo de trocar o método, mas "
    "não dispensa o usuário de saber qual deles é adequado à sua pergunta."
)

subheading(SUBS[3])
body(
    "O cálculo por elementos finitos atendeu ao critério de 2% nos três problemas. Na malha mais fina, o "
    f"erro foi de {p(TZ[-1]['l2_aggregate'])}% em Terzaghi, {p(MD[-1]['l2_aggregate'])}% em Mandel e "
    f"{p(CR[-1]['l2_center'])}% na pressão central de Cryer, como mostra a Tabela 3, em que a malha da "
    "esfera é indicada como fração do raio R. O erro foi o mesmo em todas as repetições, porque o cálculo "
    "é determinístico, o que facilita a conferência por terceiros."
)
table(
    f"Erro L2 relativo e tempo médio de {N_EXT} repetições do cálculo por elementos finitos",
    ["Problema", "Malha", "Incógnitas", "Erro L2 (%)", "Tempo médio (s)"],
    [[l[0], l[1], l[2], l[3], l[4].split(" ±")[0]] for l in LINHAS_BENCH],
    widths_cm=[4.1, 2.7, 2.6, 2.8, 3.8], aligns=["l", "r", "r", "r", "r"],
)
body(
    "Mais informativo do que o valor final é o modo como o erro se comporta (Figura 10). Na esfera, ele "
    "cai continuamente com o refinamento, pois a malha vai se ajustando à superfície curva. Na coluna e "
    "na placa, já começa pequeno e logo se estabiliza: refinar o espaço deixa de trazer ganho. O teste "
    "complementar mostrou de onde vem o que resta. Com a malha mantida e o passo de tempo reduzido a um "
    f"quarto, o erro de Terzaghi caiu de {vg(100*SP[(32,100)], 2)}% para {vg(100*SP[(32,400)], 2)}%. A lição para "
    "o usuário é prática: em problemas parecidos com uma coluna, vale mais observar o tempo com cuidado "
    "do que detalhar a geometria."
)
figure(os.path.join(REV, "convergencia.png"), 11.5,
       "Erro L2 relativo em função do refinamento da malha nos três problemas de verificação, com o "
       "critério de aceitação de 2%")
body(
    "O efeito Mandel-Cryer também foi reproduzido (Figura 11). Nos dois problemas, a pressão no centro "
    "sobe antes de cair, e o cálculo acompanha a solução exata ao longo de toda a curva. Um modelo que "
    "ignorasse a influência mútua entre sólido e fluido não mostraria essa elevação. A figura confirma, "
    "portanto, mais do que a precisão: confirma que a física do acoplamento está representada."
)
figure(os.path.join(REV, "picos.png"), 15.0,
       "Efeito Mandel-Cryer: pressão central normalizada ao longo do tempo no problema de Mandel (A) e "
       "no de Cryer (B), com a solução exata em linha e o cálculo em marcadores")
body(
    "Um erro pequeno, contudo, não basta. Durante o desenvolvimento, uma versão anterior do cálculo "
    "apresentava erro baixo e, ainda assim, pressão com sinal trocado, falha que só apareceu quando se "
    "passou a exigir que a compressão gerasse pressão positiva. A correção precedeu todas as medições "
    "de erro aqui relatadas, e a exigência tornou-se permanente. O episódio dá forma concreta à dificuldade "
    "discutida por Kanewala e Bieman (2014), a de saber se um programa científico está certo: ao lado da "
    "métrica, convém perguntar se o resultado faz sentido físico."
)
body(
    "Por fim, o tempo de cálculo explica por que a plataforma precisa de mais de um motor. Mesmo nessas "
    f"malhas reduzidas, o cálculo completo exigiu até {vg(TMAX, 0)} segundos, enquanto a solução analítica é "
    "imediata. Esperar esse tempo é aceitável para confirmar uma hipótese, mas não para explorar "
    "dezenas delas, situação em que o segundo motor cumpre o seu papel."
)

subheading(SUBS[4])
body(
    "Separar a interface do cálculo custou pouco. Em uma simulação acompanhada do início ao fim, "
    "encaminhar o pedido tomou cerca de 3 milissegundos, e resolvê-lo, quase 4 segundos, de modo que a "
    "separação representou menos de 0,1% da espera. Em troca, o usuário continua navegando enquanto o "
    "cálculo acontece. A proporção é favorável porque o trabalho numérico é pesado; em um sistema de "
    "respostas muito curtas, a mesma decisão precisaria ser reavaliada."
)
body(
    "O controle de acesso também se comportou como planejado: quem tem perfil de leitura apenas "
    "consulta, o engenheiro cria e executa simulações, e somente o administrador gerencia usuários. Como "
    "essa verificação ocorre na borda do sistema, as regras de simulação permaneceram livres de "
    "preocupações de segurança. As verificações automáticas confirmaram que a descrição do ambiente é "
    "coerente, mas não que ele suportaria muitos usuários simultâneos em nuvem, hipótese que não foi "
    "testada."
)

subheading(SUBS[5])
body(
    "Em conjunto, os resultados sustentam que a arquitetura hexagonal é aplicável a um simulador "
    "tridimensional e que seu principal benefício, neste caso, foi além da manutenção do código. Ao "
    "obrigar cada motor a passar por uma porta, a arquitetura tornou explícita a pergunta sobre qual "
    "deles produziu cada resultado, e essa pergunta chegou até a tela. Em software científico, no qual "
    "um número plausível e errado pode ser mais perigoso do que uma falha, essa transparência é um ganho "
    "relevante e favorece a aproximação entre as duas áreas defendida por Johanson e Hasselbring (2018)."
)
body(
    "Esse benefício resultou de um conjunto de decisões, cada qual com uma contrapartida. A "
    "Tabela 4 as reúne, com o efeito observado na avaliação e o custo assumido."
)
table(
    "Decisões de arquitetura, efeito observado e custo assumido",
    ["Decisão", "Efeito observado", "Custo assumido"],
    [
        ["Dividir em contextos", "Partes independentes", "Mais traduções entre partes"],
        ["Porta única de cálculo", "Troca por configuração", "Só o que há em comum"],
        ["Recusar em vez de trocar", "Origem sempre conhecida", "Menor disponibilidade"],
        ["Guardar os eventos", "História preservada", "Mais dados a organizar"],
        ["Separar o cálculo", "Interface sempre livre", "Mais serviços a operar"],
        ["Solução analítica na web", "Uso sem instalação", "Física em uma dimensão"],
    ],
    widths_cm=[5.2, 5.4, 5.4], aligns=["l", "j", "j"],
)
body(
    "O preço não apareceu no desempenho. Apareceu na quantidade de conceitos que um novo colaborador "
    "precisa compreender antes de contribuir e na dependência de testes mais caros para a borda do "
    "sistema. Para um código de uso único, com um só método numérico, esse investimento dificilmente se "
    "justificaria. Ele passa a compensar quando há mais de um motor ou a expectativa de acrescentar "
    "outro, como o operador neural (Kovachki et al., 2023) previsto para a plataforma, que entraria como "
    "um terceiro adaptador da mesma porta."
)
body(
    "Da experiência podem ser extraídas três recomendações para equipes que desenvolvem software "
    "científico. A primeira é definir a porta a partir da pergunta do domínio, e não dos recursos "
    "da biblioteca numérica, pois é isso que permite acomodar um motor não previsto. A segunda é "
    "tratar a origem do resultado como dado, transportando-a do cálculo até a tela. A terceira é "
    "combinar métricas de erro com verificações de propriedades físicas, executadas "
    "automaticamente. Nenhuma delas exige a estrutura completa adotada aqui, e as duas últimas "
    "podem ser aplicadas mesmo a um código monolítico."
)
body(
    "Quatro grupos de ameaças limitam essas conclusões. Quanto ao construto, a ausência de dependências "
    "no código não garante independência conceitual, e a cobertura mede linhas executadas, não a "
    "qualidade dos testes. Quanto à validade interna, o custo da separação, medido em uma única "
    "simulação, e a cobertura foram obtidos antes dos últimos ajustes do código, e os tempos da Tabela 3 "
    "vieram de uma só máquina, que não estava dedicada ao teste; todos valem como ordem de grandeza. "
    "Quanto à validade externa, trata-se de um caso único, e a generalização para outros domínios exige "
    "novos estudos. Quanto à confiabilidade, o sistema foi avaliado por quem o desenvolveu, viés que se "
    "procurou reduzir com critérios mensuráveis e com a indicação das evidências. A implantação em nuvem "
    "prevista no projeto de pesquisa também não chegou a ser exercitada em ambiente real."
)

# ---------------------------------------------------------------------------
# 10. Conclusao
# ---------------------------------------------------------------------------
heading("Conclusão")
body(
    "A arquitetura hexagonal permitiu trocar o motor de cálculo de um simulador de "
    "poroelasticidade tridimensional por configuração, sem alterar o núcleo do sistema, e os "
    "cinco critérios fixados para o trabalho foram atendidos. No caso estudado, padrões "
    "consolidados da engenharia de software não competiram com a precisão numérica: o solver "
    "manteve o erro abaixo do limite nos três problemas clássicos, e o custo do desacoplamento "
    "em execução foi desprezível frente ao cálculo."
)
body(
    "A principal lição é que a separação entre domínio e tecnologia protege também a "
    "interpretação dos resultados, pois obriga o sistema a declarar a origem de cada número. O "
    "preço está na complexidade adicional, que se justifica quando há mais de um motor ou a "
    "perspectiva de evoluir. As conclusões limitam-se a um caso único, avaliado por quem o desenvolveu, "
    "em uma só máquina e sem implantação em nuvem real. Como continuidade, propõem-se a "
    "incorporação de um operador neural como terceiro adaptador, a ampliação dos testes de "
    "integração, a avaliação da interface com usuários, a medição sob carga e a replicação da arquitetura em outro domínio de "
    "simulação, com avaliação por terceiros."
)

# ---------------------------------------------------------------------------
# 11. Referencias (conferidas na Crossref e no JMLR em 11 dez. 2026)
# ---------------------------------------------------------------------------
heading("Referências")
REFS = [
    "Arvanitou, E.M.; Ampatzoglou, A.; Chatzigeorgiou, A.; Carver, J.C. 2021. Software engineering "
    "practices for scientific software development: a systematic mapping study. Journal of Systems "
    "and Software 172: 110848.",
    "Avansi, G.D.; Schiozer, D.J. 2015. UNISIM-I: synthetic model for reservoir development and "
    "management applications. International Journal of Modeling and Simulation for the Petroleum "
    "Industry 9(1): 21-30.",
    "Baratta, I.A.; Dean, J.P.; Dokken, J.S.; Habera, M.; Hale, J.S.; Richardson, C.N.; Rognes, M.E.; "
    "Scroggs, M.W.; Sime, N.; Wells, G.N. 2023. DOLFINx: the next generation FEniCS problem solving "
    "environment. Disponível em: <https://doi.org/10.5281/zenodo.10447666>. Acesso em: 15 mar. 2026.",
    "Bass, L.; Clements, P.; Kazman, R. 2021. Software Architecture in Practice. 4ed. "
    "Addison-Wesley, Boston, MA, EUA.",
    "Behl, M.V.; Tyagi, M. 2023. Data-driven reduced-order models for Volve field using reservoir "
    "simulation and physics-informed machine learning techniques. SPE Reservoir Evaluation & "
    "Engineering 26(3): 780-794.",
    "Biot, M.A. 1941. General theory of three-dimensional consolidation. Journal of Applied Physics "
    "12(2): 155-164.",
    "Cockburn, A.; Garrido de Paz, J.M. 2024. Hexagonal Architecture Explained. Humans and "
    "Technology, Salt Lake City, UT, EUA.",
    "Cohen, J.; Katz, D.S.; Barker, M.; Chue Hong, N.; Haines, R.; Jay, C. 2021. The four pillars of "
    "research software engineering. IEEE Software 38(1): 97-105.",
    "Conselho Nacional de Saúde [CNS]. 2016. Resolução nº 510, de 7 de abril de 2016. Dispõe sobre as "
    "normas aplicáveis a pesquisas em Ciências Humanas e Sociais. Diário Oficial da União, Brasília, "
    "24 maio 2016. Seção 1, p. 44-46.",
    "Cryer, C.W. 1963. A comparison of the three-dimensional consolidation theories of Biot and "
    "Terzaghi. The Quarterly Journal of Mechanics and Applied Mathematics 16(4): 401-412.",
    "Eigestad, G.T.; Dahle, H.K.; Hellevang, B.; Riis, F.; Johansen, W.T.; Øian, E. 2009. Geological "
    "modeling and simulation of CO2 injection in the Johansen formation. Computational Geosciences "
    "13(4): 435-450.",
    "Evans, E. 2003. Domain-Driven Design: Tackling complexity in the heart of software. "
    "Addison-Wesley, Boston, MA, EUA.",
    "Gil, A.C. 2002. Como Elaborar Projetos de Pesquisa. 4ed. Atlas, São Paulo, SP, Brasil.",
    "Halland, E.K.; Johansen, W.T.; Riis, F. 2011. CO2 Storage Atlas: Norwegian North Sea. Norwegian "
    "Petroleum Directorate, Stavanger, Noruega.",
    "Johanson, A.; Hasselbring, W. 2018. Software engineering for computational science: past, "
    "present, future. Computing in Science & Engineering 20(2): 90-109.",
    "Kanewala, U.; Bieman, J.M. 2014. Testing scientific software: a systematic literature review. "
    "Information and Software Technology 56(10): 1219-1232.",
    "Keilegavlen, E.; Berge, R.; Fumagalli, A.; Starnoni, M.; Stefansson, I.; Varela, J.; Berre, I. "
    "2021. PorePy: an open-source software for simulation of multiphysics processes in fractured "
    "porous media. Computational Geosciences 25(1): 243-265.",
    "Kovachki, N.; Li, Z.; Liu, B.; Azizzadenesheli, K.; Bhattacharya, K.; Stuart, A.; Anandkumar, A. "
    "2023. Neural operator: learning maps between function spaces with applications to PDEs. Journal "
    "of Machine Learning Research 24(89): 1-97.",
    "Logg, A.; Mardal, K.-A.; Wells, G.N. 2012. Automated Solution of Differential Equations by the "
    "Finite Element Method: The FEniCS book. Springer, Heidelberg, Alemanha.",
    "Maleki, M.; Davolio, A.; Schiozer, D.J. 2019. Quantitative integration of 3D and 4D seismic "
    "impedance into reservoir simulation model updating in the Norne Field. Geophysical Prospecting "
    "67(1): 167-187.",
    "Mandel, J. 1953. Consolidation des sols (étude mathématique). Géotechnique 3(7): 287-299.",
    "Oberkampf, W.L.; Trucano, T.G. 2002. Verification and validation in computational fluid "
    "dynamics. Progress in Aerospace Sciences 38(3): 209-272.",
    "Osinga, S.; Leeuwenburgh, O. 2025. Inputdata for nitrogen injection study Groningen gas field. "
    "Disponível em: <https://doi.org/10.5281/zenodo.17232638>. Acesso em: 26 set. 2026.",
    "Parnas, D.L. 1972. On the criteria to be used in decomposing systems into modules. "
    "Communications of the ACM 15(12): 1053-1058.",
    "Peng, R.D. 2011. Reproducible research in computational science. Science 334(6060): 1226-1227.",
    "Runeson, P.; Höst, M. 2009. Guidelines for conducting and reporting case study research in "
    "software engineering. Empirical Software Engineering 14(2): 131-164.",
    "Rutqvist, J. 2012. The geomechanics of CO2 storage in deep sedimentary formations. Geotechnical "
    "and Geological Engineering 30(3): 525-551.",
    "Terzaghi, K. 1943. Theoretical Soil Mechanics. John Wiley & Sons, New York, NY, EUA.",
    "van Thienen-Visser, K.; Breunese, J.N. 2015. Induced seismicity of the Groningen gas field: "
    "history and recent developments. The Leading Edge 34(6): 664-671.",
    "Vernon, V. 2013. Implementing Domain-Driven Design. Addison-Wesley, Upper Saddle River, NJ, EUA.",
    "Wang, H.F. 2000. Theory of Linear Poroelasticity with Applications to Geomechanics and "
    "Hydrogeology. Princeton University Press, Princeton, NJ, EUA.",
]
REFS = sorted(REFS, key=lambda s: s.casefold())
for i, ref in enumerate(REFS):
    q = doc.add_paragraph()
    fmt(q, align=LEFT, fi=None, ls=1.0)
    q.paragraph_format.keep_together = True
    q.add_run(ref)
    if i < len(REFS) - 1:
        blank(ls=1.0)

# ---------------------------------------------------------------------------
# 12. Apendices
# ---------------------------------------------------------------------------
heading("Apêndice A. Trechos centrais do código", page_break=True)
body(
    "Os trechos a seguir mostram, no código da plataforma, as decisões discutidas no texto. Foram "
    "omitidos comentários, importações e mensagens de registro. O código completo está em "
    "<https://github.com/luisgpicolo/Poroelasticidade-3D>."
)
codigo("Porta que descreve o que se espera de um motor de cálculo", """class SolverPort(abc.ABC):

    @abc.abstractmethod
    def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        ...

    @abc.abstractmethod
    async def validate_mesh(self, config: SimulationConfig) -> bool:
        ...

    def step_fields(self) -> dict[str, Any] | None:
        return None

    def export_payload(self) -> dict[str, Any] | None:
        return None""")
codigo("Fábrica que escolhe o motor e recusa a execução quando ele não está disponível", """class SolverFactory:

    @staticmethod
    def create(solver_type: str | None = None) -> SolverPort:
        backend = (solver_type or get_settings().solver_backend).lower()

        if backend == SOLVER_AUTO:
            backend = SOLVER_FENICSX

        if backend == SOLVER_FENICSX:
            if not is_fenicsx_available():
                raise RuntimeError(
                    "Solver backend 'fenicsx' requested but FEniCSx/DOLFINx "
                    "is not installed"
                )
            return FEniCSxSolverAdapter()

        if backend == SOLVER_ANALYTICAL:
            return AnalyticalSolverAdapter()

        raise ValueError(f"Unknown solver backend: {backend!r}")""")
codigo("Motor analítico: a mesma porta, sem elementos finitos", """class AnalyticalSolverAdapter(SolverPort):

    async def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        extract_loading_pressure(config)
        steps = math.ceil(config.t_end / config.dt)
        for i in range(steps):
            end = min((i + 1) * config.dt, config.t_end)
            self._latest_fields = {
                "pressure": [
                    point["pressure"]
                    for point in self.pressure_profile(config, end)
                ]
            }
            yield TimeStep(
                index=i,
                time=end,
                dt=end - i * config.dt,
                converged=True,
                iterations=0,
                residual=None,
            )""")
codigo("Verificação automática: erro limitado e pressão positiva sob compressão", """errors[key] = float(
    np.linalg.norm(actual - reference) / np.linalg.norm(reference)
)
if not errors[key] < 0.015:
    raise AssertionError((element, n, key, errors[key]))

if not min(final["pressure"]) > -1e-07:
    raise AssertionError(
        "Compression must generate positive pressure, without abs/sign matching"
    )""")
heading("Apêndice B. Localização das evidências no repositório", page_break=True)
body(
    "As evidências estão em <https://github.com/luisgpicolo/Poroelasticidade-3D>, nos locais "
    "indicados na Tabela 1 deste apêndice. O arquivo README.md da pasta de resultados traz os "
    "comandos para repetir os benchmarks."
)
table(
    "Resultado relatado e localização da evidência correspondente",
    ["Resultado", "Local no repositório"],
    [
        ["Independência entre contextos", "resultados/arquitetura/evidencia-fronteiras.txt"],
        ["Testes e cobertura", "resultados/arquitetura/cobertura-testes.txt"],
        ["Porta do domínio", "backend/src/simulation/domain/ports.py"],
        ["Fábrica e adaptadores", "backend/src/simulation/adapters"],
        ["Contexto de análise autônomo", "backend/src/analytics"],
        ["Benchmarks com repetições", "resultados/reexecucao-2026-12"],
        ["Verificação física automática", "resultados/arquitetura/fem-verification.json"],
        ["Rastreamento distribuído", "resultados/arquitetura/evidencia-trace-tempo.txt"],
        ["Controle de acesso por papéis", "resultados/arquitetura/evidencia-rbac.txt"],
        ["Integração contínua", "resultados/arquitetura/evidencia-ci.txt"],
        ["Decisões de arquitetura", "docs/architecture/adr"],
    ],
    widths_cm=[6.2, 9.8], aligns=["l", "j"], label="Tabela 1",
)

# ---------------------------------------------------------------------------
# 12b. Enderecos entre <> viram links clicaveis (aparencia inalterada)
# ---------------------------------------------------------------------------
URL_RE = re.compile(r"(https://[^>]+)")


def _linkar():
    n = 0
    for q in doc.paragraphs:
        for r in list(q.runs):
            if "<https://" not in r.text:
                continue
            ancora = r._element
            for parte in URL_RE.split(r.text):
                if not parte:
                    continue
                novo = copy.deepcopy(r._element)
                for t_el in novo.findall(qn("w:t")):
                    novo.remove(t_el)
                t_el = OxmlElement("w:t")
                t_el.set(qn("xml:space"), "preserve")
                t_el.text = parte
                novo.append(t_el)
                if parte.startswith("https://"):
                    h = OxmlElement("w:hyperlink")
                    h.set(qn("r:id"), doc.part.relate_to(
                        parte, docx.opc.constants.RELATIONSHIP_TYPE.HYPERLINK, is_external=True))
                    h.append(novo)
                    novo = h
                    n += 1
                ancora.addnext(novo)
                ancora = novo
            r._element.getparent().remove(r._element)
    return n


print("links:", _linkar())


# ---------------------------------------------------------------------------
# 13. Pos-processamento: subscrito no '2' de 'L2' e sobrescrito em '^{...}'
# ---------------------------------------------------------------------------


def _iter_all_paragraphs():
    for p in doc.paragraphs:
        yield p
    for t in doc.tables:
        for row in t.rows:
            for cell in row.cells:
                for p in cell.paragraphs:
                    yield p


def _new_run_like(base, text, va=None):
    el = copy.deepcopy(base)
    for t_el in el.findall(qn("w:t")):
        el.remove(t_el)
    t_el = OxmlElement("w:t")
    t_el.set(qn("xml:space"), "preserve")
    t_el.text = text
    el.append(t_el)
    if va:
        rPr = el.find(qn("w:rPr"))
        if rPr is None:
            rPr = OxmlElement("w:rPr")
            el.insert(0, rPr)
        v = OxmlElement("w:vertAlign")
        v.set(qn("w:val"), va)
        rPr.append(v)
    return el


TOKEN_RE = re.compile(r"(L2|\^\{[^}]*\})")


def apply_scripts():
    n_sub = n_sup = 0
    for p in _iter_all_paragraphs():
        for r in list(p.runs):
            if "L2" not in r.text and "^{" not in r.text:
                continue
            base = r._element
            anchor = base
            for part in TOKEN_RE.split(r.text):
                if not part:
                    continue
                if part == "L2":
                    segs = [("L", None), ("2", "subscript")]
                    n_sub += 1
                elif part.startswith("^{"):
                    segs = [(part[2:-1], "superscript")]
                    n_sup += 1
                else:
                    segs = [(part, None)]
                for text, va in segs:
                    new = _new_run_like(base, text, va)
                    anchor.addnext(new)
                    anchor = new
            base.getparent().remove(base)
    return n_sub, n_sup


N_L2, N_SUP = apply_scripts()
assert N_L2 >= 4, f"esperava >= 4 ocorrencias de L2 para subscrito: {N_L2}"
print(f"L2 com subscrito: {N_L2}; sobrescritos: {N_SUP}")

# ---------------------------------------------------------------------------
# 14. Sanidade
# ---------------------------------------------------------------------------
assert FIG["n"] == 11, f"figuras: {FIG['n']}"
assert TAB["n"] == 4, f"tabelas: {TAB['n']}"

textos = [p.text for p in _iter_all_paragraphs()]
textos += [p.text for p in doc.sections[0].header.paragraphs]
full = "\n".join(textos)
for token in ("Atenção", "instruções originais", "nome completo",
              "Título do trabalho", "inserir até cinco", 
              "(opcional)", "Sumário Executivo", "Titulação", "....."):
    assert not re.search(r"(?<!\w)" + re.escape(token) + r"(?!\w)", full), \
        f"token proibido no texto: {token}"
for traco in ("—", "–", "--"):
    assert traco not in full, f"traço proibido no texto: {traco!r}"
assert "^{" not in full

# ---------------------------------------------------------------------------
# 15. Propriedades do documento
# ---------------------------------------------------------------------------
cp = doc.core_properties
cp.title = TITULO
cp.author = "Luís Gustavo Picolo"
cp.last_modified_by = "Luís Gustavo Picolo"
cp.subject = ("Trabalho de Conclusão de Curso, MBA em Engenharia de Software, "
              "USP/Esalq")
cp.category = "Trabalho de Conclusão de Curso"
cp.comments = ""
cp.keywords = PALAVRAS_CHAVE.rstrip(".")
_agora = datetime.datetime.now(datetime.timezone.utc).replace(
    microsecond=0, tzinfo=None)
cp.created = _agora
cp.modified = _agora
cp.revision = 1

doc.save(OUT)
print("ok:", OUT)
print("propriedades: autor=%s | titulo=%s | data=%s"
      % (cp.author, cp.title[:40], _agora.isoformat()))
