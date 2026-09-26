# -*- coding: utf-8 -*-
"""
build_ds.py: geração idempotente do TCC de Data Science e Analytics (Poro3D).

Parte SEMPRE de uma cópia fresca do template oficial USP/Esalq
('Template TCC - Implementação de Algoritmo(s) de Machine Learning') e produz
tcc/TCC_Data_Science.docx. Também renderiza a figura do pipeline
(tcc-assets/ds-00-pipeline.png). Todos os números vêm dos JSONs de resultados
do repositório (fontes primárias citadas nos comentários). As figuras de
dados usam as re-renderizações com vírgula decimal de tcc-assets/renders/
(ver manifest.json); as capturas de tela de interface permanecem em
tcc-assets/*.png.

Uso:  python tcc/build_ds.py
"""
import shutil
from datetime import datetime
from pathlib import Path

import docx
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
import re

REPO = Path(__file__).resolve().parent.parent
TPL = Path(__file__).resolve().parent / "templates" / "Template_TCC_ML.docx"
OUT = REPO / "tcc" / "TCC_Data_Science.docx"
ASSETS = REPO / "tcc-assets"
RENDERS = ASSETS / "renders"
RES = REPO / "resultados"

# Metadados do arquivo entregue (ver core_properties em main()).
AUTOR = "Luís Gustavo Picolo"
SUBJECT = ("Trabalho de Conclusão de Curso do MBA em Data Science e Analytics, "
           "USP/Esalq")
# Iguais às palavras-chave impressas após o Resumo
KEYWORDS = ("consolidação; equações de Biot; processo gaussiano; "
            "quantificação de incerteza; análise de sensibilidade")

# Linha do orientador na folha de rosto (Manual 16.1; Template ML).
# Titulação e instituição: Doutor, professor da Universidade Tecnológica
# Federal do Paraná (perfil público). O e-mail deve ser preenchido pelo
# autor com o endereço que o orientador indicar.
ORIENTADOR_TITULACAO = "Doutor"
ORIENTADOR_INSTITUICAO = "Universidade Tecnológica Federal do Paraná"
ORIENTADOR_EMAIL = ""

JUST = WD_ALIGN_PARAGRAPH.JUSTIFY
LEFT = WD_ALIGN_PARAGRAPH.LEFT
CENTER = WD_ALIGN_PARAGRAPH.CENTER

# ---------------------------------------------------------------------------
# Figura do fluxo de processamento (Figura 1), renderizada sempre
# ---------------------------------------------------------------------------
def render_pipeline_figure(path: Path) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.patches import FancyBboxPatch, FancyArrowPatch

    plt.rcParams["font.family"] = "Arial"
    fig, ax = plt.subplots(figsize=(15 / 2.54, 7.6 / 2.54), dpi=400)
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 52)
    ax.axis("off")

    box_kw = dict(boxstyle="round,pad=0.35", linewidth=0.9,
                  edgecolor="black", facecolor="white")

    def box(x, y, w, h, title, sub, fs=6.4, fss=5.2, fc="white"):
        ax.add_patch(FancyBboxPatch((x, y), w, h, **{**box_kw, "facecolor": fc}))
        ax.text(x + w / 2, y + h - 2.6, title, ha="center", va="top",
                fontsize=fs, fontweight="bold")
        ax.text(x + w / 2, y + h / 2 - 2.2, sub, ha="center", va="center",
                fontsize=fss)

    def arrow(x1, y1, x2, y2):
        ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2),
                                     arrowstyle="-|>", mutation_scale=9,
                                     linewidth=0.9, color="black"))

    # Linha 1: geração dos dados
    box(1, 36, 22, 14, "MEF (FEniCSx)",
        "resolvedor BiotSolver P2-P1\nvalidado: Terzaghi,\nMandel e Cryer (L2 < 2%)")
    box(27, 36, 22, 14, "Geração LHS",
        "500 amostras, semente 42\nmalha [4,4,32], Tv = 2,0\nHDF5 com checkpoint")
    box(53, 36, 20, 14, "Conversão Zarr",
        "campos (500, 50, 33)\np, uz, von Mises")
    box(77, 36, 22, 14, "Partição 70/15/15",
        "350/75/75 (semente 42)\npartição única para\ntodos os modelos")
    arrow(23, 43, 27, 43)
    arrow(49, 43, 53, 43)
    arrow(73, 43, 77, 43)

    # Linha 2: treino e avaliação
    box(1, 17, 30, 14, "Treinamento dos cinco modelos",
        "FNO, PINN, GP, MLP e RF\nHPO Optuna (TPE, semente 42)")
    box(35, 17, 30, 14, "Avaliação única no teste",
        "R², L2, MAE, RMSE, t. inferência\n+ validação analítica (Terzaghi)")
    box(69, 17, 30, 14, "Análises",
        "UQ (GP posterior, MC Dropout)\nXAI (SHAP, LIME) e Sobol")
    arrow(88, 36, 24, 31.4)
    arrow(31, 24, 35, 24)
    arrow(65, 24, 69, 24)

    # Linha 3: MLOps
    box(1, 1, 98, 11, "Rastreabilidade e reprodutibilidade",
        "MLflow (experimentos e artefatos)  ·  DVC (versionamento de dados/modelos)"
        "  ·  Dagster (orquestração)  ·  MinIO (remoto S3)", fc="#f2f2f2")
    arrow(16, 17, 16, 12.4)
    arrow(50, 17, 50, 12.4)
    arrow(84, 17, 84, 12.4)

    fig.savefig(path, bbox_inches="tight", facecolor="white")
    plt.close(fig)


# ---------------------------------------------------------------------------
# Figura da validação analítica do resolvedor (Resultados e Discussão).
# Gráfico próprio deste TCC: erro L2 relativo na malha mais fina de cada caso,
# lido dos resumos das validações em resultados/{terzaghi,mandel,cryer}.
# ---------------------------------------------------------------------------
def render_validacao_figure(path: Path) -> None:
    import json
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    def jl(caso):
        with open(RES / caso / "summary.json", encoding="utf-8") as fh:
            return json.load(fh)

    ter, man, cry = jl("terzaghi"), jl("mandel"), jl("cryer")
    casos = [
        ("Terzaghi\n(coluna 1D)", 100 * ter["convergence"]["l2_aggregate"][-1]),
        ("Mandel\n(2D)", 100 * man["finest_l2_aggregate"]),
        ("Cryer\n(pressão central)", 100 * cry["finest_l2_center"]),
        ("Cryer\n(perfis radiais)", 100 * cry["finest_l2_radial_aggregate"]),
    ]
    plt.rcParams.update({"font.family": "Arial", "font.size": 10,
                         "axes.labelsize": 11, "xtick.labelsize": 9,
                         "ytick.labelsize": 9, "axes.grid": False})
    fig, ax = plt.subplots(figsize=(6.4, 3.4), dpi=300)
    xs = range(len(casos))
    vals = [v for _, v in casos]
    ax.bar(xs, vals, width=0.58, color="#1b4f72", edgecolor="black",
           linewidth=0.6)
    for x, v in zip(xs, vals):
        ax.text(x, v + 0.05, f"{v:.2f}%".replace(".", ","), ha="center",
                va="bottom", fontsize=9)
    ax.axhline(2.0, color="#b03a2e", lw=1.2, ls="--")
    ax.text(len(casos) - 0.55, 2.05, "critério de aceitação: 2%",
            ha="right", va="bottom", fontsize=9, color="#b03a2e")
    ax.set_xticks(list(xs))
    ax.set_xticklabels([c for c, _ in casos])
    ax.set_ylim(0, 2.5)
    ax.set_yticks([0, 0.5, 1.0, 1.5, 2.0, 2.5])
    ax.set_yticklabels(["0", "0,5", "1,0", "1,5", "2,0", "2,5"])
    ax.set_ylabel("Erro L2 relativo na malha\nmais fina [%]")
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color("black")
        ax.spines[side].set_linewidth(1.5)
    ax.tick_params(width=1.5, color="black")
    fig.savefig(path, bbox_inches="tight", facecolor="white")
    plt.close(fig)


# ---------------------------------------------------------------------------
# Utilitários de formatação (normas USP/Esalq)
# ---------------------------------------------------------------------------
TOKEN = re.compile(r"(\*\*.+?\*\*|~.+?~|\^.+?\^|@@.+?@@)", re.S)


def add_runs(p, text, size=11, name="Arial", italic_all=False):
    """Adiciona runs com mini-marcação: **negrito**, ~subscrito~, ^sobrescrito^,
    @@itálico@@. Aspas retas em pares viram aspas curvas, como no template."""
    text = re.sub(r'"([^"]*)"', "“\\1”", text)
    for tok in TOKEN.split(text):
        if not tok:
            continue
        if tok.startswith("**"):
            run = p.add_run(tok[2:-2]); run.bold = True
        elif tok.startswith("@@"):
            run = p.add_run(tok[2:-2]); run.italic = True
        elif tok.startswith("~"):
            run = p.add_run(tok[1:-1]); run.font.subscript = True
        elif tok.startswith("^"):
            run = p.add_run(tok[1:-1]); run.font.superscript = True
        else:
            run = p.add_run(tok)
        if italic_all:
            run.italic = True
        run.font.name = name
        run.font.size = Pt(size)
        run.font.color.rgb = RGBColor(0, 0, 0)
    return p


def para(doc, text="", align=JUST, spacing=1.5, indent=Cm(1.25), size=11,
         space_after=0, keep_next=False):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.alignment = align
    pf.line_spacing = spacing
    pf.first_line_indent = indent
    pf.space_before = Pt(0)
    pf.space_after = Pt(space_after)
    if keep_next:
        pf.keep_with_next = True
    if text:
        add_runs(p, text, size=size)
    return p


def blank(doc, spacing=1.5, force=False):
    """Linha em branco. Se o último parágrafo já for uma linha em branco,
    reaproveita-o (com o maior espaçamento) em vez de empilhar duas, para que
    figuras, tabelas e títulos fiquem separados por uma única linha. A folha
    de rosto usa force=True para os dois espaços entre título e autores."""
    if not force:
        body = doc.element.body
        last = None
        for el in reversed(body):
            if el.tag == qn("w:sectPr"):
                continue
            last = el
            break
        if (last is not None and last.tag == qn("w:p")
                and not "".join(t.text or "" for t in last.iter(qn("w:t"))).strip()
                and last.find(".//" + qn("w:drawing")) is None
                and last.find(".//" + qn("w:br")) is None
                and last.find(".//" + qn("w:sectPr")) is None):
            from docx.text.paragraph import Paragraph
            p = Paragraph(last, doc._body)
            if (p.paragraph_format.line_spacing or 0) < spacing:
                p.paragraph_format.line_spacing = spacing
            return p
    return para(doc, "", align=LEFT, spacing=spacing, indent=None)


def heading(doc, text, pre_blank=True):
    """Título de seção: negrito, à esquerda, sem numeração."""
    if pre_blank:
        blank(doc)
    p = para(doc, f"**{text}**", align=LEFT, spacing=1.5, indent=None,
             keep_next=True)
    blank(doc)
    return p


def subheading(doc, text, pre_blank=True):
    """Subtítulo: negrito, recuo 1,25 cm, sem numeração."""
    if pre_blank:
        blank(doc)
    p = para(doc, f"**{text}**", align=LEFT, spacing=1.5, indent=Cm(1.25),
             keep_next=True)
    blank(doc)
    return p


def code_block(doc, code):
    """Código-fonte em fonte monoespaçada 9 pt, espaçamento simples."""
    lines = code.rstrip("\n").split("\n")
    for i, line in enumerate(lines):
        p = doc.add_paragraph()
        pf = p.paragraph_format
        pf.alignment = LEFT
        pf.line_spacing = 1.0
        pf.first_line_indent = Cm(0)
        pf.left_indent = Cm(0.6)
        pf.space_before = Pt(0)
        pf.space_after = Pt(0)
        # Mantém apenas o início do bloco preso ao rótulo; blocos longos
        # podem quebrar de página sem deixar lacunas grandes
        if i < 2:
            pf.keep_with_next = True
        run = p.add_run(line if line else " ")
        run.font.name = "Consolas"
        run.font.size = Pt(9)
        run.font.color.rgb = RGBColor(0, 0, 0)
        rpr = run._element.get_or_add_rPr()
        rf = rpr.find(qn("w:rFonts"))
        if rf is None:
            rf = OxmlElement("w:rFonts"); rpr.append(rf)
        rf.set(qn("w:ascii"), "Consolas")
        rf.set(qn("w:hAnsi"), "Consolas")
        rf.set(qn("w:cs"), "Consolas")


# ---------------------------------------------------------------------------
# Equações no formato do editor de equações do Word (OMML, m:oMath).
# A mini-marcação ~sub~ e ^sup^ vira m:sSub/m:sSup; as letras isoladas
# (variáveis) saem em itálico e números, operadores e nomes de função
# (exp, MAE, RMSE, L2) saem retos, todos em Arial 11 preta (Manual, 15.3).
# Observação: o LibreOffice (conversor do PDF) importa o OMML para o seu
# editor de fórmulas e desenha com a fonte padrão dele (serifada); no Word
# cada run leva w:rFonts Arial (conferir a aparência ao abrir no Word).
# ---------------------------------------------------------------------------
_EQ_PLAIN_WORDS = re.compile(r"[A-Za-z]{2,}\d*|L2")
_EQ_ITALIC_SUB = {"i", "j", "φ"}


def _m_el(tag):
    return OxmlElement(f"m:{tag}")


def _m_run(text, italic):
    r = _m_el("r")
    mrpr = _m_el("rPr")
    # Esquema OMML: m:nor e m:sty são mutuamente exclusivos em m:rPr.
    if italic:
        sty = _m_el("sty")              # variável: itálico
        sty.set(qn("m:val"), "i")
        mrpr.append(sty)
    else:
        # texto normal (reto): o LibreOffice ignora m:sty="p", mas respeita
        # m:nor; no Word o efeito é o mesmo (reto, na fonte do run)
        mrpr.append(_m_el("nor"))
    r.append(mrpr)
    wrpr = OxmlElement("w:rPr")
    rf = OxmlElement("w:rFonts")
    for a in ("ascii", "hAnsi", "cs"):
        rf.set(qn(f"w:{a}"), "Arial")
    wrpr.append(rf)
    if italic:
        wrpr.append(OxmlElement("w:i"))
    col = OxmlElement("w:color"); col.set(qn("w:val"), "000000")
    wrpr.append(col)
    for tag in ("w:sz", "w:szCs"):
        sz = OxmlElement(tag); sz.set(qn("w:val"), "22")
        wrpr.append(sz)
    r.append(wrpr)
    t = _m_el("t")
    t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    t.text = text
    r.append(t)
    return r


def _eq_atoms(text):
    """Quebra texto puro em átomos (texto, itálico)."""
    atoms, i = [], 0
    while i < len(text):
        m = _EQ_PLAIN_WORDS.match(text, i)
        if m:
            atoms.append((m.group(0), False)); i = m.end(); continue
        ch = text[i]
        atoms.append((ch, ch.isalpha() and ch not in "ΣΔ"))
        i += 1
    return atoms


def _eq_group(atoms):
    """Agrupa átomos consecutivos de mesmo estilo em runs OMML."""
    out, buf, cur = [], "", None
    for txt, it in atoms:
        if cur is None or it == cur:
            buf += txt; cur = it
        else:
            out.append(_m_run(buf, cur)); buf, cur = txt, it
    if buf:
        out.append(_m_run(buf, cur))
    return out


def omml(text):
    """Converte a mini-marcação da equação em um elemento m:oMath."""
    omath = _m_el("oMath")
    items = []                           # lista de átomos ou elementos prontos
    for tok in TOKEN.split(text):
        if not tok:
            continue
        if tok[0] in "~^" and tok[-1] == tok[0]:
            inner = tok[1:-1]
            # base: último átomo (com a plica ′ junto da letra anterior)
            base = [items.pop()]
            if base[0][0] == "′" and items and isinstance(items[-1], tuple):
                base.insert(0, items.pop())
            kind = "sSub" if tok[0] == "~" else "sSup"
            el = _m_el(kind)
            e = _m_el("e")
            for r in _eq_group(base):
                e.append(r)
            part = _m_el("sub" if kind == "sSub" else "sup")
            ital = inner in _EQ_ITALIC_SUB
            part.append(_m_run(inner, ital))
            el.append(e); el.append(part)
            items.append(el)
        else:
            items.extend(_eq_atoms(tok))
    pend = []
    for it in items:
        if isinstance(it, tuple):
            pend.append(it)
        else:
            for r in _eq_group(pend):
                omath.append(r)
            pend = []
            omath.append(it)
    for r in _eq_group(pend):
        omath.append(r)
    return omath


def equation(doc, text, num):
    """Equação OMML com número entre parênteses na margem direita."""
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.alignment = LEFT
    pf.line_spacing = 1.5
    pf.first_line_indent = Cm(0)
    pf.left_indent = Cm(1.25)
    pf.space_before = Pt(0)
    pf.space_after = Pt(0)
    pf.tab_stops.add_tab_stop(Cm(16.0), WD_TAB_ALIGNMENT.RIGHT)
    p._p.append(omml(text))
    tail = p.add_run(f"\t({num})")
    tail.font.name = "Arial"; tail.font.size = Pt(11)
    tail.font.color.rgb = RGBColor(0, 0, 0)
    return p


def figure(doc, img_path, width_cm, caption, fonte):
    img_path = Path(img_path)
    if not img_path.exists():
        raise FileNotFoundError(img_path)
    blank(doc, spacing=1.0)
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.alignment = CENTER
    pf.line_spacing = 1.0
    pf.first_line_indent = Cm(0)
    pf.space_before = Pt(0); pf.space_after = Pt(4)
    pf.keep_with_next = True
    run = p.add_run()
    run.add_picture(str(img_path), width=Cm(width_cm))
    cap = para(doc, caption, align=JUST, spacing=1.0, indent=None,
               keep_next=True)
    para(doc, fonte, align=JUST, spacing=1.0, indent=None)
    blank(doc, spacing=1.0)
    return cap


def _cell_borders_bottom(cell):
    tcPr = cell._tc.get_or_add_tcPr()
    tcB = OxmlElement("w:tcBorders")
    b = OxmlElement("w:bottom")
    b.set(qn("w:val"), "single"); b.set(qn("w:sz"), "8")
    b.set(qn("w:space"), "0"); b.set(qn("w:color"), "000000")
    tcB.append(b)
    tcPr.append(tcB)


def _table_borders(table):
    tbl = table._tbl
    tblPr = tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        if edge in ("top", "bottom"):
            el.set(qn("w:val"), "single"); el.set(qn("w:sz"), "8")
            el.set(qn("w:space"), "0"); el.set(qn("w:color"), "000000")
        else:
            el.set(qn("w:val"), "none"); el.set(qn("w:sz"), "0")
            el.set(qn("w:space"), "0"); el.set(qn("w:color"), "auto")
        borders.append(el)
    tblPr.append(borders)


def usp_table(doc, title, headers, rows, widths_cm, body_aligns, fonte,
              size=11, keep_together=True):
    """Tabela no padrão USP/Esalq: título acima, bordas apenas horizontais
    (topo e base do cabeçalho e fim da tabela), sem cores nem negrito."""
    blank(doc, spacing=1.0)
    para(doc, title, align=JUST, spacing=1.0, indent=None, keep_next=True)
    t = doc.add_table(rows=1 + len(rows), cols=len(headers))
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    tblPr = t._tbl.tblPr
    layout = OxmlElement("w:tblLayout")
    layout.set(qn("w:type"), "fixed")
    tblPr.append(layout)
    # grade de colunas explícita (twips) — LibreOffice/Word respeitam o tblGrid
    grid = t._tbl.find(qn("w:tblGrid"))
    for gc, w in zip(grid.findall(qn("w:gridCol")), widths_cm):
        gc.set(qn("w:w"), str(int(round(w * 566.93))))
    _table_borders(t)

    def fill(cell, text, align, width):
        cell.width = Cm(width)
        p = cell.paragraphs[0]
        pf = p.paragraph_format
        pf.alignment = align
        pf.line_spacing = 1.0
        pf.space_before = Pt(1); pf.space_after = Pt(1)
        pf.first_line_indent = Cm(0)
        add_runs(p, text, size=size)

    for j, h in enumerate(headers):
        fill(t.rows[0].cells[j], h, LEFT if j == 0 else CENTER, widths_cm[j])
        _cell_borders_bottom(t.rows[0].cells[j])
    for i, row in enumerate(rows):
        for j, val in enumerate(row):
            al = LEFT if j == 0 else body_aligns[j]
            fill(t.rows[i + 1].cells[j], val, al, widths_cm[j])
    for i, r in enumerate(t.rows):
        trPr = r._tr.get_or_add_trPr()
        cs = OxmlElement("w:cantSplit")
        trPr.append(cs)
        if i == 0:
            th = OxmlElement("w:tblHeader")
            trPr.append(th)
        # mantém a tabela inteira na mesma página (exceto a última linha)
        if keep_together and i < len(t.rows) - 1:
            for c in r.cells:
                for pp in c.paragraphs:
                    pp.paragraph_format.keep_with_next = True
    para(doc, fonte, align=JUST, spacing=1.0, indent=None)
    blank(doc, spacing=1.0)
    return t


def page_break(doc):
    from docx.enum.text import WD_BREAK
    p = doc.add_paragraph()
    p.paragraph_format.line_spacing = 1.0
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.add_run().add_break(WD_BREAK.PAGE)


# ---------------------------------------------------------------------------
# Montagem do documento
# ---------------------------------------------------------------------------
# Subtítulos comuns à Implementação e a Resultados e Discussão, na mesma
# ordem (Manual 16.5: os subtítulos de R&D correspondem aos da Metodologia).
SUBTITULOS = [
    "Conjunto de dados e validação do resolvedor",
    "Modelos substitutos, treinamento e desempenho comparativo",
    "Validação analítica dos substitutos",
    "Quantificação de incerteza",
    "Explicabilidade",
    "Análise de sensibilidade global com índices de Sobol",
    "Infraestrutura de reprodutibilidade",
    "Síntese comparativa e limitações",
]

# Linhas de fonte (Manual, Tab. 7 e 9): "Dados originais" na Metodologia
# (aqui, a Implementação) e "Resultados originais" em Resultados e Discussão.
FONTE_DADOS = "Fonte: Dados originais da pesquisa"
FONTE_RES = "Fonte: Resultados originais da pesquisa"


def main():
    fig_pipeline = ASSETS / "ds-00-pipeline.png"
    render_pipeline_figure(fig_pipeline)
    fig_validacao = ASSETS / "ds-01-validacao-resolvedor.png"
    render_validacao_figure(fig_validacao)

    work = OUT
    work.parent.mkdir(exist_ok=True)
    shutil.copyfile(TPL, work)
    doc = docx.Document(str(work))

    # Cabeçalho do template: preenche curso e ano da defesa no próprio run,
    # sem alterar a estrutura de cabeçalho/rodapé (numeração preservada)
    filled_header = False
    for p in doc.sections[0].header.paragraphs:
        for run in p.runs:
            if "(Nome do curso)" in run.text:
                # Separador por hífen, como manda o texto do Manual (16.1:
                # "separado por um hífen"); o template usa meia-risca.
                run.text = " Data Science e Analytics - 2026"
                filled_header = True
    assert filled_header, "Placeholder do cabeçalho não encontrado"
    header_txt = " ".join(p.text for p in doc.sections[0].header.paragraphs)
    assert not re.search("[\\u2013\\u2014]", header_txt), header_txt

    # Normal = Arial 11 preto (base do template preservada)
    normal = doc.styles["Normal"]
    normal.font.name = "Arial"
    normal.font.size = Pt(11)
    normal.font.color.rgb = RGBColor(0, 0, 0)

    # Remove TODO o conteúdo-guia do template (o sectPr é preservado)
    for p in list(doc.paragraphs):
        p._element.getparent().remove(p._element)

    # Título oficial do projeto de pesquisa aprovado (não alterar sem o
    # orientador; a evolução do escopo é discutida nas Considerações Iniciais).
    # Caixa de sentença: maiúscula só na primeira letra e em nomes próprios
    # (Manual, 16.1 e 16.2).
    TITULO = ("Modelos neurais para poroelasticidade 3D a partir de "
              "simulações geradas no FEniCSx")
    assert len(TITULO.split()) <= 15, "Título com mais de 15 palavras"

    # Propriedades do arquivo. Sem isto o .docx (e o PDF exportado a partir
    # dele) herda do template a autoria "thiago", o título vazio e a data de
    # modificação de setembro de 2025, metadados que contradizem a autoria e
    # a data do trabalho entregue.
    cp = doc.core_properties
    cp.title = TITULO
    cp.author = AUTOR
    cp.last_modified_by = AUTOR
    cp.subject = SUBJECT
    cp.keywords = KEYWORDS
    cp.category = "Trabalho de Conclusão de Curso"
    cp.comments = ""
    agora = datetime.now()
    cp.created = agora
    cp.modified = agora
    cp.revision = 1

    # ----------------------------------------------------- Folha de rosto --
    para(doc, f"**{TITULO}**", align=CENTER, spacing=1.0, indent=None)
    blank(doc, 1.0)
    blank(doc, 1.0, force=True)
    para(doc, "Luís Gustavo Picolo¹*; Thiago Gentil Ramires²",
         align=CENTER, spacing=1.0, indent=None)
    blank(doc, 1.0)
    para(doc, "¹* Engenheiro. E-mail autor correspondente: "
              "luisgpicolo@gmail.com",
         align=LEFT, spacing=1.0, indent=None, size=9)
    # Formato do template: "Titulação. Instituição (opcional). E-mail: ...",
    # sem ponto final. O e-mail do orientador precisa ser informado pelo
    # autor em ORIENTADOR_EMAIL (não é inventado pelo script).
    linha_orient = f"² {ORIENTADOR_TITULACAO}. {ORIENTADOR_INSTITUICAO}"
    if ORIENTADOR_EMAIL:
        linha_orient += f". E-mail: {ORIENTADOR_EMAIL}"
    else:
        print("AVISO: ORIENTADOR_EMAIL vazio; a linha do orientador sai sem "
              "e-mail (Manual 16.1 exige 'E-mail: ...').")
    para(doc, linha_orient, align=LEFT, spacing=1.0, indent=None, size=9)
    page_break(doc)

    # ------------------------------------------------------------- Resumo --
    para(doc, f"**{TITULO}**", align=CENTER, spacing=1.0, indent=None)
    blank(doc, 1.0)
    para(doc, "**Resumo**", align=LEFT, spacing=1.0, indent=None,
         keep_next=True)
    blank(doc, 1.0)
    resumo = (
        "Simulações de poroelasticidade baseadas nas equações de Biot mostraram-se "
        "essenciais em geotecnia e engenharia de reservatórios, mas o custo do Método "
        "dos Elementos Finitos restringiu estudos paramétricos e aplicações "
        "interativas. Este trabalho "
        "treinou, comparou e validou cinco modelos substitutos de "
        "aprendizado de máquina (Operador Neural de Fourier, rede neural informada pela "
        "física, processo gaussiano, perceptron multicamadas e floresta aleatória) para a "
        "consolidação poroelástica tridimensional, a partir de 500 simulações geradas no "
        "FEniCSx por um resolvedor validado contra as soluções analíticas de Terzaghi, "
        "Mandel e Cryer com erro L2 inferior a 2%. Os cinco parâmetros constitutivos foram "
        "amostrados por hipercubo latino, e os campos de pressão de poro, deslocamento e "
        "tensão de von Mises foram particionados em 70/15/15, com otimização bayesiana de "
        "hiperparâmetros. Os cinco modelos atenderam aos critérios de aceitação "
        "(R² ≥ 0,90 e erro L2 relativo ≤ 10% por variável). O processo "
        "gaussiano dominou a fronteira de Pareto entre acurácia "
        "e tempo, com erro agregado de 0,21%, aceleração de 4.559 vezes, "
        "incerteza posterior correlacionada à distância da borda do domínio "
        "(correlações de Spearman de 0,62 a 0,82) e explicações coerentes com a física de "
        "Biot. A análise de sensibilidade de Sobol confirmou o módulo de Young como parâmetro "
        "dominante do recalque e revelou a migração da influência da permeabilidade para o "
        "tempo de consolidação. Em problemas paramétricos de baixa dimensão intrínseca, "
        "métodos de núcleo com incerteza nativa foram a escolha preferencial para apoiar "
        "decisões de engenharia em tempo quase real, pois indicaram quando acionar o "
        "resolvedor completo."
    )
    n_words = len(resumo.split())
    assert n_words <= 250, f"Resumo com {n_words} palavras (máx. 250)"
    para(doc, resumo, align=JUST, spacing=1.0, indent=None)
    para(doc, "**Palavras-chave:** consolidação; equações de Biot; processo "
              "gaussiano; quantificação de incerteza; análise de "
              "sensibilidade.",
         align=JUST, spacing=1.0, indent=None)

    # ------------------------------------------- Considerações Iniciais ----
    heading(doc, "Considerações Iniciais")
    para(doc,
         "Simulações numéricas de poroelasticidade baseadas nas equações de Biot (Biot, "
         "1941) são amplamente empregadas em engenharia geotécnica, exploração de petróleo e "
         "biomecânica para prever o comportamento acoplado entre a deformação do esqueleto "
         "sólido e o fluxo de fluido em meios porosos (Wang, 2000). A resolução dessas "
         "equações pelo Método dos Elementos Finitos [MEF], implementada em bibliotecas como "
         "o FEniCSx (Baratta et al., 2023), oferece alta acurácia, porém demanda tempos de "
         "processamento que inviabilizam estudos paramétricos com centenas de cenários e "
         "aplicações interativas nas quais o usuário explora combinações de propriedades do "
         "material em tempo próximo do real.")
    para(doc,
         "Modelos substitutos (\"surrogates\") de aprendizado de máquina têm sido propostos "
         "para contornar esse gargalo. O Operador Neural de Fourier [FNO], introduzido por "
         "Li et al. (2021), aprende o mapeamento entre parâmetros de entrada e campos de "
         "saída no domínio espectral, com acelerações da ordem de mil vezes em relação a "
         "resolvedores numéricos (\"solvers\"), enquanto arquiteturas como o DeepONet "
         "aprendem operadores entre espaços de funções (Lu et al., 2021), família que "
         "Kovachki et al. (2023) formalizaram como operadores neurais. De forma "
         "complementar, as Redes Neurais "
         "Informadas pela Física [PINN], propostas por Raissi et al. (2019), incorporam o "
         "resíduo das equações diferenciais parciais na função de perda, estratégia já "
         "aplicada às equações de Biot (Kadeethum et al., 2021). Paralelamente, métodos "
         "clássicos de aprendizado supervisionado, como o Processo Gaussiano [GP], o "
         "Perceptron Multicamadas [MLP] e a Floresta Aleatória [RF], oferecem alternativas "
         "interpretáveis, com quantificação de incerteza nativa no caso do GP (Rasmussen e "
         "Williams, 2006).")
    para(doc,
         "Apesar desses avanços, a literatura carece de comparações sistemáticas entre as "
         "famílias de modelos substitutos (operadores neurais, redes informadas pela física "
         "e métodos clássicos) para o problema tridimensional de Biot, com dados gerados "
         "por um resolvedor validado contra soluções analíticas. Este trabalho preencheu "
         "essa lacuna por meio de um fluxo completo de ciência de dados: geração de dados "
         "sintéticos no FEniCSx, engenharia de atributos, treinamento e comparação de cinco "
         "modelos, quantificação de incerteza, explicabilidade, análise de sensibilidade e "
         "validação final contra soluções analíticas de referência, com rastreamento "
         "integral dos experimentos.")
    para(doc,
         "Quanto à finalidade de uso dos algoritmos, tratou-se de análise supervisionada "
         "(\"supervised learning\") de regressão com múltiplas saídas: os cinco modelos "
         "aprenderam o mapeamento dos cinco parâmetros constitutivos do material para os "
         "campos espaço-temporais de pressão de poro, deslocamento vertical e tensão de von "
         "Mises, com técnicas de aprendizado profundo (\"deep learning\") nos casos do FNO e "
         "da PINN. Como limitação, os substitutos treinados valem apenas na geometria e nas "
         "faixas paramétricas do conjunto de treinamento, isto é, na coluna de consolidação "
         "tridimensional lateralmente confinada, e não substituem o resolvedor em "
         "geometrias arbitrárias.")
    para(doc,
         "O título preserva o registrado no projeto de pesquisa aprovado, centrado nos "
         "modelos neurais. Durante a execução, o escopo evoluiu para comparar esses modelos "
         "(FNO, PINN e MLP) com linhas de base clássicas não neurais (GP e RF), condição "
         "necessária para avaliar com rigor quando operadores neurais são de fato "
         "vantajosos. Como discutido nos resultados, foi uma dessas linhas de base que "
         "apresentou o melhor desempenho.")
    para(doc,
         "O objetivo deste trabalho foi treinar, comparar e validar modelos substitutos de "
         "aprendizado de máquina para as equações de poroelasticidade de Biot em três "
         "dimensões, utilizando como dados de treinamento simulações geradas no FEniCSx e "
         "adotando quatro critérios de êxito: (i) treinar e comparar ao menos cinco "
         "abordagens (FNO, PINN, GP, MLP e RF) por meio de R², erro L2 relativo, erro "
         "absoluto médio [MAE], raiz do erro quadrático médio [RMSE] e tempo de inferência; "
         "(ii) validar os modelos contra as soluções analíticas de Terzaghi, Mandel e Cryer; "
         "(iii) quantificar a influência dos parâmetros de entrada com índices de Sobol; e "
         "(iv) garantir a reprodutibilidade integral do fluxo de dados, da geração ao "
         "rastreamento de experimentos.")

    # ---------------------- Implementação de Algoritmos de ML --------------
    # Os subtítulos desta seção e os de Resultados e Discussão são os mesmos,
    # na mesma ordem (Manual, 16.5): SUBTITULOS abaixo.
    heading(doc, "Implementação de Algoritmos de Machine Learning")
    para(doc,
         "Esta pesquisa caracterizou-se como aplicada quanto à finalidade, quantitativa "
         "quanto à natureza dos dados e explicativa quanto aos objetivos, com delineamento "
         "de Implementação de Algoritmo de \"Machine Learning\" apoiado em experimentação "
         "computacional (Gil, 2002), e inseriu-se nas linhas de aprendizado de máquina "
         "supervisionado, redes neurais e modelos de simulação do curso de Data Science e "
         "Analytics. Os dados utilizados foram simulados, gerados por procedimentos "
         "físico-matemáticos bem definidos (as equações de Biot com parâmetros amostrados "
         "de distribuições uniformes e log-uniformes dentro de faixas fisicamente "
         "plausíveis), e estão descritos em detalhe nesta seção. A pesquisa não envolveu "
         "seres humanos, direta ou indiretamente, nem seus dados ou materiais biológicos, "
         "tampouco animais ou risco ambiental: utilizou somente dados simulados e "
         "informações de domínio público (literatura científica e programas de código "
         "aberto), hipótese do inciso III do parágrafo único do artigo 1º da Resolução "
         "nº 510, de 2016, do Conselho Nacional de Saúde (Brasil, 2016). Por isso, "
         "dispensou a submissão ao Comitê de Ética em Pesquisa [CEP].")
    para(doc,
         "A Figura 1 apresenta a visão geral do fluxo de processamento implementado. O "
         "resolvedor de elementos finitos, previamente validado contra três soluções "
         "analíticas, gerou o conjunto de dados no formato \"Hierarchical Data Format\" "
         "versão 5 [HDF5], convertido para Zarr e particionado de forma fixa; os cinco "
         "modelos foram treinados com otimização de hiperparâmetros e avaliados uma única "
         "vez no conjunto de teste, seguidos das análises de incerteza, explicabilidade e "
         "sensibilidade; todas as etapas foram rastreadas e versionadas.")
    figure(doc, fig_pipeline, 15.5,
           "Figura 1. Fluxo de dados e de experimentação implementado, da geração das "
           "simulações à análise dos modelos",
           FONTE_DADOS)

    subheading(doc, SUBTITULOS[0])
    para(doc,
         "O conjunto de dados foi gerado pelo resolvedor BiotSolver da plataforma Poro3D, "
         "implementado sobre o FEniCSx/DOLFINx 0.9.0 (Baratta et al., 2023) com elementos "
         "mistos de Taylor-Hood (interpolação quadrática P2 para deslocamento e linear P1 "
         "para pressão) e integração temporal por Euler implícito monolítico. O resolvedor "
         "tratou a forma acoplada das equações de Biot, composta pelo equilíbrio mecânico "
         "quase estático, eq. (1), e pelo balanço de massa do fluido, eq. (2):")
    equation(doc, "∇·σ′(u) − α∇p = 0", 1)
    equation(doc, "∂/∂t (p/M + α∇·u) − ∇·[(k/μ~f~) ∇p] = 0", 2)
    para(doc,
         "em que: u é o vetor de deslocamentos [m]; σ′ é o tensor de tensões efetivas [Pa]; "
         "p é a pressão de poro [Pa]; α é o coeficiente de Biot; M é o módulo de Biot [Pa]; "
         "k é a permeabilidade intrínseca [m²]; e μ~f~ é a viscosidade dinâmica do fluido "
         "[Pa·s].", indent=None)
    para(doc,
         "Antes da geração do conjunto de dados, o resolvedor foi validado contra as três "
         "soluções analíticas clássicas de consolidação: Terzaghi (1943), unidimensional; "
         "Mandel (1953), bidimensional; e Cryer (1963), esférica tridimensional. O critério "
         "de aceitação foi erro L2 relativo inferior a 2% na malha mais fina, com malha "
         "[1,1,32] no caso de Terzaghi, [48,1,8] no de Mandel (15,7 mil graus de "
         "liberdade) e malha de oitante com h = R/8 no de Cryer, avaliado neste último "
         "tanto na curva de pressão central quanto nos perfis radiais. A validação "
         "estabeleceu a rastreabilidade da fonte de dados, pois todos os campos aprendidos "
         "pelos modelos passaram a derivar de um gerador numérico com erro conhecido e "
         "controlado. Desde setembro de 2026, essa verificação tornou-se automática: um "
         "fluxo de integração contínua passou a executar o resolvedor dentro do contêiner "
         "oficial dolfinx/dolfinx:v0.9.0 a cada alteração do repositório e a reprovar a "
         "mudança que degradasse a física, exigindo resíduo relativo do sistema linear "
         "inferior a 10^-8^, erro L2 relativo inferior a 1,5% frente à solução em série nas "
         "três variáveis de saída, redução monotônica do erro sob refinamento e pressão de "
         "poro positiva sob compressão, verificada sem casamento de sinal.")
    para(doc,
         "Cada amostra do conjunto de dados correspondeu a uma combinação única de cinco "
         "parâmetros constitutivos, amostrados por Amostragem por Hipercubo Latino [LHS] "
         "(McKay et al., 1979) com semente 42, garantindo cobertura uniforme do espaço "
         "paramétrico. A Tabela 1 apresenta as faixas adotadas e a interpretação física de "
         "cada uma. A permeabilidade e o módulo de Young foram amostrados em escala "
         "logarítmica por abrangerem, respectivamente, três décadas e 1,7 década; em escala "
         "linear, metade das amostras cairia na década superior de cada faixa, o que "
         "empobreceria a cobertura dos materiais menos permeáveis e menos rígidos.")
    usp_table(
        doc,
        "Tabela 1. Parâmetros de entrada do gerador, faixas da amostragem por hipercubo "
        "latino e interpretação física de cada faixa",
        ["Parâmetro", "Símbolo", "Faixa", "Amostragem", "Interpretação física"],
        [
            ["Permeabilidade intrínseca [m²]", "k", "10^-15^ a 10^-12^",
             "log-uniforme",
             "de siltes e arenitos pouco permeáveis a areias limpas"],
            ["Módulo de Young [GPa]", "E", "1 a 50", "log-uniforme",
             "de solos muito rígidos e rochas brandas a rochas competentes"],
            ["Coeficiente de Poisson", "ν", "0,10 a 0,40", "uniforme",
             "faixa elástica usual de solos e rochas"],
            ["Coeficiente de Biot", "α", "0,50 a 1,00", "uniforme",
             "de rocha rígida pouco acoplada ao limite de grãos "
             "incompressíveis (α = 1)"],
            ["Porosidade", "φ", "0,05 a 0,40", "uniforme",
             "de rochas compactas a solos e arenitos porosos"],
        ],
        [3.4, 1.9, 2.7, 2.8, 5.2],
        [LEFT, CENTER, WD_ALIGN_PARAGRAPH.RIGHT, CENTER, JUST],
        FONTE_DADOS)
    para(doc,
         "A Figura 2 apresenta a matriz de pares dos 500 pontos amostrados no espaço da "
         "amostragem (log~10~(k), log~10~(E), ν, α e φ): as projeções bidimensionais não "
         "exibem lacunas nem aglomerações, e as marginais na diagonal são aproximadamente "
         "uniformes, como esperado do hipercubo latino. Os 75 pontos do conjunto de teste, "
         "destacados, espalham-se por todo o espaço, de modo que a avaliação final não "
         "privilegiou nenhuma região do domínio paramétrico.")
    figure(doc, RENDERS / "ml_lhs_cobertura_pares.png", 12.5,
           "Figura 2. Matriz de pares dos 500 pontos da amostragem por hipercubo latino "
           "no espaço dos cinco parâmetros, com o conjunto de teste destacado",
           FONTE_DADOS)
    para(doc,
         "Foram executadas 500 simulações de consolidação tridimensional em uma coluna de "
         "1 m × 1 m × 1 m, lateralmente confinada, com carga de 1 MPa no topo drenado, malha "
         "[4,4,32] de tetraedros e 50 passos de tempo uniformes até o tempo adimensional "
         "T~v~ = 2,0. A adimensionalização do tempo seguiu a teoria da consolidação: o "
         "coeficiente de consolidação c~v~, eq. (3), converte o tempo físico t no fator "
         "tempo T~v~, eq. (4):")
    equation(doc, "c~v~ = (k/μ~f~) / (1/M + α²/M~oed~)", 3)
    equation(doc, "T~v~ = c~v~ t / H²", 4)
    para(doc,
         "em que: M~oed~ = E(1 − ν)/[(1 + ν)(1 − 2ν)] é o módulo edométrico [Pa]; H é a "
         "altura de drenagem [m]; e t é o tempo físico [s].", indent=None)
    para(doc,
         "O horizonte físico de cada simulação, T = 2H²/c~v~, foi portanto recalculado por "
         "amostra e variou de 0,19 s a 1.167 s. Assim, todas as amostras compartilharam a "
         "mesma grade adimensional de 50 valores de T~v~, decisão que se mostrou "
         "determinante na análise de sensibilidade. Nenhuma das 500 execuções falhou. Os "
         "campos de pressão de poro, deslocamento vertical u~z~ e tensão de von Mises foram "
         "extraídos em uma linha de sondagem vertical com 33 pontos ao longo dos 50 "
         "instantes, produzindo três tensores de dimensão (500, 50, 33). O tempo médio de "
         "geração foi de 11,98 s por amostra na execução original (média consolidada de "
         "11,345 s registrada no arquivo final), valor adotado como referência para o "
         "cálculo das acelerações.")
    para(doc,
         "As convenções de sinal e de unidades foram fixadas nos metadados e seguidas por "
         "todo o fluxo de processamento: pressão de poro positiva em compressão, "
         "deslocamento vertical bruto do MEF (recalque negativo) e tensão de von Mises "
         "calculada da tensão efetiva. Como atributos de entrada dos modelos, os cinco "
         "parâmetros foram usados na forma da amostragem (log~10~(k) e log~10~(E), pelas "
         "faixas logarítmicas, e ν, α e φ lineares), o que tornou o espaço de atributos "
         "aproximadamente isotrópico e beneficiou tanto os núcleos de distância do GP "
         "quanto o condicionamento do treinamento neural.")
    para(doc,
         "Além dos campos completos, três alvos escalares de engenharia foram derivados "
         "de cada simulação: o recalque máximo (máximo de |u~z~| sobre a linha e o tempo, "
         "em metros), a pressão de poro máxima (em pascals) e o tempo até 90% de "
         "consolidação t~90~ (em segundos), calculado sobre a curva de recalque do MEF. "
         "Essa definição incluiu o recalque imediato não drenado, detalhe que se mostrou "
         "relevante na explicabilidade. Como o t~90~ varreu cerca de 5,1 décadas entre as "
         "amostras (de 0,0039 s a 476 s), os alvos escalares foram modelados em log~10~.")
    para(doc,
         "A Figura 3 ilustra uma amostra do conjunto (nº 141, pertencente ao teste, com "
         "horizonte físico T = 38,7 s) em cinco tempos adimensionais. Os perfis de pressão "
         "mostram a frente de drenagem avançando do topo drenado para a base impermeável, "
         "o deslocamento vertical cresce em módulo até o recalque final e a tensão de von "
         "Mises acompanha a transferência progressiva da carga do fluido para o esqueleto "
         "sólido. Cada amostra do conjunto de dados é uma história completa como essa, "
         "modulada pelos cinco parâmetros constitutivos.")
    figure(doc, RENDERS / "ml_amostra_exemplo_perfis.png", 16,
           "Figura 3. Perfis de pressão de poro (A), deslocamento vertical (B) e tensão "
           "de von Mises (C) da amostra nº 141 do conjunto de teste em cinco tempos "
           "adimensionais",
           FONTE_DADOS)
    para(doc,
         "Uma propriedade estrutural do conjunto de dados, central para a interpretação "
         "dos resultados, foi quantificada pela decomposição em valores singulares [SVD] "
         "dos campos achatados (500 amostras × 1.650 pontos da grade, normalizados pelo "
         "máximo de cada amostra). Como mostra a Figura 4, o espectro colapsa. Na pressão, "
         "o segundo valor singular vale 4,3 × 10^-7^ do primeiro, ou seja, o posto é "
         "numericamente igual a um; no deslocamento e na tensão de von Mises, o segundo "
         "modo retém cerca de 7% e 6% do primeiro e o terceiro já cai abaixo de 10^-6^, o "
         "que corresponde a posto efetivo dois. A causa é a adimensionalização da eq. (4) "
         "com horizonte proporcional a 1/c~v~: na grade (T~v~, z) comum, a forma da "
         "solução de consolidação é praticamente universal e os parâmetros modulam "
         "sobretudo amplitudes. Duas consequências orientaram o restante do trabalho: a "
         "redução de dimensionalidade dos campos com poucas componentes opera "
         "essencialmente sem perda, e o aprendizado reduz-se a poucas regressões suaves "
         "sobre cinco entradas, condição que, como discutido adiante, favorece métodos de "
         "núcleo sobre operadores neurais de milhões de parâmetros.")
    figure(doc, RENDERS / "ml_svd_espectro_campos.png", 12,
           "Figura 4. Espectro de valores singulares dos campos do conjunto de dados, "
           "normalizado pelo primeiro valor singular de cada variável",
           FONTE_DADOS)
    para(doc,
         "Os resultados foram escritos em arquivo HDF5 pré-alocado, com escritor único, "
         "marcadores de conclusão por amostra e descarga em disco a cada amostra, permitindo "
         "interrupção e retomada sem recomputação (\"checkpoint\"). Em seguida, o conjunto "
         "foi convertido para o formato Zarr, de leitura fragmentada eficiente durante o "
         "treinamento, pelo conversor do repositório (Código 1). Cada campo foi gravado "
         "com um fragmento (\"chunk\") por amostra no eixo principal, para que o "
         "carregador de dados buscasse uma amostra com uma única leitura de objeto, padrão "
         "adequado ao armazenamento em nuvem; os metadados foram consolidados para "
         "descoberta em uma única requisição, e a conversão foi verificada elemento a "
         "elemento contra o HDF5 de origem. O conjunto completo ocupou cerca de 12 MB tanto "
         "em HDF5 quanto no armazém Zarr, o que viabilizou o versionamento integral dos "
         "dados por conteúdo, descrito adiante. O particionamento foi de 70% para "
         "treinamento, 15% para validação e 15% para teste (350/75/75 amostras, semente "
         "42), persistido nos metadados e reutilizado de forma idêntica por todos os "
         "modelos. O protocolo de uso das partições foi estrito: todo ajuste, inclusive a "
         "Análise de Componentes Principais [PCA], os padronizadores e os hiperparâmetros, "
         "usou apenas o treino; toda seleção usou apenas a validação; e o teste foi tocado "
         "uma única vez, ao final, sem reajuste em treino e validação após a seleção. A "
         "escolha, conservadora, eliminou qualquer fuga de informação do teste para "
         "decisões de modelagem.")
    para(doc, "**Código 1.** Conversão HDF5 → Zarr com um fragmento por amostra "
              "(backend/solver/zarr_converter.py)",
         align=LEFT, spacing=1.0, indent=Cm(0.6), keep_next=True)
    code_block(doc, '''# Fragmentacao do dataset de treinamento FEM: um chunk por amostra
# LHS no eixo principal; arrays pequenos ficam em fragmento unico (-1).
_FEM_TRAINING_CHUNKS = {
    "pressure_fields": (1, -1, -1),       # (amostra, tempo, z)
    "displacement_fields": (1, -1, -1),
    "von_mises_fields": (1, -1, -1),
    "parameters": (-1, -1),
    "targets_settlement": (-1,),
    # ... demais alvos e coordenadas em fragmento unico
}

class ZarrConverter:
    def convert(self, zarr_path=None, chunks=None, preset="simulation"):
        effective_chunks = dict(_PRESETS[preset])
        store = _open_local_store(zarr_path)
        root = zarr.group(store=store, overwrite=True)
        with h5py.File(self.hdf5_path, "r") as f:
            self._copy_group(f, root, effective_chunks)  # datasets
            for key, value in f.attrs.items():           # atributos
                root.attrs[key] = _json_safe_attr(value)
        # metadados consolidados: descoberta em UMA requisicao remota
        zarr.consolidate_metadata(store)
        return zarr_path''')
    blank(doc, 1.0)

    subheading(doc, SUBTITULOS[1])
    para(doc,
         "O FNO (Li et al., 2021) aprende um operador entre espaços de funções por meio de "
         "convoluções globais no domínio espectral. O problema foi formulado sobre a grade "
         "(t, z) de 50 × 33. A entrada possuiu sete canais, formados pelos cinco parâmetros "
         "normalizados (k e E em log~10~) difundidos sobre a grade e pelas coordenadas de "
         "tempo normalizado e profundidade; a saída possuiu três canais (pressão, u~z~ e "
         "tensão de von Mises), padronizados com estatísticas do treino. O núcleo do "
         "modelo é a camada de convolução espectral, eq. (5), que aplica a transformada de "
         "Fourier ao campo de entrada, multiplica apenas os modos de menor frequência por "
         "pesos complexos aprendíveis e retorna ao domínio físico pela transformada "
         "inversa:")
    equation(doc, "(K v)(x) = F^-1^[R~φ~ · (F v)](x)", 5)
    para(doc,
         "em que: v é o campo de entrada da camada; F e F^-1^ são as transformadas de "
         "Fourier direta e inversa; e R~φ~ é o tensor de pesos complexos aprendíveis, "
         "aplicado apenas aos modos retidos em cada eixo. Por operar no espaço de "
         "frequências, a convolução é global (cada saída depende de todo o campo), com "
         "custo quase linear no número de pontos da grade. O Código 2 reproduz o "
         "núcleo da implementação em PyTorch, comentado por etapa.", indent=None)
    para(doc, "**Código 2.** Camada de convolução espectral e arquitetura FNO 2D "
              "(backend/solver/fno_model.py)",
         align=LEFT, spacing=1.0, indent=Cm(0.6), keep_next=True)
    code_block(doc, '''class SpectralConv2d(nn.Module):
    """Convolucao espectral 2D: nucleo do FNO."""
    def __init__(self, in_channels, out_channels, modes1, modes2):
        super().__init__()
        # Pesos complexos aprendiveis, um por par de canais e modo retido
        escala = 1.0 / (in_channels * out_channels)
        self.weight1 = nn.Parameter(escala * torch.randn(
            in_channels, out_channels, modes1, modes2, dtype=torch.cfloat))
        self.weight2 = nn.Parameter(escala * torch.randn(
            in_channels, out_channels, modes1, modes2, dtype=torch.cfloat))

    def forward(self, x):
        s1, s2 = x.shape[-2], x.shape[-1]
        # Etapa 1: FFT real 2D projeta o campo no dominio espectral
        x_ft = torch.fft.rfft2(x, dim=(-2, -1))
        out_ft = torch.zeros(x.shape[0], self.out_channels, s1,
                             s2 // 2 + 1, dtype=torch.cfloat)
        # Etapa 2: apenas os modos de menor frequencia sao multiplicados
        # pelos pesos aprendidos (frequencias positivas e negativas)
        out_ft[:, :, :self.modes1, :self.modes2] = torch.einsum(
            "bixy,ioxy->boxy",
            x_ft[:, :, :self.modes1, :self.modes2], self.weight1)
        out_ft[:, :, -self.modes1:, :self.modes2] = torch.einsum(
            "bixy,ioxy->boxy",
            x_ft[:, :, -self.modes1:, :self.modes2], self.weight2)
        # Etapa 3: FFT inversa devolve o campo filtrado a grade fisica
        return torch.fft.irfft2(out_ft, s=(s1, s2), dim=(-2, -1))


class FNO2d(nn.Module):
    """Empilhamento: elevacao -> blocos de Fourier -> projecao."""
    def __init__(self, in_channels=7, out_channels=3, modes1=11,
                 modes2=11, width=96, n_layers=5):
        super().__init__()
        self.lifting = nn.Conv2d(in_channels, width, kernel_size=1)
        self.fourier_blocks = nn.ModuleList(
            [FourierBlock2d(width, modes1, modes2)
             for _ in range(n_layers)])
        self.proj1 = nn.Conv2d(width, 128, kernel_size=1)
        self.proj2 = nn.Conv2d(128, out_channels, kernel_size=1)

    def forward(self, x):
        x = x.permute(0, 3, 1, 2)     # (lote, canais, t, z)
        x = self.lifting(x)           # elevacao para "width" canais
        for bloco in self.fourier_blocks:
            x = bloco(x)              # espectral + caminho local + GELU
        x = F.gelu(self.proj1(x))     # projecao de volta as 3 variaveis
        x = self.proj2(x)
        return x.permute(0, 2, 3, 1)  # (lote, t, z, 3)''')
    blank(doc, 1.0)
    para(doc,
         "Cada bloco de Fourier somou à convolução espectral um caminho local de convolução "
         "1 × 1 e aplicou a função de ativação \"Gaussian Error Linear Unit\" [GELU], "
         "preservando informação de alta frequência. A rede final empilhou cinco blocos "
         "com 96 canais e 11 modos retidos por eixo, totalizando 11,2 milhões de "
         "parâmetros. Como o eixo z possui 33 nós (17 coeficientes na transformada real), "
         "a retenção de 11 modos respeitou o limite espectral da grade.")
    para(doc,
         "Essa configuração foi selecionada por otimização de hiperparâmetros: 16 "
         "tentativas do Optuna com o amostrador \"Tree-structured Parzen Estimator\" "
         "[TPE] (semente 42) e poda por mediana, das quais cinco foram completas e 11 "
         "podadas, cada uma com até 30 épocas de treinamento, explorando o espaço da "
         "Tabela 2. A configuração de referência do projeto de pesquisa foi avaliada como "
         "tentativa inicial e serviu de piso de comparação. A vencedora (11 modos, "
         "largura 96, cinco camadas) reduziu o erro L2 relativo de validação de 0,0562 "
         "para 0,0467, ganho relativo de 17%, e foi adotada no treinamento final. Entre as "
         "tentativas completas, o erro de validação variou de 0,0467 a 0,0740; as demais "
         "foram interrompidas pela poda ao ficarem abaixo da mediana das anteriores, o que "
         "economizou a maior parte do custo do estudo.")
    usp_table(
        doc,
        "Tabela 2. Espaço de busca da otimização de hiperparâmetros do FNO e "
        "configurações de referência e vencedora",
        ["Hiperparâmetro", "Espaço de busca", "Referência", "Vencedora"],
        [
            ["Modos retidos por eixo", "8 a 16", "12", "11"],
            ["Largura de canais", "32 a 96 (passo 16)", "64", "96"],
            ["Número de camadas", "3 a 5", "4", "5"],
            ["Taxa de aprendizado", "10^-4^ a 3 × 10^-3^ (log)", "10^-3^",
             "7,66 × 10^-4^"],
            ["Decaimento de pesos", "10^-6^ a 10^-4^ (log)", "10^-5^",
             "2,05 × 10^-6^"],
            ["Erro L2 de validação", "não se aplica", "0,0562", "0,0467"],
        ],
        [4.4, 4.8, 3.0, 3.0],
        [LEFT, CENTER, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_DADOS)
    para(doc,
         "A PINN (Raissi et al., 2019) foi implementada com a biblioteca DeepXDE 1.15.0 "
         "sobre PyTorch. Para incorporar a física ao problema paramétrico, as equações de "
         "Biot foram reduzidas à forma unidimensional da geometria dos dados: com "
         "deformação lateral confinada e carga total constante no tempo, o equilíbrio da "
         "eq. (1) permite eliminar o deslocamento do balanço de massa da eq. (2), que se "
         "torna a equação de difusão da pressão com o coeficiente de consolidação c~v~ da "
         "eq. (3). Nas variáveis adimensionais P = p/p~0~, ζ = z/H e T~v~ da eq. (4), "
         "resulta a eq. (6), livre de parâmetros do material:")
    equation(doc, "∂P/∂T~v~ = ∂²P/∂ζ²", 6)
    para(doc,
         "em que: P = p/p~0~ é a pressão normalizada pela resposta não drenada inicial "
         "p~0~ = αMP~0~/(M~oed~ + α²M), com P~0~ a carga aplicada; ζ = z/H é a "
         "profundidade normalizada; e T~v~ é o tempo adimensional no "
         "intervalo (0, 2]. Toda a dependência dos parâmetros migra para as condições do "
         "problema e para as duas saídas guiadas por dados, o que torna o resíduo físico "
         "válido para qualquer combinação amostrada.", indent=None)
    para(doc,
         "A rede totalmente conectada recebeu sete entradas (ζ, os cinco parâmetros "
         "normalizados e T~v~) e produziu três saídas: a cabeça física P, sobre a qual o "
         "resíduo da eq. (6) foi imposto por diferenciação automática em 2.500 pontos de "
         "colocação, e duas cabeças guiadas por dados (deslocamento e tensão normalizados), "
         "supervisionadas por 10.500 observações do MEF (30 pontos por amostra de treino). O "
         "Código 3 apresenta o resíduo da equação diferencial e a composição da perda.")
    para(doc, "**Código 3.** Resíduo físico e compilação do treinamento da PINN "
              "(data/training/train_pinn.py)",
         align=LEFT, spacing=1.0, indent=Cm(0.6), keep_next=True)
    code_block(doc, '''def pde_diffusion(x, y):
    """Residuo de dP/dTv - d2P/dzeta2 = 0 (saida 0; Tv na coluna 6).

    x: [zeta, k~, E~, nu~, alpha~, phi~, Tv];  y: [P, U, V].
    """
    # Derivada temporal adimensional por diferenciacao automatica
    dp_dtv = dde.grad.jacobian(y, x, i=0, j=6)
    # Segunda derivada espacial em zeta = z/H
    d2p_dz2 = dde.grad.hessian(y, x, component=0, i=0, j=0)
    return dp_dtv - d2p_dz2

# Perda total = w_pde * MSE(residuo) + w_data * MSE(observacoes MEF);
# Adam com agendamento por cosseno ate eta_min
model.compile(
    "adam",
    lr=cfg["lr"],                                  # 1e-3
    decay=("cosine", cfg["iterations"], cfg["eta_min"]),
    loss_weights=[cfg["w_pde"], cfg["w_data"]],    # 0.1 e 1.0
)''')
    blank(doc, 1.0)
    para(doc,
         "A arquitetura final teve quatro camadas ocultas de 64 neurônios com ativação "
         "tanh e inicialização de Glorot (13.187 parâmetros treináveis). O peso do resíduo "
         "físico na perda total foi tratado como hiperparâmetro e buscado em três níveis, "
         "com 4.000 iterações por candidato (Tabela 3). O valor w~pde~ = 0,1 venceu pela "
         "menor perda de validação, pois física em excesso compete com o ajuste aos dados: "
         "a validação piorou 35% com peso 1,0 e 4,6 vezes com peso 10,0.")
    usp_table(
        doc,
        "Tabela 3. Busca do peso do resíduo físico da PINN: erro quadrático médio [EQM] "
        "de validação e tempo de treinamento por candidato (4.000 iterações)",
        ["Peso físico w~pde~", "EQM de validação", "Tempo de treino (s)"],
        [
            ["0,1 (selecionado)", "1,7 × 10^-4^", "3.061"],
            ["1,0", "2,3 × 10^-4^", "2.482"],
            ["10,0", "7,6 × 10^-4^", "1.250"],
        ],
        [4.4, 4.2, 4.2],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_DADOS)
    para(doc,
         "O treinamento final utilizou Adam com taxa inicial de 10^-3^ e agendamento por "
         "cosseno até 15.000 iterações (taxa mínima de 10^-5^), com duas rotinas de "
         "controle (\"callbacks\"): avaliação da validação a cada 500 iterações e parada "
         "antecipada com paciência de dez avaliações. O menor EQM de validação, de "
         "4,2 × 10^-5^, quatro vezes menor que o da busca curta, ocorreu na iteração final, "
         "após 5.590 s de treino. Em 20.000 pontos de colocação inéditos (semente "
         "independente), o resíduo médio absoluto da equação diferencial foi de "
         "4,7 × 10^-3^, e a condição de drenagem P(0, T~v~) = 0 emergiu com desvio médio de "
         "8,1 × 10^-3^, evidências de que a solução aprendida respeitou a física imposta.")
    para(doc,
         "Os três métodos clássicos, implementados com a biblioteca scikit-learn, operaram "
         "sobre as cinco entradas físicas na forma usada pela amostragem (log~10~(k), "
         "log~10~(E), α, φ e ν), padronizadas com estatísticas do treino. Para predizer os "
         "campos completos, a dimensionalidade de saída (50 × 33 por variável) foi reduzida "
         "por PCA com oito componentes por variável, ajustada apenas no treino: os modelos "
         "predisseram os coeficientes e a base ortonormal reconstruiu o campo, com piso de "
         "reconstrução de 2,5 × 10^-8^ no teste, consequência direta do posto efetivo baixo "
         "evidenciado na Figura 4. Os alvos escalares de engenharia (recalque máximo, "
         "pressão máxima e tempo de 90% de consolidação t~90~) foram treinados em "
         "log~10~. O GP utilizou o núcleo de Matérn com ν = 5/2, eq. (7), somado a um termo "
         "de ruído branco (WhiteKernel) que absorveu o ruído numérico residual do gerador:")
    equation(doc, "k(x, x′) = σ² (1 + √5·r + 5r²/3) exp(−√5·r),   "
                  "r² = Σ~j~ (x~j~ − x′~j~)²/ℓ~j~²", 7)
    para(doc,
         "em que: σ² é a amplitude do núcleo; e ℓ~j~ é o comprimento de escala da j-ésima "
         "entrada. Na forma anisotrópica, com um ℓ~j~ por variável, o núcleo implementa a "
         "determinação automática de relevância [ARD]: entradas irrelevantes recebem "
         "escalas grandes e são efetivamente descartadas pelo modelo (Rasmussen e "
         "Williams, 2006). A construção está no Código 4.", indent=None)
    para(doc, "**Código 4.** Construção do processo gaussiano com núcleo Matérn 5/2 "
              "(backend/solver/hpo_classical.py)",
         align=LEFT, spacing=1.0, indent=Cm(0.6), keep_next=True)
    code_block(doc, '''def build_gp(hp, n_features, normalize_y):
    # Comprimento de escala por variavel (ARD) quando anisotropico
    ls = (np.full(n_features, hp["length_scale_init"])
          if hp["anisotropic"] else hp["length_scale_init"])
    kernel = (ConstantKernel(1.0, (1e-3, 1e3))
              * Matern(length_scale=ls,
                       length_scale_bounds=(1e-3, 1e3),
                       nu=2.5)                       # Matern 5/2
              + WhiteKernel(noise_level=hp["noise_init"],
                            noise_level_bounds=(1e-12, 1e1)))
    return GaussianProcessRegressor(
        kernel=kernel,
        alpha=hp["alpha"],                     # "jitter" numerico
        n_restarts_optimizer=hp["n_restarts"], # reinicios do otimizador
        normalize_y=normalize_y, random_state=SEED)''')
    blank(doc, 1.0)
    para(doc,
         "O MLP (rede rasa com regularização L2 e ativações tanh ou \"Rectified Linear "
         "Unit\" [ReLU]) e a RF (comitê de árvores de regressão com votação por média) "
         "seguiram o mesmo protocolo de pré-processamento e redução por PCA e serviram "
         "como linhas de base interpretáveis: a RF forneceu importâncias de atributos e o "
         "GP, além da média, retornou a variância posterior de cada predição, propriedade "
         "explorada na quantificação de incerteza. A Tabela 4 consolida as configurações "
         "vencedoras dos seis estudos de otimização das três famílias (um para os alvos "
         "escalares e um para os campos, por família), com 25 tentativas por estudo e o "
         "valor do objetivo de validação de cada um: RMSE normalizado em log~10~ para os "
         "escalares e erro L2 relativo dos campos reconstruídos para os campos.")
    usp_table(
        doc,
        "Tabela 4. Configurações vencedoras dos seis estudos de otimização de "
        "hiperparâmetros dos métodos clássicos e objetivo de validação de cada estudo",
        ["Modelo", "Estudo", "Configuração vencedora", "Objetivo"],
        [
            ["GP", "Escalares",
             "anisotrópico; ℓ~0~ = 0,56; ruído 5,8 × 10^-5^; seis reinícios",
             "0,0137"],
            ["GP", "Campos",
             "anisotrópico; ℓ~0~ = 1,51; ruído 2,4 × 10^-6^; dois reinícios",
             "0,0015"],
            ["MLP", "Escalares",
             "camadas 64-64; tanh; taxa 3,6 × 10^-3^; lote 16", "0,0227"],
            ["MLP", "Campos",
             "camadas 64-64; tanh; taxa 5,5 × 10^-4^; lote 64", "0,0107"],
            ["RF", "Escalares",
             "500 árvores; profundidade 17; 80% das variáveis por divisão",
             "0,2043"],
            ["RF", "Campos",
             "500 árvores; profundidade 23; todas as variáveis por divisão",
             "0,0657"],
        ],
        [1.6, 2.3, 10.0, 2.0],
        [LEFT, JUST, JUST, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_DADOS)
    para(doc,
         "O FNO foi treinado com o otimizador Adam (taxa de 7,66 × 10^-4^ e decaimento de "
         "pesos de 2,05 × 10^-6^), lote de 16, perda L2 relativa média por amostra, "
         "agendamento por cosseno e parada antecipada com paciência de dez épocas sobre a "
         "validação. O melhor modelo ocorreu na época 32, com interrupção na época 42 e "
         "1.696 s de treino, na configuração vencedora da otimização de hiperparâmetros "
         "[HPO] com o Optuna (Akiba et al., 2019), descrita na Tabela 2. O menor erro L2 "
         "relativo de validação do treino final foi de 0,086, superior aos 0,0467 obtidos "
         "pela mesma configuração no estudo de HPO porque, embora a métrica fosse idêntica, "
         "os protocolos de agendamento diferiram: no estudo, a taxa por cosseno foi "
         "totalmente recozida nas 30 épocas da tentativa, ao passo que no treino final o "
         "agendamento foi dimensionado para 300 épocas e a parada antecipada interrompeu o "
         "processo na época 42, com a taxa de aprendizado ainda elevada. Uma variante com "
         "a mesma arquitetura e taxa de \"dropout\" de 0,1 em todas as camadas foi "
         "treinada com o mesmo protocolo (melhor época 20, interrupção na 30, 1.185 s) e "
         "reservada exclusivamente à quantificação de incerteza por \"dropout\" de "
         "Monte Carlo [MC Dropout].")
    para(doc,
         "Para os métodos clássicos, foram executados os seis estudos Optuna independentes "
         "consolidados na Tabela 4, todos com o amostrador TPE e semente 42. O Código 5 "
         "reproduz os espaços de busca de cada família. Ao todo, o "
         "experimento de HPO clássico registrou 161 execuções no MLflow; a PINN passou por "
         "busca própria do peso físico (Tabela 3).")
    para(doc, "**Código 5.** Espaços de busca do Optuna para as famílias clássicas "
              "(backend/solver/hpo_classical.py)",
         align=LEFT, spacing=1.0, indent=Cm(0.6), keep_next=True)
    code_block(doc, '''def suggest_hyperparams(model_name, trial):
    """Espacos de busca do Optuna para as tres familias."""
    if model_name == "gp":
        return {
            "anisotropic": trial.suggest_categorical(
                "anisotropic", [True, False]),      # ARD liga/desliga
            "length_scale_init": trial.suggest_float(
                "length_scale_init", 0.1, 10.0, log=True),
            "alpha": trial.suggest_float("alpha", 1e-12, 1e-6, log=True),
            "noise_init": trial.suggest_float(
                "noise_init", 1e-8, 1e-2, log=True),
            "n_restarts": trial.suggest_int("n_restarts", 0, 8),
        }
    if model_name == "mlp":
        return {
            "hidden": trial.suggest_categorical(
                "hidden", ["64", "128", "64-64", "128-64",
                           "128-64-32", "256-128"]),
            "activation": trial.suggest_categorical(
                "activation", ["relu", "tanh"]),
            "learning_rate_init": trial.suggest_float(
                "learning_rate_init", 3e-4, 1e-2, log=True),
            "alpha_l2": trial.suggest_float(
                "alpha_l2", 1e-7, 1e-2, log=True),  # regularizacao L2
            "batch_size": trial.suggest_categorical(
                "batch_size", [16, 32, 64]),
        }
    if model_name == "rf":
        return {
            "n_estimators": trial.suggest_int(
                "n_estimators", 100, 600, step=50),  # n. de arvores
            "max_depth": trial.suggest_int("max_depth", 5, 32),
            "min_samples_leaf": trial.suggest_int(
                "min_samples_leaf", 1, 8),
            "max_features": trial.suggest_categorical(
                "max_features", ["sqrt", "0.5", "0.8", "1.0"]),
        }''')
    blank(doc, 1.0)
    para(doc,
         "Todos os modelos foram avaliados uma única vez no conjunto de teste (75 "
         "amostras), por variável de saída e de forma agregada, com cinco métricas: o "
         "coeficiente de determinação R², eq. (8); o erro L2 relativo global, eq. (9); o "
         "erro absoluto médio, eq. (10), e a raiz do erro quadrático médio, eq. (11), ambos "
         "em unidades físicas; e o tempo de inferência por amostra, medido com lote "
         "unitário, cadeia completa de parâmetros brutos a campos físicos, dez execuções "
         "de aquecimento e 50 medições:")
    equation(doc, "R² = 1 − Σ~i~ (y~i~ − ŷ~i~)² / Σ~i~ (y~i~ − ȳ)²", 8)
    equation(doc, "L2 = ‖ŷ − y‖~2~ / ‖y‖~2~", 9)
    equation(doc, "MAE = (1/n) Σ~i~ |ŷ~i~ − y~i~|", 10)
    equation(doc, "RMSE = [(1/n) Σ~i~ (ŷ~i~ − y~i~)²]^1/2^", 11)
    para(doc,
         "em que: y~i~ é o valor de referência do MEF; ŷ~i~ é a predição do modelo; ȳ é a "
         "média das referências; n é o número de pontos avaliados; e ‖·‖~2~ é a norma "
         "euclidiana calculada sobre o tensor de teste completo da variável. A eq. (9), na "
         "forma global, foi a métrica principal dos critérios de aceitação; a média por "
         "amostra do mesmo erro foi reportada como convenção complementar, pois as duas "
         "divergem em modelos com erros concentrados em poucas amostras.", indent=None)
    para(doc,
         "Os critérios de "
         "aceitação foram documentados @@a priori@@: R² ≥ 0,90 e erro L2 relativo ≤ 10% por "
         "variável de saída no teste, com a exigência do projeto de pesquisa de que ao "
         "menos duas das cinco abordagens os atendessem.")

    subheading(doc, SUBTITULOS[2])
    para(doc,
         "Além das métricas, os substitutos foram validados diretamente contra a série "
         "analítica de Terzaghi, recalculada por amostra de teste com 200 termos, "
         "coeficiente c~v~ e pressão inicial próprios de cada amostra, na mesma grade "
         "50 × 33. Como Terzaghi é a solução exata da geometria dos dados de treinamento, "
         "o erro de cada substituto contra a série pôde ser comparado ao erro do próprio "
         "MEF armazenado, que funcionou como piso da comparação, agregado e em cinco "
         "tempos adimensionais.")

    subheading(doc, SUBTITULOS[3])
    para(doc,
         "A quantificação de incerteza [UQ] usou o MC Dropout no FNO (Gal e Ghahramani, "
         "2016) e a variância posterior no GP. Para o teste da hipótese de borda, "
         "construiu-se um conjunto de extrapolação com 94 pontos, amostrados por LHS em "
         "uma caixa estendida em cerca de 20% além das faixas de treinamento no espaço de "
         "amostragem (respeitados os limites físicos de cada parâmetro) e filtrados para "
         "reter apenas pontos externos ao domínio original: dos 120 candidatos sorteados, "
         "94 permaneceram. A Tabela 5 documenta a caixa estendida ao lado das faixas de "
         "treinamento; note-se o teto físico do coeficiente de Biot em α = 1. A referência "
         "de verdade nesses pontos foi a solução analítica de Terzaghi com as mesmas "
         "convenções do gerador, procedimento validado no próprio conjunto de teste, no "
         "qual a série analítica reproduziu o MEF armazenado com erro L2 médio de 5,0% na "
         "pressão e 0,4% no deslocamento.")
    usp_table(
        doc,
        "Tabela 5. Faixas de treinamento e caixa estendida do conjunto de extrapolação "
        "da quantificação de incerteza, no espaço da amostragem",
        ["Parâmetro", "Faixa de treinamento", "Caixa estendida"],
        [
            ["Permeabilidade intrínseca [m²]", "10^-15^ a 10^-12^",
             "10^-15,6^ a 10^-11,4^"],
            ["Módulo de Young [GPa]", "1 a 50", "0,46 a 109,3"],
            ["Coeficiente de Poisson", "0,10 a 0,40", "0,04 a 0,46"],
            ["Coeficiente de Biot", "0,50 a 1,00", "0,40 a 1,00"],
            ["Porosidade", "0,05 a 0,40", "0,01 a 0,47"],
        ],
        [5.6, 4.4, 4.4],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_DADOS)

    subheading(doc, SUBTITULOS[4])
    para(doc,
         "A explicabilidade [XAI] combinou os métodos \"SHapley Additive exPlanations\" "
         "[SHAP], na variante KernelSHAP (Lundberg e Lee, 2017), para a importância global "
         "dos parâmetros, e \"Local Interpretable Model-agnostic Explanations\" [LIME] "
         "(Ribeiro et al., 2016), para explicações locais de instâncias extremas. As "
         "importâncias dos substitutos foram confrontadas com as obtidas pelo mesmo "
         "protocolo sobre as fórmulas fechadas da consolidação unidimensional.")

    subheading(doc, SUBTITULOS[5])
    para(doc,
         "A análise de sensibilidade global empregou índices de Sobol (Sobol, 2001) de "
         "primeira ordem e totais, estimados pelo esquema de Saltelli do pacote SALib "
         "(Herman e Usher, 2017) sobre o substituto GP e, para verificação, sobre a "
         "referência analítica, com intervalos de confiança obtidos por reamostragem "
         "(\"bootstrap\").")

    subheading(doc, SUBTITULOS[6])
    para(doc,
         "A infraestrutura de \"Machine Learning Operations\" [MLOps] garantiu a "
         "reprodutibilidade exigida pelo projeto. Todos os treinamentos, estudos de HPO, "
         "avaliações e análises registraram parâmetros, métricas e artefatos no MLflow; "
         "dados e modelos foram versionados com o Data Version Control [DVC], com remoto "
         "compatível com o protocolo \"Simple Storage Service\" [S3] em MinIO; o "
         "encadeamento dos estágios (geração, conversão, treinamentos, avaliação e "
         "sensibilidade) foi descrito como grafo de dependências no DVC e como ativos "
         "materializáveis no Dagster; e a execução ocorreu em contêineres Docker (imagens "
         "dolfinx/dolfinx:v0.9.0 para o resolvedor e poro3d-train para os modelos), com "
         "semente 42 fixada em todas as etapas. O Código 6 reproduz um estágio do grafo do "
         "DVC: cada estágio declarou comando, dependências e saídas versionadas, de modo "
         "que qualquer alteração a montante invalidasse e reexecutasse apenas o "
         "estritamente necessário.")
    para(doc, "**Código 6.** Estágio de conversão HDF5 → Zarr no grafo de dependências "
              "do DVC (dvc.yaml)",
         align=LEFT, spacing=1.0, indent=Cm(0.6), keep_next=True)
    # Listagem genuína de configuração: os '--' são as opções de linha de
    # comando do conversor e fazem parte do código, não da prosa.
    code_block(doc, '''# Estagio do grafo do DVC: converte o HDF5 do gerador em Zarr
convert-zarr:
  desc: >-
    HDF5 -> Zarr (chunk = 1 LHS sample: fields (1, 50, 33)) with
    consolidated metadata, for cloud-native access from MinIO/S3.
    Verified element-wise against the source HDF5 (--verify).
  # Comando executado pelo "dvc repro" (conversor do Codigo 1)
  cmd: python -m backend.solver.zarr_converter
    --hdf5 data/training/fem/training_data.h5
    --out data/training/fem/training_data.zarr
    --preset fem-training --verify
  # Dependencias: qualquer mudanca nelas invalida o estagio
  deps:
    - backend/solver/zarr_converter.py
    - data/training/fem/training_data.h5
  # Saida versionada por conteudo no cache do DVC (remoto no MinIO)
  outs:
    - data/training/fem/training_data.zarr''')
    blank(doc, 1.0)

    subheading(doc, SUBTITULOS[7])
    para(doc,
         "Por fim, os resultados foram sintetizados em quatro dimensões comparativas "
         "(acurácia, robustez de cauda, qualidade da incerteza e custo total, somando "
         "treinamento, inferência e auditoria), confrontadas com a dimensão intrínseca dos "
         "dados medida pelo espectro de valores singulares. As limitações foram registradas "
         "a partir do próprio delineamento: geometria e linha de sondagem únicas, grade "
         "temporal adimensional comum, carga única, tempos medidos em unidade central de "
         "processamento [CPU] e versão do resolvedor usada na geração.")

    # ------------------------------------------- Resultados e Discussão ----
    heading(doc, "Resultados e Discussão")

    # Subtítulos idênticos aos da Implementação, na mesma ordem (Manual 16.5)
    subheading(doc, SUBTITULOS[0], pre_blank=False)
    para(doc,
         "A validação analítica do resolvedor ficou abaixo do critério de 2% nos três "
         "casos (Figura 5): 0,48% no caso de Terzaghi, agregado em quatro tempos "
         "adimensionais; 0,39% no caso de Mandel; e 0,98% na curva de pressão central do "
         "caso de Cryer, com 1,13% nos perfis radiais. O efeito não monotônico de "
         "Mandel-Cryer na esfera também foi reproduzido: o pico analítico de pressão "
         "normalizada, de 1,122, foi capturado pelo MEF com 1,134 na malha mais fina, "
         "convergindo com o refinamento. Na verificação contínua, a execução 34251780818, "
         "de 8 set. 2026, mediu erros entre 0,015% e 0,087% para os elementos tet10 e "
         "hex27. O conjunto de 500 amostras descrito na Tabela 1 e nas Figuras 2 a 4 "
         "derivou, portanto, de um gerador com erro conhecido e pequeno diante dos erros "
         "dos substitutos discutidos a seguir.")
    figure(doc, fig_validacao, 12.5,
           "Figura 5. Erro L2 relativo do resolvedor na malha mais fina de cada caso de "
           "validação analítica, com o critério de aceitação de 2%",
           FONTE_RES)

    subheading(doc, SUBTITULOS[1])
    para(doc,
         "A Tabela 6 apresenta as métricas de teste por variável de saída e a Tabela 7 "
         "consolida o desempenho agregado, o tempo de inferência e a aceleração em relação "
         "ao MEF (11,98 s por amostra). Os cinco modelos atenderam simultaneamente aos "
         "critérios de aceitação em todas as variáveis (R² ≥ 0,90 e erro L2 relativo "
         "≤ 10%), superando com folga a exigência do projeto de pesquisa de duas "
         "abordagens aprovadas. Nas tabelas, os valores de R² estão truncados na quarta "
         "casa decimal, convenção adotada para não reportar como 1,0000 ajustes quase "
         "perfeitos como os do GP; as anotações internas das figuras usam "
         "arredondamento, o que explica eventuais diferenças de uma unidade na última "
         "casa entre tabela e figura.")
    usp_table(
        doc,
        "Tabela 6. Métricas no conjunto de teste (75 amostras) por variável de campo: R², "
        "erro L2 relativo global, MAE e RMSE em unidades físicas",
        ["Modelo", "Variável", "R²", "L2 (%)", "MAE", "RMSE"],
        [
            ["GP", "Pressão [Pa]", "0,9999", "0,45", "227", "777"],
            ["", "Deslocamento [m]", "0,9999", "0,15", "6,8 × 10^-8^",
             "2,2 × 10^-7^"],
            ["", "von Mises [Pa]", "0,9999", "0,04", "79", "226"],
            ["MLP", "Pressão [Pa]", "0,9996", "1,64", "1.243", "2.804"],
            ["", "Deslocamento [m]", "0,9996", "1,48", "1,4 × 10^-6^",
             "2,2 × 10^-6^"],
            ["", "von Mises [Pa]", "0,9995", "0,55", "2.369", "3.510"],
            ["RF", "Pressão [Pa]", "0,9894", "9,04", "6.210", "15.446"],
            ["", "Deslocamento [m]", "0,9934", "6,67", "4,5 × 10^-6^",
             "9,9 × 10^-6^"],
            ["", "von Mises [Pa]", "0,9862", "2,93", "11.112", "18.726"],
            ["PINN", "Pressão [Pa]", "0,9985", "3,34", "2.030", "5.706"],
            ["", "Deslocamento [m]", "0,9998", "0,99", "5,5 × 10^-7^",
             "1,5 × 10^-6^"],
            ["", "von Mises [Pa]", "0,9990", "0,75", "3.009", "4.817"],
            ["FNO", "Pressão [Pa]", "0,9943", "6,64", "6.051", "11.355"],
            ["", "Deslocamento [m]", "0,9922", "7,26", "5,8 × 10^-6^",
             "1,1 × 10^-5^"],
            ["", "von Mises [Pa]", "0,9839", "3,17", "15.592", "20.236"],
        ],
        [1.7, 4.7, 1.9, 1.9, 2.9, 2.9],
        [LEFT, JUST, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    usp_table(
        doc,
        "Tabela 7. Desempenho agregado (média das três variáveis), tempo de inferência por "
        "amostra e aceleração sobre o MEF (11,98 s por amostra)",
        ["Modelo", "R² agregado", "L2 agregado (%)", "Tempo (ms)",
         "Aceleração", "Aprovado"],
        [
            ["GP", "0,9999", "0,21", "2,6", "4.559 ×", "Sim"],
            ["MLP", "0,9996", "1,22", "2,7", "4.494 ×", "Sim"],
            ["PINN", "0,9991", "1,69", "9,5", "1.260 ×", "Sim"],
            ["FNO", "0,9901", "5,69", "220,8", "54 ×", "Sim"],
            ["RF", "0,9897", "6,21", "567,3", "21 ×", "Sim"],
        ],
        [2.4, 2.8, 3.2, 2.6, 2.6, 2.4],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT, CENTER],
        FONTE_RES)
    para(doc,
         "Registre-se a convenção adotada: o erro L2 relativo reportado nas Tabelas 6 e 7 "
         "é a razão global de normas sobre o tensor de teste, eq. (9), definida "
         "@@a priori@@ na tabela-mestra de comparação do repositório. Sob a convenção "
         "alternativa (média dos erros L2 por amostra), o deslocamento do FNO alcançaria "
         "12,1%, acima do limiar, enquanto todas as demais células permaneceriam "
         "aprovadas. Essa sensibilidade do veredito à definição da métrica ilustra por que "
         "os critérios de aceitação devem ser fixados e documentados antes da avaliação, "
         "como feito neste trabalho. Em inferência por lote, os tempos caem ainda mais: "
         "com lote de 75 amostras, o custo por amostra do GP é de 0,15 ms, aceleração da "
         "ordem de 78 mil vezes sobre a base medida de 11,345 s por amostra, ou de 82 mil "
         "vezes sobre o valor de referência de 11,98 s adotado nas Tabelas 7 e 8.")
    para(doc,
         "Os erros absolutos dão a dimensão física dos resultados. O MAE de pressão do "
         "GP, de 227 Pa, corresponde a 0,02% da carga aplicada de 1 MPa, e o do "
         "deslocamento, de 6,8 × 10^-8^ m, é ordens de grandeza inferior aos recalques "
         "típicos do conjunto (dezenas de micrômetros a milímetros); mesmo a RF, pior "
         "caso, erra em média 6,2 kPa na pressão, ou 0,6% da carga. Em termos de "
         "engenharia, todos os substitutos operam dentro de tolerâncias muito mais "
         "estreitas do que as incertezas usuais de caracterização de materiais "
         "geotécnicos.")
    para(doc,
         "A distribuição do erro entre as amostras completa a leitura do desempenho médio. "
         "A Tabela 8 apresenta, para cada modelo e variável, a média e o máximo do erro "
         "L2 relativo por amostra no teste. O pior caso do GP foi de 3,73% e o da "
         "PINN, de 3,81%, ambos na pressão, de modo que os dois modelos mais "
         "acurados também foram os mais robustos. Já o MLP chegou a 38,6% no deslocamento "
         "de uma amostra extrema, a RF a 42,9% na pressão e o FNO a 64,2% no deslocamento: "
         "modelos puramente guiados por dados degradam de forma acentuada nas regiões "
         "menos povoadas da amostragem, enquanto a regularização física da PINN limitou o "
         "erro de cauda a um terço do erro médio permitido, vantagem qualitativa prevista "
         "por Raissi et al. (2019) e aqui quantificada.")
    usp_table(
        doc,
        "Tabela 8. Erro L2 relativo por amostra no conjunto de teste: média e pior caso "
        "por modelo e variável, em porcentagem",
        ["Modelo", "Variável", "L2 médio (%)", "L2 máximo (%)"],
        [
            ["GP", "Pressão", "0,32", "3,73"],
            ["", "Deslocamento", "0,10", "0,43"],
            ["", "von Mises", "0,02", "0,17"],
            ["MLP", "Pressão", "3,08", "15,59"],
            ["", "Deslocamento", "5,43", "38,57"],
            ["", "von Mises", "0,56", "2,18"],
            ["RF", "Pressão", "9,86", "42,94"],
            ["", "Deslocamento", "6,35", "28,84"],
            ["", "von Mises", "2,47", "6,82"],
            ["PINN", "Pressão", "3,43", "3,81"],
            ["", "Deslocamento", "0,67", "2,14"],
            ["", "von Mises", "0,75", "1,70"],
            ["FNO", "Pressão", "9,26", "26,95"],
            ["", "Deslocamento", "12,11", "64,22"],
            ["", "von Mises", "2,96", "12,72"],
        ],
        [2.4, 4.6, 3.6, 3.6],
        [LEFT, JUST, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    para(doc,
         "A Figura 6 sintetiza a comparação por variável: todos os modelos ficam acima de "
         "R² = 0,98 em todas as saídas, mas os erros L2 relativos separam as famílias por "
         "mais de uma ordem de grandeza. A hierarquia GP, MLP, PINN, FNO e RF é estável "
         "nas três variáveis, com o critério de 10% respeitado por todas as barras.")
    figure(doc, RENDERS / "ml_comparacao_r2_l2_barras.png", 16,
           "Figura 6. Comparação dos cinco modelos no conjunto de teste: R² por variável "
           "(A) e erro L2 relativo global por variável, com o critério de aceitação "
           "de 10% (B)",
           FONTE_RES)
    para(doc,
         "A Figura 7 explicita a fronteira de Pareto entre acurácia e tempo de inferência. "
         "O GP dominou simultaneamente as duas dimensões (erro agregado de 0,21% em "
         "2,6 ms, aceleração de 4.559 vezes sobre o valor de referência de 11,98 s por "
         "amostra), seguido pelo MLP; a PINN ocupou posição intermediária; e o FNO e a RF "
         "foram dominados, pois nenhum dos dois supera o GP em acurácia ou em tempo. Com a "
         "segunda referência de tempo documentada, de 11,345 s por amostra (média dos "
         "tempos de parede das 500 execuções registrada no próprio conjunto de dados), as "
         "acelerações reduzem-se proporcionalmente (4.317 vezes para o GP), sem alterar a "
         "hierarquia. A expectativa inicial do projeto, de que o FNO ofereceria o melhor "
         "compromisso, não se confirmou neste regime de dados.")
    figure(doc, RENDERS / "ml_pareto_acuracia_tempo.png", 12.5,
           "Figura 7. Fronteira de Pareto entre erro L2 relativo agregado e tempo de "
           "inferência por amostra dos cinco modelos, com o tempo do MEF como referência",
           FONTE_RES)
    para(doc,
         "A explicação para a dominância do GP é estrutural. Como todas as amostras "
         "compartilham a mesma grade temporal adimensional (T = 2H²/c~v~ com 50 passos "
         "uniformes), os campos de cada variável colapsam para uma família de baixa "
         "dimensão intrínseca. No espectro de valores singulares da Figura 4, um a dois "
         "modos principais concentram quase toda a variância, e a PCA com oito "
         "componentes reconstrói o teste com erro da ordem de 2,5 × 10^-8^, o piso da "
         "precisão de armazenamento. O aprendizado reduz-se, portanto, a regressões suaves "
         "de oito coeficientes sobre cinco entradas, regime em que um GP com núcleo de "
         "Matérn e 350 amostras de treino opera próximo do ótimo (Rasmussen e Williams, "
         "2006). O FNO, com 11,2 milhões de parâmetros, foi projetado para famílias de "
         "soluções com conteúdo espectral rico e conjuntos de dados massivos, contexto no "
         "qual Li et al. (2021) reportaram acelerações da ordem de mil vezes com erros de "
         "1% a 2%; aqui ficou limitado pelos dados, mas ainda assim atendeu aos critérios "
         "em todas as variáveis, com R² ≥ 0,9839. O resultado refina a leitura da "
         "literatura: em problemas paramétricos de estrutura efetiva de baixa dimensão e "
         "orçamento amostral modesto, métodos clássicos com redução de dimensionalidade "
         "dominam a fronteira entre acurácia e tempo.")
    para(doc,
         "O custo de construção dos substitutos também merece registro. A geração das 500 "
         "simulações consumiu cerca de 100 min de resolvedor (11,98 s por amostra), e os "
         "treinamentos, minutos a dezenas de minutos por modelo. Esse investimento é "
         "amortizado rapidamente em uso: cada avaliação do GP economiza praticamente 12 s "
         "de MEF, de modo que o ponto de equilíbrio ocorre após cerca de 500 consultas, "
         "menos do que uma única análise de sensibilidade, como se verá adiante.")
    para(doc,
         "Nos alvos escalares de engenharia, avaliados como complemento aos campos para "
         "os três métodos clássicos, a hierarquia se manteve, mas com contrastes mais "
         "acentuados (Tabela 9): o GP aprovou todas as saídas, com destaque para o "
         "recalque (erro L2 de 0,01%); o MLP reprovou apenas o t~90~ (10,81%, "
         "marginalmente acima do critério); e a RF reprovou os três alvos. O t~90~ foi o "
         "alvo mais difícil para todos. Sua definição no conjunto de dados inclui o "
         "recalque imediato não drenado, o que faz o tempo de 90% colapsar para o primeiro "
         "passo em amostras rígidas com coeficiente de Biot baixo e cria um alvo de "
         "resposta quase descontínua, que penaliza especialmente modelos de árvore, "
         "incapazes de extrapolar tendências contínuas.")
    usp_table(
        doc,
        "Tabela 9. Métricas dos métodos clássicos nos alvos escalares de engenharia no "
        "conjunto de teste: R² e erro L2 relativo global",
        ["Modelo", "Recalque R²", "Recalque L2 (%)", "P. máx. R²",
         "P. máx. L2 (%)", "t~90~ R²", "t~90~ L2 (%)"],
        [
            ["GP", "0,9999", "0,01", "0,9999", "0,45", "0,9995", "1,89"],
            ["MLP", "0,9995", "1,61", "0,9993", "1,53", "0,9864", "10,81"],
            ["RF", "0,9378", "18,75", "0,9078", "17,90", "0,7826", "43,34"],
        ],
        [1.8, 2.4, 2.6, 2.3, 2.5, 2.0, 2.4],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    para(doc,
         "As Figuras 8, 9 e 10 detalham o comportamento do FNO. A curva de treinamento "
         "(Figura 8) mostra a perda de validação abaixo da de treino, efeito da "
         "regularização ativa apenas no treino, com melhor época em 32 e parada antecipada "
         "em 42. A dispersão predito × real (Figura 9) exibe aderência à diagonal nas três "
         "variáveis, com maior espalhamento nas pressões altas. Os perfis da amostra de "
         "teste nº 141 em quatro tempos adimensionais (Figura 10) confirmam que o operador "
         "reproduz a forma da frente de consolidação nas três variáveis, com pequenas "
         "oscilações espúrias próximas ao contorno drenado, assinatura do truncamento "
         "espectral.")
    figure(doc, RENDERS / "ml_fno_curva_treino.png", 12.5,
           "Figura 8. Curva de treinamento do FNO: perda L2 relativa de treino e de "
           "validação por época, com melhor época na 32 e parada antecipada na 42",
           FONTE_RES)
    figure(doc, RENDERS / "ml_fno_predito_vs_real_campos.png", 16,
           "Figura 9. Dispersão predito × real do FNO no conjunto de teste para pressão "
           "de poro (A), deslocamento vertical (B) e tensão de von Mises (C), com R² e "
           "erro L2 relativo por variável",
           FONTE_RES)
    figure(doc, RENDERS / "ml_fno_perfis_exemplo.png", 16,
           "Figura 10. Perfis de pressão de poro (A), deslocamento vertical (B) e tensão "
           "de von Mises (C) previstos pelo FNO (tracejado) contra o MEF (contínuo) na "
           "amostra de teste nº 141 em quatro tempos adimensionais",
           FONTE_RES)
    para(doc,
         "As Figuras 11 e 12 apresentam a PINN. Na Figura 11, a perda de dados e a perda "
         "física decaem de forma estável ao longo das 15.000 iterações, com o resíduo da "
         "equação diferencial cerca de uma ordem de grandeza abaixo da perda de dados: a "
         "penalização física atuou como regularizador sem competir com o ajuste às "
         "observações, comportamento consistente com o descrito por Raissi et al. (2019). "
         "A dispersão predito × real (Figura 12) evidencia o segundo melhor desempenho "
         "agregado (erro L2 de 1,69%). Some-se a vantagem qualitativa da "
         "formulação: por ser uma função contínua de (ζ, T~v~), a PINN devolve perfis de "
         "pressão e curvas de adensamento suaves e fisicamente admissíveis em qualquer "
         "ponto do domínio, inclusive entre os instantes discretos do MEF, com a condição "
         "de drenagem satisfeita de forma emergente. Os demais substitutos, amarrados à "
         "grade 50 × 33, não oferecem essa propriedade.")
    figure(doc, RENDERS / "ml_pinn_perdas_dados_fisica.png", 12.5,
           "Figura 11. Evolução das perdas da PINN: perda de dados (MEF), perda física "
           "(resíduo da equação diferencial) e erro quadrático médio de validação",
           FONTE_RES)
    figure(doc, RENDERS / "ml_pinn_predito_vs_real_campos.png", 16,
           "Figura 12. Dispersão predito × real da PINN no conjunto de teste para pressão "
           "de poro (A), deslocamento vertical (B) e tensão de von Mises (C), com R² e "
           "erro L2 relativo por variável",
           FONTE_RES)
    para(doc,
         "Cabe distinguir o uso feito aqui do uso clássico das PINN. Em trabalhos como o "
         "de Kadeethum et al. (2021), a rede resolve uma única instância das equações de "
         "Biot, com parâmetros fixos, e precisa ser retreinada a cada novo cenário. Neste "
         "trabalho, os parâmetros do material entraram como coordenadas adicionais da "
         "rede, que aprendeu a família completa de soluções no domínio amostrado e "
         "responde a qualquer combinação em 9,5 ms, o que torna a PINN comparável, em "
         "modo de uso, aos demais substitutos avaliados.")
    para(doc,
         "A Figura 13 consolida os métodos clássicos sobre os campos reconstruídos: o GP "
         "praticamente coincide com a diagonal, o MLP apresenta desvios modestos e a RF "
         "mostra o padrão granular típico da média de folhas, com subestimação nos "
         "extremos. Essa é a consequência da incapacidade de árvores de extrapolar "
         "tendências contínuas, que explica seu pior desempenho relativo nos alvos "
         "escalares de faixa ampla. Nos próprios alvos escalares (Figura 14), a mesma "
         "leitura se repete em escala logarítmica: GP e MLP acompanham a diagonal ao longo "
         "de quase duas décadas de recalque e de cinco décadas de t~90~, enquanto a RF "
         "exibe patamares (as médias de folhas) e desvio sistemático rumo ao "
         "centro da faixa nos extremos, visível nos três alvos.")
    figure(doc, RENDERS / "ml_classicos_predito_vs_real_campos.png", 16,
           "Figura 13. Dispersão predito × real dos campos reconstruídos pelos modelos "
           "clássicos (GP, MLP e RF) no conjunto de teste: pressão de poro (A), "
           "deslocamento vertical (B) e tensão de von Mises (C)",
           FONTE_RES)
    figure(doc, RENDERS / "ml_classicos_predito_vs_real_escalares.png", 16,
           "Figura 14. Dispersão predito × real dos alvos escalares de engenharia para "
           "GP, MLP e RF no conjunto de teste, em escala logarítmica: recalque final (A), "
           "pressão máxima (B) e t~90~ (C)",
           FONTE_RES)

    subheading(doc, SUBTITULOS[2])
    para(doc,
         "A validação analítica seguiu uma cadeia de rastreabilidade em dois elos. No "
         "primeiro, apresentado na Figura 5, o resolvedor gerador foi validado contra "
         "Terzaghi, Mandel e Cryer com erros L2 inferiores a 2%, e os casos bidimensional "
         "e esférico validaram o gerador em física acoplada completa, incluindo o efeito "
         "não monotônico de Mandel-Cryer. No segundo elo, as predições de pressão dos "
         "cinco substitutos foram comparadas diretamente com a série de Terzaghi "
         "recalculada por amostra de teste. A Tabela 10 resume o resultado, agregado e em "
         "cinco tempos adimensionais. O próprio MEF armazenado apresentou erro de 5,19% "
         "contra a série, piso imposto pela discretização temporal do conjunto de dados "
         "(50 passos uniformes de Euler implícito, com erro de 6,9% no primeiro passo, "
         "caindo a 2,8% em T~v~ = 0,2). Sobre esse piso, GP (5,28%), PINN (5,38%) e MLP "
         "(5,60%) adicionaram, respectivamente, apenas 0,09, 0,19 e 0,41 ponto "
         "percentual, e FNO (7,67%) e RF (9,47%) permaneceram dentro do critério de 10%. "
         "Os estudos dedicados de convergência do resolvedor, com passos refinados, "
         "atingiram erro inferior a 1%, o que confirma que o desvio residual é do "
         "gerador, e não dos substitutos.")
    usp_table(
        doc,
        "Tabela 10. Erro L2 relativo da pressão de poro contra a série analítica de "
        "Terzaghi recalculada por amostra de teste: agregado e por tempo adimensional, em "
        "porcentagem",
        ["Referência", "Agregado", "T~v~ = 0,04", "T~v~ = 0,20",
         "T~v~ = 0,52", "T~v~ = 1,00", "T~v~ = 2,00"],
        [
            ["MEF (gerador)", "5,19", "6,85", "2,80", "6,12", "12,08",
             "25,60"],
            ["GP", "5,28", "6,90", "2,93", "6,25", "12,22", "25,75"],
            ["MLP", "5,60", "7,06", "3,48", "6,65", "12,54", "26,03"],
            ["PINN", "5,38", "6,54", "1,98", "6,74", "14,02", "78,98"],
            ["FNO", "7,67", "9,03", "5,80", "7,47", "11,73", "313,45"],
            ["RF", "9,47", "10,88", "8,65", "8,87", "11,95", "23,09"],
        ],
        [3.1, 2.15, 2.15, 2.15, 2.15, 2.15, 2.15],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    para(doc,
         "A estrutura temporal do erro, detalhada nas colunas da Tabela 10, merece leitura "
         "cuidadosa. O GP acompanha o perfil do gerador em todo o horizonte, com pior "
         "amostra a 6,6% de erro L2 contra a série analítica. A PINN é o melhor modelo no "
         "transiente intermediário, com erro mínimo de 1,5% em T~v~ ≈ 0,24, abaixo do "
         "próprio MEF discretizado, mas seu erro relativo cresce na cauda, quando a "
         "pressão analítica decai para cerca de 1% do valor inicial e o denominador da "
         "métrica amplifica desvios absolutos desprezíveis. O mesmo artefato de "
         "denominador explica a última coluna da tabela: em T~v~ = 2,00, todos os erros "
         "relativos disparam, de 23% da RF a 313% do FNO, não por desvios físicos "
         "relevantes, mas porque diferenças absolutas de poucos quilopascals são divididas "
         "por uma pressão quase nula. O FNO, cuja saída em grade não impõe o decaimento "
         "exponencial da cauda, é o mais penalizado. Nas grandezas de engenharia "
         "(recalques, pressões de pico e tempos de consolidação), o artefato não tem "
         "impacto prático.")

    subheading(doc, SUBTITULOS[3])
    para(doc,
         "A hipótese central da UQ, segundo a qual a incerteza preditiva deve crescer à "
         "medida que a entrada se aproxima da borda do domínio de treinamento, foi testada "
         "com as 75 amostras de teste (interiores) e os 94 pontos de extrapolação "
         "(exteriores), adotando-se como critério a correlação de Spearman positiva entre "
         "o desvio-padrão preditivo e a proximidade da borda, com p < 0,05. Para o GP, a "
         "hipótese foi confirmada em todas as saídas: correlações de 0,62 a 0,82 conforme "
         "a variável e o conjunto (p < 10^-8^ em todos os casos), com desvio-padrão médio "
         "de 3,2 a 15,2 vezes maior fora do domínio do que dentro. Para o FNO com MC "
         "Dropout (50 passagens estocásticas, taxa de \"dropout\" de 0,1), a confirmação "
         "foi apenas parcial: significativa para deslocamento (0,25; p = 0,032) e tensão "
         "de von Mises (0,34; p = 0,003) no teste, mas não para pressão nem no conjunto "
         "ampliado. Além disso, a média estocástica degradou a acurácia (erro L2 global de "
         "pressão de 13,1%, reprovando o critério de aceitação). A Figura 15 contrasta os "
         "dois comportamentos.")
    figure(doc, RENDERS / "ml_uq_incerteza_vs_distancia_campos.png", 14.5,
           "Figura 15. Desvio-padrão preditivo médio por amostra contra a distância d à "
           "borda do domínio de treinamento para o GP posterior (A a C) e o FNO com MC "
           "Dropout (D a F), em pressão de poro, deslocamento vertical e tensão de von "
           "Mises, com a correlação de Spearman entre o desvio-padrão e a proximidade "
           "da borda (−d) por painel",
           FONTE_RES)
    para(doc,
         "A Figura 16 condensa o mesmo diagnóstico na comparação das distribuições de "
         "desvio-padrão dentro e fora do domínio. As caixas do GP deslocam-se para cima "
         "na extrapolação, com razões de 4,6 a 9,7 entre as médias, enquanto as do FNO "
         "permanecem praticamente sobrepostas (razões de 0,99 a 1,01). O comportamento do "
         "erro na extrapolação, avaliado contra a referência analítica de Terzaghi "
         "recalculada para cada ponto externo, confirmou o contraste: o GP degradou "
         "suavemente (erro L2 médio de 8,1% na pressão e 3,1% no deslocamento, pouco "
         "acima do observado no interior do domínio), enquanto o FNO com MC Dropout "
         "saltou para 40,3% e 63,7%, respectivamente. Um substituto que erra pouco fora do "
         "domínio e, sobretudo, sinaliza a própria incerteza, como o GP, é "
         "qualitativamente mais útil em engenharia do que um modelo que erra muito sem "
         "aviso.")
    figure(doc, RENDERS / "ml_uq_sigma_dentro_fora.png", 14.5,
           "Figura 16. Distribuição do desvio-padrão preditivo dentro (teste) e fora "
           "(extrapolação) do domínio de treinamento para o GP posterior (A a C) e o FNO "
           "com MC Dropout (D a F), em pressão de poro, deslocamento vertical e tensão de "
           "von Mises",
           FONTE_RES)
    para(doc,
         "A limitação do MC Dropout é conhecida: trata-se de aproximação bayesiana "
         "grosseira, cuja variância reflete majoritariamente o ruído da máscara "
         "estocástica, e não a distância aos dados de treinamento (Gal e Ghahramani, "
         "2016). A variância posterior exata do GP, ao contrário, cresce por construção "
         "fora do suporte dos dados (Rasmussen e Williams, 2006). As Figuras 17 e 18 "
         "tornam o contraste concreto em duas amostras de teste (nº 76, a 0,03 da borda "
         "do cubo unitário da amostragem, e nº 275, a 0,09) em dois tempos adimensionais. "
         "As bandas de ±2 desvios-padrão do GP (Figura 17) são estreitas e envolvem a "
         "referência do MEF em praticamente todos os pontos; as do FNO com MC Dropout "
         "(Figura 18) são dezenas de vezes mais largas e, ainda assim, a média estocástica "
         "desvia da referência mais do que a própria banda em vários trechos. Na pressão "
         "da amostra nº 76 em T~v~ = 0,2, a predição média fica inteira fora da curva do "
         "MEF. Incerteza grande não é, portanto, sinônimo de incerteza informativa.")
    figure(doc, RENDERS / "ml_uq_perfis_bandas_gp.png", 14.5,
           "Figura 17. Perfis de pressão de poro, deslocamento e tensão de von Mises "
           "previstos pelo GP com bandas de ±2 desvios-padrão posteriores contra a "
           "referência do MEF, em dois tempos adimensionais, nas amostras de teste nº 76 "
           "(A a C) e nº 275 (D a F)",
           FONTE_RES)
    figure(doc, RENDERS / "ml_uq_perfis_bandas_fno.png", 14.5,
           "Figura 18. Perfis previstos pelo FNO com MC Dropout (50 passagens "
           "estocásticas) com bandas de ±2 desvios-padrão contra a referência do MEF, "
           "nas mesmas amostras e tempos da Figura 17: nº 76 (A a C) e nº 275 (D a F)",
           FONTE_RES)
    para(doc,
         "A curva de calibração (Figura 19) e a Tabela 11 quantificam a qualidade dos "
         "intervalos em cinco níveis nominais. No nível de 95%, o GP atingiu cobertura "
         "empírica de 0,957 no deslocamento e 0,977 na tensão de von Mises, com "
         "subcobertura na pressão (0,889); nos alvos escalares, o GP foi levemente "
         "conservador (cobertura de 0,987 no recalque e 0,960 na pressão máxima no nível "
         "de 90%). O FNO ficou fortemente subcoberto em todos os níveis e variáveis: no "
         "nível de 95%, 0,570 no deslocamento, 0,432 na tensão de von Mises e 0,764 na "
         "pressão, intervalos otimistas que não devem subsidiar decisão. Para uso em "
         "engenharia, portanto, somente o GP ofereceu indicador de confiança acionável, "
         "capaz de sinalizar quando a plataforma deve recusar a predição rápida e acionar "
         "o resolvedor completo.")
    figure(doc, RENDERS / "ml_uq_calibracao.png", 16,
           "Figura 19. Curvas de calibração da incerteza (cobertura empírica contra o "
           "nível nominal), por variável, para o GP posterior nos campos (A) e nos alvos "
           "escalares (B) e para o FNO com MC Dropout nos campos (C)",
           FONTE_RES)
    usp_table(
        doc,
        "Tabela 11. Cobertura empírica dos intervalos de predição por nível nominal no "
        "conjunto de teste: GP posterior e FNO com MC Dropout, por variável de campo",
        ["Nível nominal", "GP press.", "GP desl.", "GP v. Mises",
         "FNO press.", "FNO desl.", "FNO v. Mises"],
        [
            ["0,50", "0,666", "0,874", "0,853", "0,320", "0,217", "0,141"],
            ["0,80", "0,822", "0,938", "0,940", "0,582", "0,408", "0,273"],
            ["0,90", "0,865", "0,950", "0,962", "0,692", "0,500", "0,358"],
            ["0,95", "0,889", "0,957", "0,977", "0,764", "0,570", "0,432"],
            ["0,99", "0,929", "0,971", "0,991", "0,864", "0,695", "0,548"],
        ],
        [2.2, 2.2, 2.2, 2.4, 2.2, 2.2, 2.4],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    para(doc,
         "O diagnóstico termina com a relação entre a distância à borda e o próprio "
         "erro, em vez da incerteza (Figura 20): nos dois modelos, o erro L2 por amostra cresce ao se "
         "aproximar da borda do hipercubo, com correlações de Spearman de 0,42 a 0,45 no "
         "GP e de 0,25 a 0,39 no FNO, mas em patamares separados por quase duas ordens de "
         "grandeza (erro mediano de pressão de 0,13% no GP contra 6,8% no FNO). No GP, o "
         "crescimento do erro junto à borda é acompanhado pelo crescimento do "
         "desvio-padrão posterior (Figura 15), isto é, o modelo sinaliza onde erra; no "
         "FNO, o erro cresce sem sinal de incerteza correspondente.")
    figure(doc, RENDERS / "ml_erro_vs_distancia_borda.png", 16,
           "Figura 20. Erro L2 relativo por amostra de teste contra a distância d à borda "
           "do hipercubo da amostragem para GP e FNO, em pressão de poro (A), "
           "deslocamento vertical (B) e tensão de von Mises (C), com a correlação de "
           "Spearman entre o erro e a proximidade da borda (−d)",
           FONTE_RES)
    para(doc,
         "O mesmo diagnóstico vale para os alvos escalares (Figura 21). O desvio-padrão "
         "posterior do GP, no espaço log~10~ em que esses alvos são modelados, cresce "
         "rumo à borda já no interior do domínio de treinamento, com correlações de "
         "Spearman de 0,62 no recalque, 0,67 na pressão máxima e 0,74 no t~90~. O "
         "indicador de confiança acompanha o usuário também nas grandezas de engenharia "
         "que a plataforma expõe diretamente.")
    figure(doc, RENDERS / "ml_uq_incerteza_vs_distancia_escalares.png", 16,
           "Figura 21. Desvio-padrão posterior do GP, no espaço log~10~ do alvo, contra a "
           "distância à borda do domínio de treinamento nas amostras de teste: recalque "
           "final (A), pressão máxima (B) e t~90~ (C)",
           FONTE_RES)

    subheading(doc, SUBTITULOS[4])
    para(doc,
         "A explicabilidade global usou KernelSHAP exato (com cinco variáveis, as 32 "
         "coalizões são enumeradas) sobre 100 amostras de fundo e as 75 de teste, no "
         "espaço log~10~ dos alvos escalares, de modo que cada valor SHAP mede décadas de "
         "impacto no alvo. A Figura 22 e a Tabela 12 mostram concordância não apenas "
         "ordinal, mas quantitativa, com a referência analítica. Para o recalque, o módulo "
         "de Young domina com 0,459 década no GP contra 0,460 no analítico; para a "
         "pressão máxima, E domina (0,290), seguido da porosidade (0,098); para o t~90~, a "
         "permeabilidade domina (0,761 contra 0,766), seguida de E. As diferenças entre o "
         "GP e a referência analítica ficaram abaixo de 0,005 década em todas as "
         "variáveis e alvos; no MLP, o desvio máximo foi de 0,013 década (sensibilidade a "
         "log~10~(E) no t~90~). Os substitutos aprenderam, portanto, o mapa físico de "
         "Biot, e não correlações espúrias da amostragem. O mesmo protocolo aplicado ao "
         "FNO, por meio de um redutor escalar sobre o campo predito, reproduziu os mesmos "
         "ordenamentos (0,438 década para E no recalque; 0,269 e 0,098 para E e φ na "
         "pressão máxima).")
    figure(doc, RENDERS / "ml_xai_shap_importancia_global.png", 16,
           "Figura 22. Importância global SHAP (média do valor absoluto, em décadas do "
           "alvo) dos cinco parâmetros para GP, MLP e RF: recalque final (A), pressão "
           "máxima (B) e t~90~ (C)",
           FONTE_RES)
    usp_table(
        doc,
        "Tabela 12. Importância SHAP global de cada parâmetro por alvo escalar (média do "
        "valor absoluto, em décadas do alvo): substitutos contra a referência analítica",
        ["Alvo", "Parâmetro", "GP", "MLP", "RF", "Analítico"],
        [
            ["Recalque máximo", "log~10~(E)", "0,459", "0,456", "0,440",
             "0,460"],
            ["", "ν", "0,067", "0,068", "0,023", "0,067"],
            ["", "log~10~(k)", "0,000", "0,002", "0,016", "0,000"],
            ["", "α", "0,000", "0,001", "0,004", "0,000"],
            ["", "φ", "0,000", "0,001", "0,003", "0,000"],
            ["Pressão máxima", "log~10~(E)", "0,290", "0,288", "0,286",
             "0,290"],
            ["", "φ", "0,098", "0,100", "0,041", "0,098"],
            ["", "ν", "0,042", "0,045", "0,018", "0,042"],
            ["", "α", "0,018", "0,017", "0,010", "0,018"],
            ["", "log~10~(k)", "0,000", "0,001", "0,016", "0,000"],
            ["t~90~", "log~10~(k)", "0,761", "0,759", "0,749", "0,766"],
            ["", "log~10~(E)", "0,539", "0,529", "0,510", "0,541"],
            ["", "α", "0,155", "0,164", "0,062", "0,159"],
            ["", "ν", "0,079", "0,079", "0,027", "0,075"],
            ["", "φ", "0,031", "0,032", "0,020", "0,030"],
        ],
        [3.4, 2.8, 2.2, 2.2, 2.2, 2.4],
        [LEFT, CENTER, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    para(doc,
         "A Figura 23 sobrepõe, para o GP, a importância SHAP do substituto à da "
         "referência analítica, alvo a alvo. As barras coincidem visualmente em todos os "
         "parâmetros, inclusive nos efeitos secundários (ν no recalque, φ e ν na pressão "
         "máxima, α no t~90~), e a permeabilidade tem contribuição rigorosamente nula "
         "nos dois alvos de amplitude, como prevê a teoria.")
    figure(doc, RENDERS / "ml_xai_shap_vs_analitico.png", 16,
           "Figura 23. Importância SHAP global do substituto GP contra a referência "
           "analítica de Biot e Terzaghi, sob o mesmo protocolo: recalque final (A), "
           "pressão máxima (B) e t~90~ (C)",
           FONTE_RES)
    para(doc,
         "A leitura física é direta. O recalque final é s~∞~ = q~0~H/M~oed~, de modo que a "
         "elasticidade logarítmica em E é −1 e E varre 1,7 década na amostragem, "
         "exatamente as 0,46 década observadas; a pressão máxima é a resposta não drenada "
         "inicial, na qual solos moles transferem a carga ao fluido; e a permeabilidade "
         "controla quando a consolidação ocorre, e não quanto: seu SHAP é próximo de zero "
         "no recalque e na pressão, mas dominante no t~90~, que é proporcional a H²/c~v~, "
         "com c~v~ proporcional a k.")
    para(doc,
         "No nível local, o LIME com ajuste linear contínuo (5.000 perturbações por "
         "instância) explicou cinco instâncias deliberadamente extremas do t~90~ do GP (os "
         "mínimos e máximos de k e de E no teste e um caso típico), com os pesos "
         "consolidados na Tabela 13. O peso de k manteve-se em −0,85 por desvio-padrão "
         "nas cinco instâncias, equivalente ao gradiente de −0,99 década de t~90~ por "
         "década de k, contra −1,0 exato da teoria. Acompanharam-no o peso negativo de E "
         "(−0,51 a −0,56, pelas duas vias já discutidas), o peso positivo de α (+0,18 a "
         "+0,20), que retarda a consolidação ao ampliar o armazenamento, e o peso "
         "negativo menor de ν, que enrijece o módulo edométrico. Os ajustes locais "
         "explicaram entre 0,958 e 0,983 da variância nas vizinhanças perturbadas. A "
         "estabilidade dos pesos entre instâncias extremas confirma a resposta quase "
         "log-linear em todo o domínio amostrado, e o gradiente teórico recuperado dá ao "
         "usuário da plataforma uma regra prática auditada: uma década a menos de "
         "permeabilidade, uma década a mais de tempo de consolidação.")
    usp_table(
        doc,
        "Tabela 13. Pesos locais do LIME para o t~90~ do GP em cinco instâncias extremas "
        "do conjunto de teste (décadas do alvo por desvio-padrão da entrada) e R² do "
        "ajuste local",
        ["Instância", "log~10~(k)", "log~10~(E)", "α", "ν", "φ",
         "R² local"],
        [
            ["k mínimo", "−0,850", "−0,525", "+0,192", "−0,099", "−0,008",
             "0,982"],
            ["k máximo", "−0,850", "−0,557", "+0,197", "−0,084", "−0,025",
             "0,968"],
            ["E mínimo (solo mole)", "−0,851", "−0,512", "+0,175",
             "−0,108", "−0,006", "0,983"],
            ["E máximo (rígido)", "−0,845", "−0,539", "+0,181", "−0,136",
             "−0,036", "0,958"],
            ["Caso típico", "−0,851", "−0,553", "+0,201", "−0,121",
             "−0,032", "0,971"],
        ],
        [3.9, 2.1, 2.1, 1.9, 1.9, 1.9, 2.0],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    para(doc,
         "Uma corroboração independente veio dos próprios hiperparâmetros aprendidos pelo "
         "GP: os comprimentos de escala do núcleo de Matérn anisotrópico da eq. (7) "
         "funcionam como detector automático de relevância (Rasmussen e Williams, 2006). "
         "A Tabela 14 apresenta os núcleos ajustados dos seis modelos GP. Para o t~90~, o "
         "núcleo aprendeu escalas de 44,9 para k, 4,04 para E, 11,2 para α, 12,3 para φ e "
         "16,6 para ν; para o recalque e todos os demais alvos, a escala de k saturou no "
         "limite superior da busca (10³), sinal de que a variável foi descartada pelo "
         "modelo. A escala pequena de E indica não linearidade (curvatura) naquela "
         "direção, enquanto o SHAP mede amplitude de efeito: k tem efeito grande, porém "
         "quase perfeitamente linear (−1 década por década), e por isso as duas métricas "
         "se complementam sem se contradizer. Note-se ainda o ruído aprendido pelo "
         "WhiteKernel, da ordem de 10^-12^ (o piso numérico) em todos os alvos, exceto no "
         "t~90~ (9,9 × 10^-4^), coerente com a quase descontinuidade da definição "
         "operacional desse alvo, discutida a seguir.")
    usp_table(
        doc,
        "Tabela 14. Núcleos de Matérn 5/2 aprendidos pelo GP: amplitude, comprimentos de "
        "escala por entrada padronizada e ruído do WhiteKernel",
        ["Alvo", "Ampl.", "ℓ log~10~k", "ℓ log~10~E", "ℓ α", "ℓ φ", "ℓ ν",
         "Ruído"],
        [
            ["Recalque máximo", "26,7", "10³", "200", "638", "368", "36,8",
             "10^-12^"],
            ["Pressão máxima", "14,1", "10³", "21,7", "42,0", "22,8",
             "24,1", "10^-12^"],
            ["t~90~", "8,08", "44,9", "4,04", "11,2", "12,3", "16,6",
             "9,9 × 10^-4^"],
            ["Campo de pressão", "2,90", "10³", "10,2", "20,4", "13,6",
             "22,9", "10^-12^"],
            ["Campo de deslocamento", "9,36", "10³", "12,9", "90,3",
             "93,1", "36,3", "10^-12^"],
            ["Campo de von Mises", "5,13", "10³", "22,5", "52,3", "30,9",
             "31,6", "10^-12^"],
        ],
        [3.6, 1.5, 2.0, 2.0, 1.4, 1.4, 1.4, 2.7],
        [LEFT, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    para(doc,
         "Um achado metodológico da explicabilidade merece registro. A definição de t~90~ "
         "do conjunto de dados usa a curva de recalque completa do MEF, incluindo o "
         "recalque imediato não drenado. Com o fator tempo clássico da teoria de "
         "consolidação (T~v~ = 0,848 para 90%), a aproximação analítica explicaria apenas "
         "R² = 0,55 dos t~90~ observados; ao reproduzir a definição exata do conjunto, isto "
         "é, o cruzamento de 90% do recalque final com a fração não drenada "
         "r = s~0~/s~∞~, o R² sobe para 0,9997. É essa parcela r que amplifica o papel "
         "de E e de α no t~90~ e faz o alvo colapsar para o primeiro passo temporal em "
         "amostras rígidas com coeficiente de Biot baixo, razão física de o t~90~ ser o "
         "alvo mais difícil para todos os modelos (Tabela 9). O episódio reforça uma lição "
         "de ciência de dados aplicada: explicar um modelo exige, antes, explicar a "
         "definição operacional do próprio alvo.")

    subheading(doc, SUBTITULOS[5])
    para(doc,
         "A análise global de sensibilidade utilizou o esquema de Saltelli com 512 "
         "amostras-base, ou 6.144 avaliações do modelo, executadas pelo GP em 1,2 s. O "
         "mesmo estudo custaria cerca de 20,4 h no MEF, uma aceleração de 63.048 vezes que "
         "ilustra o valor prático do substituto para estudos paramétricos. Os índices de "
         "primeira ordem (S1) e totais (ST), com intervalos de confiança [IC] de 95% por "
         "\"bootstrap\" (1.000 reamostragens), foram calculados também sobre a referência "
         "analítica, e a diferença máxima entre substituto e analítico foi de 0,0013 em "
         "valor absoluto (Tabela 15 e Figura 24). A fidelidade do avaliador nos 6.144 "
         "pontos de Saltelli foi verificada de forma independente contra o analítico, com "
         "erro L2 de 0,15% no recalque, 1,27% na pressão máxima e 4,24% no t~90~; para "
         "fins de decomposição de variância, o substituto é indistinguível do modelo "
         "físico.")
    usp_table(
        doc,
        "Tabela 15. Índices de Sobol de primeira ordem (S1) e totais (ST) dos parâmetros "
        "dominantes de cada saída, com intervalo de confiança \"bootstrap\" de 95%: "
        "substituto (GP) contra referência analítica",
        ["Saída", "Parâmetro", "S1 ± IC", "ST ± IC", "S1 analít.",
         "ST analít."],
        [
            ["Recalque máximo", "E", "0,938 ± 0,130", "0,958 ± 0,100",
             "0,938", "0,958"],
            ["Pressão máxima", "E", "0,823 ± 0,095", "0,826 ± 0,094",
             "0,824", "0,828"],
            ["Pressão máxima", "φ", "0,098 ± 0,042", "0,115 ± 0,019",
             "0,099", "0,116"],
            ["t~90~", "k", "0,379 ± 0,204", "0,868 ± 0,443", "0,379",
             "0,868"],
            ["t~90~", "E", "0,108 ± 0,063", "0,595 ± 0,260", "0,108",
             "0,596"],
            ["log~10~(t~90~)", "k", "0,659 ± 0,085", "0,659 ± 0,068",
             "0,660", "0,660"],
            ["log~10~(t~90~)", "E", "0,287 ± 0,060", "0,294 ± 0,035",
             "0,287", "0,294"],
        ],
        [3.3, 2.4, 3.0, 3.0, 2.15, 2.15],
        [LEFT, CENTER, WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT,
         WD_ALIGN_PARAGRAPH.RIGHT, WD_ALIGN_PARAGRAPH.RIGHT],
        FONTE_RES)
    figure(doc, RENDERS / "ml_sobol_s1_st_barras.png", 16,
           "Figura 24. Índices de Sobol S1 e ST dos cinco parâmetros, com intervalos de "
           "confiança \"bootstrap\" de 95%: recalque máximo (A), pressão máxima (B) e "
           "t~90~ (C)",
           FONTE_RES)
    para(doc,
         "Das duas hipóteses físicas do projeto de pesquisa, a segunda (o módulo de Young "
         "domina o deslocamento máximo) foi confirmada com S1 = 0,94 e ST = 0,96, com o "
         "coeficiente de Poisson como efeito secundário via módulo edométrico. A primeira "
         "(a permeabilidade domina o campo de pressão) foi refutada para o alvo de pressão "
         "máxima: E dominou (ST = 0,83) e k teve índice praticamente nulo. A explicação "
         "física está na construção do conjunto de dados. Com a grade temporal adaptativa "
         "(T = 2H²/c~v~), a grade adimensional T~v~ é idêntica para todas as amostras, e o "
         "máximo de pressão sobre a linha reduz-se à resposta inicial não drenada "
         "p~0~ = αMP~0~/(M~oed~ + α²M), que não depende de k. A influência da "
         "permeabilidade migra integralmente para o tempo físico de consolidação: k domina "
         "o t~90~ (ST = 0,87; em log~10~ do alvo, S1 = 0,66 com intervalo estreito). Longe "
         "de contradizer a física, o resultado evidencia que a escolha do alvo e da "
         "adimensionalização redistribui a variância entre os parâmetros. A hipótese "
         "original permanece válida para a pressão residual em tempo físico fixo, "
         "convenção do gerador analítico anterior do projeto, e o episódio constitui um "
         "alerta metodológico relevante para estudos de sensibilidade em consolidação.")
    para(doc,
         "A Figura 25 resume a mesma informação em formato de tornado, separando o efeito "
         "de primeira ordem das interações (ST − S1). No recalque e na pressão máxima, o "
         "comportamento é essencialmente aditivo (soma de S1 acima de 0,94), enquanto no "
         "t~90~ em segundos quase metade da variância vem da interação k × E, herança da "
         "grande amplitude do alvo (cerca de 3,7 décadas na amostragem uniforme deste "
         "estudo), que também alarga os intervalos de confiança da Tabela 15. "
         "Na escala log~10~(t~90~), mais interpretável, a decomposição volta a ser aditiva "
         "(soma de S1 de 0,99), com k respondendo por 0,66 da variância e E por 0,29.")
    figure(doc, RENDERS / "ml_sobol_tornado.png", 16,
           "Figura 25. Tornado de sensibilidade dos alvos escalares, com o índice total "
           "ST e o índice de primeira ordem S1 sobreposto, cujo excedente corresponde às "
           "interações: recalque final (A), pressão máxima (B) e t~90~ (C)",
           FONTE_RES)

    subheading(doc, SUBTITULOS[6])
    para(doc,
         "A exigência de reprodutibilidade integral foi verificada com evidências de "
         "execução real. No MLflow, todos os experimentos (o HPO clássico, no "
         "experimento \"classical_fem\", com 161 execuções registradas, e ainda FNO, "
         "PINN, comparação final, UQ, XAI e Sobol) guardaram parâmetros, métricas por "
         "variável e artefatos, de modo que cada número desta seção é recuperável a "
         "partir do próprio artefato que o reporta. A Figura 26 mostra a lista de "
         "execuções desse experimento na interface do rastreador, e a Figura 27 resume o "
         "conteúdo do registro exportado do servidor: o número de execuções de cada "
         "experimento e o melhor objetivo de validação alcançado por cada estudo de "
         "otimização de hiperparâmetros, que já ordena as três famílias clássicas como "
         "o conjunto de teste viria a ordená-las (GP, MLP e RF, com quase duas ordens "
         "de grandeza entre os extremos). No DVC, o grafo de estágios (geração do "
         "conjunto de dados, conversão para Zarr, treinamentos, avaliação e "
         "sensibilidade), do qual o Código 6 mostrou um estágio, reportou estado íntegro "
         "(\"data and pipelines are up to date\") e sincronizado com o remoto S3 (\"cache "
         "and remote are in sync\"). Esse estado atesta a integridade das somas de "
         "verificação e a sincronia com o remoto, e não uma reexecução, pois os estágios "
         "pesados permaneceram congelados após terem sido executados nos contêineres "
         "correspondentes.")
    para(doc,
         "No Dagster, a definição de orquestração do trabalho (Figura 28) organizou oito "
         "ativos em quatro grupos: dados de treinamento, modelos substitutos, validação e "
         "análise. A materialização efetivamente executada, registrada em "
         "resultados/ml/mlops/evidencia-dagster.txt, cobriu os três ativos do fluxo "
         "analítico legado (atributos de duzentas amostras por hipercubo latino, alvos de "
         "Terzaghi e os três modelos clássicos) na execução 05e455f3, de 9 jul. 2026, "
         "disparada pela linha de comando com um arranjo auxiliar montado fora do "
         "repositório, porque o módulo de definições canônico não carrega sem modificação "
         "nas versões de Dagster testadas. A orquestração do fluxo de elementos finitos "
         "deste trabalho, do qual saíram os cinco substitutos, coube ao DVC. No MinIO "
         "(Figura 29), os \"buckets\" versionados armazenam dados e artefatos endereçáveis "
         "por conteúdo: \"mlflow-artifacts\", com 352,7 MiB em 131 objetos organizados por "
         "experimento, e \"poroelasticidade\", o remoto do DVC.")
    figure(doc, ASSETS / "ds-10-mlflow-runs-recorte.png", 15.5,
           "Figura 26. Execuções do experimento \"classical_fem\" no MLflow (recorte "
           "composto da mesma página; interface em inglês): a tabela de execuções, com "
           "as execuções finais e os estudos de HPO de RF e MLP, e o rodapé, que informa "
           "101 execuções carregadas; a lista é paginada, e o botão \"Load more\" traz as "
           "demais, até as 161 do experimento",
           FONTE_RES)
    figure(doc, ASSETS / "ds-11-mlflow-execucoes-finais.png", 16,
           "Figura 27. Registro de experimentos do MLflow: execuções registradas por "
           "experimento (A) e melhor objetivo de validação de cada estudo de HPO do "
           "experimento \"classical_fem\", por família de modelo e por tarefa (B)",
           "Fonte: Resultados originais da pesquisa, a partir da evidência de "
           "rastreamento exportada do MLflow")
    figure(doc, ASSETS / "ds-12-dagster-job-recorte.png", 13.5,
           "Figura 28. Ativos de aprendizado de máquina definidos no Dagster, agrupados "
           "por etapa (recorte; interface em inglês): dados de treinamento com dois "
           "ativos, modelos substitutos com três, validação com um e análise com dois",
           FONTE_RES)
    figure(doc, ASSETS / "ds-13-minio-buckets-recorte.png", 15.5,
           "Figura 29. Armazenamento de objetos MinIO (recorte; interface em inglês): na "
           "barra lateral, os dois \"buckets\" do projeto, \"mlflow-artifacts\" e "
           "\"poroelasticidade\" (remoto do DVC), e, ao centro, o primeiro deles aberto, "
           "com 352,7 MiB em 131 objetos distribuídos por pastas de experimento",
           FONTE_RES)
    para(doc,
         "O resultado final para o usuário aparece nas Figuras 30 e 31. A página de "
         "\"analytics\" da plataforma Poro3D, cuja interface é integralmente em inglês, "
         "lista os cinco modelos substitutos com o tipo, o número de amostras de "
         "treinamento e o R² agregado no conjunto de teste, todos provenientes da "
         "execução unificada de avaliação desta pesquisa. Os valores exibidos coincidem "
         "com os R² agregados da Tabela 7 a menos do arredondamento da interface na "
         "quarta casa decimal (as tabelas truncam), com o do processo gaussiano "
         "(0,999989) exibido como 1,0000. A Figura 31 abre a linha do processo gaussiano e "
         "mostra o cartão de métricas detalhadas. O catálogo publicado deriva o tempo de "
         "inferência e a aceleração do mesmo arquivo de avaliação que alimenta a "
         "Tabela 7, de modo que os valores coincidem: o cartão exibe 2,6277 ms (o tempo da "
         "Tabela 7 com quatro casas decimais em vez de uma) e a aceleração de 4.559 "
         "vezes, que a interface arredonda na exibição para \"5k×\", forma compacta "
         "repetida no cartão de estatísticas rápidas da Figura 30. O mesmo vale para os "
         "demais modelos, como a PINN, com 9,5115 ms e 1.260 vezes. Página publicada e "
         "texto remetem, portanto, a uma única execução de medição, a mesma que produziu "
         "as demais métricas, e os valores de referência deste trabalho são os da "
         "Tabela 7. Cabe ainda uma precisão sobre o painel de sensibilidade visível na "
         "Figura 30: ele declara o próprio escopo (a sensibilidade do conjunto de "
         "treinamento, compartilhada por todos os substitutos) e é calculado sobre a "
         "aproximação analítica unidimensional de Terzaghi, e não sobre as predições dos "
         "cinco modelos. Os índices de Sobol da Tabela 15, obtidos por amostragem de "
         "Saltelli sobre o substituto GP, são resultado desta pesquisa e não o conteúdo "
         "daquele painel. As duas figuras registram a versão final publicada, de "
         "23 set. 2026, no modo de cálculo hospedado, que é o modo padrão, declarado ao "
         "usuário na barra de status, no qual o resolvedor analítico de Terzaghi é "
         "avaliado no servidor da aplicação. Assim, convertem a comparação desta seção "
         "em ferramenta interativa de apoio à decisão para exploração paramétrica em "
         "tempo quase real.")
    figure(doc, ASSETS / "ds-16-analytics-publicado.png", 15.5,
           "Figura 30. Página de \"analytics\" da plataforma Poro3D publicada (recorte; "
           "interface em inglês): inventário dos cinco modelos substitutos com tipo, R² "
           "agregado de teste, amostras de treinamento e data da avaliação, ao lado dos "
           "cartões de sensibilidade do conjunto de treinamento e de estatísticas "
           "rápidas",
           FONTE_RES)
    figure(doc, ASSETS / "ds-17-analytics-gp-recorte.png", 13,
           "Figura 31. Cartão de métricas detalhadas do processo gaussiano na mesma "
           "página (recorte; interface em inglês): R², MAE e RMSE agregados das três "
           "variáveis de campo, amostras de treinamento, tempo de inferência "
           "(2,6277 ms) e aceleração sobre o MEF (4.559 vezes, exibida como \"5k×\")",
           FONTE_RES)

    subheading(doc, SUBTITULOS[7])
    para(doc,
         "Os resultados convergem para uma explicação única, antecipada na análise do "
         "conjunto de dados. O espectro de valores singulares da Figura 4 mostrou que o "
         "problema efetivo tem posto um a dois; com 350 amostras de treinamento e cinco "
         "entradas, o aprendizado dos campos equivale a poucas regressões suaves em baixa "
         "dimensão. Esse é o regime nominal da regressão por processos gaussianos, no qual "
         "a posterior exata é computável, os comprimentos de escala ARD selecionam as "
         "variáveis relevantes e 350 pontos bastam para cobrir o domínio (Rasmussen e "
         "Williams, 2006). O GP venceu em acurácia (Tabelas 6 e 7), robustez de cauda "
         "(Tabela 8), incerteza calibrada (Tabela 11) e custo de inferência, não por "
         "acaso, mas porque a estrutura do problema coincide com as hipóteses do método.")
    para(doc,
         "O cenário inverte-se nos regimes para os quais os operadores neurais foram "
         "concebidos. Li et al. (2021) reportaram as acelerações emblemáticas do FNO em "
         "famílias de soluções com conteúdo espectral rico, como a turbulência "
         "bidimensional com milhares de amostras de treinamento, nas quais não existe "
         "representação de posto baixo; nesse cenário, a convolução espectral com milhões "
         "de parâmetros explora a estrutura que aqui não havia. O mesmo vale para campos "
         "volumétricos completos e geometrias variáveis, em que a saída deixa de caber em "
         "uma base de oito componentes (Kovachki et al., 2023). A PINN, por sua vez, "
         "conserva o nicho de resposta contínua em (ζ, T~v~) e de robustez de cauda via "
         "regularização física (Tabela 8), com o menor erro no transiente intermediário "
         "(Tabela 10). A conclusão metodológica é de arquitetura condicional: medir "
         "primeiro a dimensão intrínseca do problema, pois um espectro SVD custa "
         "segundos, e só então escolher a família de modelo.")
    para(doc,
         "O custo total de propriedade reforça a mesma hierarquia neste regime. Em "
         "treinamento, o ajuste do GP de campos reduz-se a fatorações de ordem 350 por "
         "saída, executadas em segundos, enquanto o FNO final custou 1.696 s, sua "
         "variante MC Dropout 1.185 s e a PINN 5.590 s no treino final, além de 6.792 s "
         "na busca do peso físico (Tabela 3). Em uso, a predição média do GP custa "
         "2,6 ms e a predição com incerteza (média e desvio posterior) custa 5,9 ms, "
         "aceleração de 1.922 vezes sobre a referência conservadora de tempo; a predição "
         "com incerteza do FNO, ao contrário, exige 50 passagens estocásticas e consome "
         "6,2 s por amostra, aceleração de apenas 1,8 vez sobre o próprio MEF, de modo que "
         "o custo da incerteza por amostragem quase anula o ganho do substituto. Em "
         "auditoria, por fim, a análise de Sobol completa custou 1,2 s no GP contra "
         "20,4 h estimadas no MEF. É nesse tipo de estudo, impraticável com o resolvedor, "
         "que o substituto muda o fluxo de trabalho de engenharia.")
    para(doc,
         "Quanto à generalização, os dados de extrapolação delimitam o alcance de cada "
         "abordagem. Fora do domínio de treinamento, o GP degradou de forma contida "
         "(8,1% na pressão) e sinalizou a degradação pela variância posterior "
         "(razões de 4,6 a 15,2 no desvio-padrão), enquanto o FNO com MC Dropout errou "
         "40,3% na pressão e 63,7% no deslocamento sem qualquer aumento da incerteza "
         "estimada (razões de 0,99 a 1,01): a limitação teórica do MC Dropout como "
         "aproximação bayesiana (Gal e Ghahramani, 2016) manifestou-se integralmente na "
         "prática. Nenhum substituto, contudo, deve operar fora do domínio amostrado. A "
         "diferença é que o GP avisa quando isso ocorre, condição necessária para o "
         "acoplamento seguro ao fluxo interativo da plataforma.")
    para(doc,
         "O contraste com a literatura de aprendizado de operadores merece, por fim, uma "
         "nuance. Os resultados não contradizem Li et al. (2021) nem Lu et al. (2021), "
         "cujas demonstrações ocorrem em regimes de dados e de complexidade espectral "
         "distintos, mas circunscrevem o domínio de validade daquelas conclusões. Em "
         "simulação de alta fidelidade, o orçamento de poucas centenas de amostras é a "
         "regra, não a exceção, pois cada amostra custa minutos ou horas de resolvedor. "
         "Comparações que omitem linhas de base clássicas fortes, com redução de "
         "dimensionalidade e otimização de hiperparâmetros equivalentes, tendem a "
         "superestimar o benefício líquido dos operadores neurais nesse regime, e é "
         "exatamente esse o tipo de comparação controlada, com protocolo único de "
         "partições e métricas, que este trabalho documentou.")
    para(doc,
         "Seis limitações delimitam o alcance dos resultados. Primeira: os substitutos "
         "foram treinados em uma única geometria (coluna de consolidação lateralmente "
         "confinada) e em uma linha de sondagem; geometrias arbitrárias e campos "
         "volumétricos completos exigem novo conjunto de dados, e é nesse regime, de "
         "maior riqueza espectral, que se espera que o FNO recupere vantagem sobre os "
         "métodos de núcleo. Segunda: a grade temporal adimensional comum a todas as "
         "amostras, embora conveniente para o aprendizado, colapsou a variedade de "
         "campos para baixa dimensão intrínseca e transferiu para a definição dos alvos "
         "parte da estrutura de sensibilidade, como discutido. Terceira: o MC Dropout "
         "mostrou-se inadequado como quantificador de incerteza neste problema, e "
         "alternativas como comitês profundos ou predição conformal são o caminho "
         "natural para dotar operadores neurais de incerteza confiável. Quarta: os "
         "tempos de inferência foram medidos em CPU; em unidade de processamento gráfico "
         "[GPU], a vantagem relativa do FNO tende a crescer com o tamanho do lote. "
         "Quinta: a referência analítica da extrapolação cobre pressão e deslocamento, "
         "mas não a tensão de von Mises, cuja qualidade fora do domínio foi avaliada "
         "apenas de forma indireta; além disso, todas as simulações usam carga única de "
         "1 MPa no topo, e, embora na poroelasticidade linear a carga apenas reescale a "
         "resposta, essa invariância não foi verificada empiricamente com o conjunto "
         "atual. Sexta: o conjunto de 500 amostras e os cinco substitutos foram gerados e "
         "treinados com o resolvedor no estado anterior à correção de física de setembro "
         "de 2026, que inverteu o sinal da tração de Neumann, e não foram regerados nem "
         "retreinados depois dela. As métricas relativas aqui reportadas não mudam, porque "
         "referência e predição provêm do mesmo conjunto, mas a convenção de sinal do "
         "deslocamento registrada nos metadados do arquivo deixou de corresponder à que o "
         "resolvedor produz hoje.")
    para(doc,
         "Como perspectivas, o mesmo fluxo de processamento, validado, versionado e "
         "orquestrado, permite escalar o número de amostras e de geometrias sem alteração "
         "estrutural, reavaliar o FNO em regime de dados abundantes, incorporar predição "
         "conformal sobre qualquer dos modelos e acoplar o GP, com sua incerteza "
         "calibrável, ao fluxo interativo da plataforma para decidir, consulta a consulta, "
         "entre a resposta em milissegundos do substituto e o acionamento do resolvedor "
         "completo.")

    # ------------------------------------------------------- Conclusões ----
    heading(doc, "Conclusões")
    para(doc,
         "Este trabalho demonstrou a viabilidade de complementar, para fins de exploração "
         "paramétrica, um resolvedor de elementos finitos de poroelasticidade "
         "tridimensional por modelos substitutos de aprendizado de máquina treinados com "
         "simulações validadas analiticamente. As cinco abordagens atenderam aos critérios "
         "de aceitação documentados, e o processo gaussiano com redução por componentes "
         "principais dominou a fronteira entre acurácia e tempo, forneceu incerteza que "
         "cresceu junto à borda do domínio e produziu explicações coerentes com as "
         "fórmulas fechadas da consolidação; a rede informada pela física ficou em "
         "segundo lugar, com resíduo físico verificado em pontos inéditos. Para a tomada "
         "de decisão em engenharia, os resultados indicaram que, em problemas "
         "paramétricos de baixa dimensão intrínseca e orçamento de dados limitado, "
         "métodos clássicos com incerteza nativa devem ser a primeira escolha, pois "
         "sinalizam quando acionar o resolvedor completo, e que a definição do alvo e a "
         "adimensionalização do tempo redistribuem a influência dos parâmetros, o que "
         "exige cautela na formulação de estudos paramétricos.")
    para(doc,
         "A validade dos substitutos restringiu-se a uma geometria, a uma linha de "
         "sondagem, a uma carga e às faixas paramétricas amostradas, com tempos medidos "
         "em CPU e um conjunto de dados gerado antes da última correção de sinal do "
         "resolvedor. Trabalhos futuros devem estender o conjunto a geometrias variáveis e "
         "campos volumétricos, regime em que os operadores neurais podem recuperar "
         "vantagem, avaliar predição conformal e comitês profundos para a incerteza dos "
         "modelos neurais e regerar os dados com o resolvedor corrigido. O fluxo de "
         "processamento versionado e rastreado, que permite auditar e reproduzir cada "
         "resultado, torna essas extensões diretas.")

    # ------------------------------------------------------ Referências ----
    # Modelos do Manual: artigo (19.1), livro (19.2), documento online (19.4),
    # documento jurídico (19.5) e trabalho em anais (19.6). Intervalos de
    # páginas sempre com hífen (19.1).
    heading(doc, "Referências")
    refs = [
        "Akiba, T.; Sano, S.; Yanase, T.; Ohta, T.; Koyama, M. 2019. Optuna: a "
        "next-generation hyperparameter optimization framework. In: ACM SIGKDD "
        "International Conference on Knowledge Discovery and Data Mining, 2019, "
        "Anchorage, AK, EUA. Anais... p. 2623-2631.",
        "Baratta, I.A.; Dean, J.P.; Dokken, J.S.; Habera, M.; Hale, J.S.; Richardson, "
        "C.N.; Rognes, M.E.; Scroggs, M.W.; Sime, N.; Wells, G.N. 2023. DOLFINx: the next "
        "generation FEniCS problem solving environment. Disponível em: "
        "<https://doi.org/10.5281/zenodo.10447666>. Acesso em: 15 mar. 2026.",
        "Biot, M.A. 1941. General theory of three-dimensional consolidation. Journal of "
        "Applied Physics 12(2): 155-164.",
        "Brasil. 2016. Resolução nº 510, de 7 de abril de 2016, do Conselho Nacional de "
        "Saúde. Dispõe sobre as normas aplicáveis a pesquisas em Ciências Humanas e "
        "Sociais. Diário Oficial da União, Brasília, 24 maio 2016. Seção 1, p. 44-46.",
        "Cryer, C.W. 1963. A comparison of the three-dimensional consolidation theories "
        "of Biot and Terzaghi. The Quarterly Journal of Mechanics and Applied Mathematics "
        "16(4): 401-412.",
        "Gal, Y.; Ghahramani, Z. 2016. Dropout as a Bayesian approximation: representing "
        "model uncertainty in deep learning. In: International Conference on Machine "
        "Learning, 2016, Nova York, NY, EUA. Anais... p. 1050-1059.",
        "Gil, A.C. 2002. Como Elaborar Projetos de Pesquisa. 4ed. Atlas, São Paulo, SP, "
        "Brasil.",
        "Herman, J.; Usher, W. 2017. SALib: an open-source Python library for "
        "sensitivity analysis. Journal of Open Source Software 2(9): 97.",
        "Kadeethum, T.; Jørgensen, T.M.; Nick, H.M. 2021. Physics-informed neural "
        "networks for solving nonlinear diffusivity and Biot's equations. PLoS ONE 16(5): "
        "e0251283.",
        "Kovachki, N.; Li, Z.; Liu, B.; Azizzadenesheli, K.; Bhattacharya, K.; Stuart, A.; "
        "Anandkumar, A. 2023. Neural operator: learning maps between function spaces with "
        "applications to PDEs. Journal of Machine Learning Research 24(89): 1-97.",
        "Li, Z.; Kovachki, N.; Azizzadenesheli, K.; Liu, B.; Bhattacharya, K.; "
        "Stuart, A.; Anandkumar, A. 2021. Fourier neural operator for parametric partial "
        "differential equations. In: International Conference on Learning "
        "Representations, 2021, Viena, Áustria (evento virtual). Anais... Disponível em: "
        "<https://openreview.net/forum?id=c8P9NQVtmnO>. Acesso em: 12 mar. 2026.",
        "Lu, L.; Jin, P.; Pang, G.; Zhang, Z.; Karniadakis, G.E. 2021. Learning "
        "nonlinear operators via DeepONet based on the universal approximation theorem of "
        "operators. Nature Machine Intelligence 3(3): 218-229.",
        "Lundberg, S.M.; Lee, S.I. 2017. A unified approach to interpreting model "
        "predictions. In: Conference on Neural Information Processing Systems, 2017, "
        "Long Beach, CA, EUA. Anais... p. 4765-4774.",
        "Mandel, J. 1953. Consolidation des sols (étude mathématique). Géotechnique "
        "3(7): 287-299.",
        "McKay, M.D.; Beckman, R.J.; Conover, W.J. 1979. A comparison of three methods "
        "for selecting values of input variables in the analysis of output from a "
        "computer code. Technometrics 21(2): 239-245.",
        "Raissi, M.; Perdikaris, P.; Karniadakis, G.E. 2019. Physics-informed neural "
        "networks: a deep learning framework for solving forward and inverse problems "
        "involving nonlinear partial differential equations. Journal of Computational "
        "Physics 378: 686-707.",
        "Rasmussen, C.E.; Williams, C.K.I. 2006. Gaussian Processes for Machine "
        "Learning. MIT Press, Cambridge, MA, EUA.",
        "Ribeiro, M.T.; Singh, S.; Guestrin, C. 2016. \"Why should I trust you?\": "
        "explaining the predictions of any classifier. In: ACM SIGKDD International "
        "Conference on Knowledge Discovery and Data Mining, 2016, San Francisco, CA, EUA. "
        "Anais... p. 1135-1144.",
        "Sobol, I.M. 2001. Global sensitivity indices for nonlinear mathematical models "
        "and their Monte Carlo estimates. Mathematics and Computers in Simulation "
        "55(1-3): 271-280.",
        "Terzaghi, K. 1943. Theoretical Soil Mechanics. John Wiley & Sons, New York, NY, "
        "EUA.",
        "Wang, H.F. 2000. Theory of Linear Poroelasticity with Applications to "
        "Geomechanics and Hydrogeology. Princeton University Press, Princeton, NJ, EUA.",
    ]
    for i, r in enumerate(refs):
        para(doc, r, align=LEFT, spacing=1.0, indent=None)
        if i < len(refs) - 1:
            blank(doc, 1.0)

    # -------------------------------------------------------- Apêndice A ---
    # Nos apêndices a numeração de tabelas recomeça (Manual, 16.9).
    page_break(doc)
    para(doc, "**Apêndice A. Tabela de rastreabilidade dos critérios do projeto "
              "de pesquisa**",
         align=LEFT, spacing=1.5, indent=None, keep_next=True)
    blank(doc)
    para(doc,
         "A Tabela 1 deste apêndice relaciona cada critério mensurável do projeto de "
         "pesquisa ao resultado obtido e à respectiva situação.")
    usp_table(
        doc,
        "Tabela 1. Rastreabilidade entre os critérios mensuráveis do projeto de pesquisa "
        "e os resultados obtidos",
        ["Critério do projeto de pesquisa", "Resultado obtido", "Situação"],
        [
            ["Treinar e comparar cinco abordagens (FNO, PINN, GP, MLP, RF)",
             "Cinco modelos avaliados uma única vez no teste (75 amostras)",
             "Atendido"],
            ["Comparação por R², L2 relativo, MAE, RMSE e tempo de "
             "inferência",
             "Métricas completas nas Tabelas 6 a 9", "Atendido"],
            ["R² ≥ 0,90 e L2 ≤ 10% por variável, em ao menos duas de cinco "
             "abordagens",
             "Cinco de cinco aprovadas em todas as variáveis", "Superado"],
            ["Validação contra Terzaghi, Mandel e Cryer",
             "Resolvedor: 0,48%, 0,39% e 0,98% (< 2%); substitutos contra "
             "Terzaghi: 5,28% a 9,47% (piso do gerador: 5,19%)", "Atendido"],
            ["Sensibilidade com índices de Sobol",
             "S1 e ST com intervalos de confiança de 95% em 6.144 "
             "avaliações; desvio máximo de 0,0013 ante o analítico",
             "Atendido"],
            ["Expectativa: E domina o deslocamento máximo",
             "Confirmada: S1 = 0,94 e ST = 0,96", "Atendido"],
            ["Expectativa: k domina o campo de pressão",
             "Refutada para o pico de pressão (E domina); k domina o t~90~ "
             "(ST = 0,87)", "Parcial (discutido)"],
            ["UQ identifica a proximidade da borda do domínio",
             "GP: Spearman de 0,62 a 0,82 (p < 10^-8^) em todas as saídas; FNO "
             "com MC Dropout: parcial", "Atendido (GP)"],
            ["SHAP e LIME revelam os parâmetros influentes",
             "Ordenamentos iguais ao analítico (GP: diferença < 0,005 década); "
             "LIME: −0,99 década por década", "Atendido"],
            ["Expectativa: FNO com melhor compromisso entre acurácia e tempo",
             "Não confirmada: GP dominou a fronteira de Pareto (0,21% em 2,6 ms)",
             "Refutado (discutido)"],
            ["Expectativa: PINN generaliza via regularização física",
             "Segundo melhor agregado (1,69%); resíduo de 4,7 × 10^-3^",
             "Atendido"],
            ["Fluxo reprodutível (HDF5, Zarr, MLflow, DVC, Dagster, "
             "MinIO)",
             "DVC íntegro e em sincronia com o MinIO; 161 execuções no "
             "MLflow; ativos no Dagster", "Atendido"],
        ],
        [5.4, 7.2, 3.4],
        [LEFT, JUST, CENTER],
        FONTE_RES,
        keep_together=False)

    doc.save(str(work))
    print(f"OK: {work}")
    print(f"Resumo: {n_words} palavras")


if __name__ == "__main__":
    main()
