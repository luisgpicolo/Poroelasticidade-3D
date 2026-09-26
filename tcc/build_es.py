# -*- coding: utf-8 -*-
"""Monta o TCC de Engenharia de Software do projeto Poro3D (USP/Esalq).

Idempotente: SEMPRE parte de uma copia fresca do template oficial
('tcc/templates/Template_TCC_PT.docx', identico ao 'Template TCC_PT
(251, 252).docx' distribuido pelo MBA) e produz
'tcc/TCC_Engenharia_de_Software.docx'.

Figuras: tcc-assets/renders/*.png (diagramas de arquitetura) e
tcc-assets/renders/es/*.png (graficos em Arial, render_es_graficos_arial.py),
mais capturas de interface em tcc-assets/*.png.

Convencoes de redacao aplicadas no texto (revisao de conformidade, set. 2026):
- sem travessao, meia-risca de pausa ou hifen duplo (ha um assert no fim);
- estrangeirismos pouco comuns entre aspas curvas; termos correntes da area
  (software, solver, backend, frontend, pipeline, benchmark, token) sem aspas;
- '^{...}' no texto vira sobrescrito no pos-processamento (10^{-8}, s^{-1}).

Uso:
    python tcc/build_es.py
"""
import copy
import datetime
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
OUT = os.path.join(REPO, "tcc", "TCC_Engenharia_de_Software.docx")
ASSETS = os.path.join(REPO, "tcc-assets")
RENDERS = os.path.join(ASSETS, "renders")
RENDERS_ES = os.path.join(RENDERS, "es")
RES = os.path.join(REPO, "resultados")

JUST = WD_ALIGN_PARAGRAPH.JUSTIFY
LEFT = WD_ALIGN_PARAGRAPH.LEFT
CENTER = WD_ALIGN_PARAGRAPH.CENTER
RIGHT = WD_ALIGN_PARAGRAPH.RIGHT

# Dados do orientador exigidos pelo Manual (p. 40-41): "Titulação. Instituição
# (opcional). E-mail: ...". Preencher antes da entrega; enquanto vazios, a
# linha sai sem titulacao e sem e-mail e o build emite AVISO.
ORIENTADOR_NOME = "Eduardo Mendes"
ORIENTADOR_TITULACAO = ""   # ex.: "Doutor em Ciência da Computação"
ORIENTADOR_INSTITUICAO = "Professor orientador do MBA em Engenharia de Software USP/Esalq"
ORIENTADOR_EMAIL = ""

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
r = ps[3].add_run("1*")
r.font.superscript = True
ps[3].add_run("; " + ORIENTADOR_NOME)
r = ps[3].add_run("2")
r.font.superscript = True

assert ps[5].text.startswith("1*"), ps[5].text[:40]
clear_runs(ps[5])
r = ps[5].add_run("1*")
r.font.size = Pt(9)
r.font.superscript = True
r = ps[5].add_run(" Engenheiro. E-mail autor correspondente: luisgpicolo@gmail.com")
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
for p in list(doc.paragraphs[7:26]):
    assert p.text.strip() == "", p.text
    delete_paragraph(p)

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
    "A resolução numérica das equações da poroelasticidade pelo método dos "
    "elementos finitos exigiu infraestrutura computacional significativa, "
    "enquanto soluções analíticas e modelos substitutos de aprendizado de "
    "máquina responderam em tempo real. Essa coexistência impôs o desafio de "
    "suportar múltiplos backends de resolução sem acoplar o domínio à "
    "tecnologia. Este trabalho projetou, implementou e avaliou a arquitetura "
    "hexagonal da plataforma Poro3D, um simulador web de poroelasticidade "
    "tridimensional baseado em FEniCSx, por meio de um estudo de caso único "
    "aplicado. O domínio foi decomposto em quatro contextos delimitados "
    "(Simulation, Visualization, Analytics e User Management); a porta "
    "SolverPort foi definida como contrato único de resolução e implementada "
    "por dois adaptadores, o solver de elementos finitos com formulação "
    "Taylor-Hood P2-P1 e o solver analítico de Terzaghi, selecionados em "
    "tempo de execução por injeção de dependência via variável de ambiente. "
    "A validação combinou benchmarks numéricos e verificações arquiteturais "
    "automatizadas. O solver reproduziu as soluções de Terzaghi, Mandel e "
    "Cryer com erros L2 de 0,48%, 0,39% e 0,98%, abaixo do critério de 2%. "
    "A troca de backend ocorreu sem alteração do domínio ou da aplicação; "
    "313 testes executaram sem o FEniCSx instalado; os quatro contextos não "
    "apresentaram dependências cruzadas de código; as execuções registradas "
    "do pipeline de integração contínua terminaram sem falhas; o rastreamento "
    "distribuído cobriu a requisição da API ao “worker”; e o controle de "
    "acesso por papéis foi confirmado em todas as rotas avaliadas. Padrões "
    "consolidados de engenharia de software aplicaram-se com êxito à "
    "simulação científica tridimensional."
)
n_words = len(RESUMO.split())
assert n_words <= 250, f"resumo com {n_words} palavras (max 250)"
print(f"resumo: {n_words} palavras")

assert ps[12].text.startswith("O resumo é"), ps[12].text[:30]
clear_runs(ps[12])
fmt(ps[12], align=JUST, fi=None, ls=1.0)
ps[12].add_run(RESUMO)

PALAVRAS_CHAVE = ("portas e adaptadores; contextos delimitados; solvers "
                  "intercambiáveis; método dos elementos finitos; "
                  "observabilidade.")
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
intro_idx = next(i for i, p in enumerate(ps) if p.text.strip() == "Introdução")
for p in list(ps[14:intro_idx - 1]):
    delete_paragraph(p)
ps = doc.paragraphs
intro_idx = next(i for i, p in enumerate(ps) if p.text.strip() == "Introdução")
fmt(ps[intro_idx - 1], align=LEFT, ls=1.0)
fmt(ps[intro_idx], align=LEFT, fi=None, ls=1.5)
ps[intro_idx].paragraph_format.keep_with_next = True
for p in list(ps[intro_idx + 1:]):
    delete_paragraph(p)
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
        for row in t.rows[:-1]:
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


# ---------------------------------------------------------------------------
# 7. Introducao
# ---------------------------------------------------------------------------
blank(keep=True)   # linha em branco entre o titulo 'Introdução' e o texto
body(
    "A poroelasticidade, formalizada por Biot (1941), descreve o comportamento "
    "acoplado entre a deformação mecânica e o fluxo de fluido em meios porosos "
    "saturados e constitui a base teórica de problemas de consolidação de solos, "
    "reservatórios de petróleo e biomecânica de tecidos (Wang, 2000). A resolução "
    "numérica dessas equações pelo Método dos Elementos Finitos [MEF], por meio de "
    "bibliotecas como o FEniCSx, exige infraestrutura computacional significativa: "
    "em malhas de escala de campo, simulações tridimensionais demandam de minutos "
    "a horas por cenário (Baratta et al., 2023; Logg et al., 2012) e, mesmo nas "
    "malhas reduzidas de validação empregadas neste trabalho, dezenas de segundos "
    "por execução. Para cenários que exigem resposta imediata, soluções "
    "analíticas clássicas, como a consolidação unidimensional de Terzaghi "
    "(1943), fornecem resultados em tempo real, porém restritas a geometrias e "
    "condições de contorno simplificadas. Paralelamente, modelos substitutos "
    "baseados em aprendizado de máquina passaram a ser propostos como "
    "alternativa ao MEF, com tempos de inferência da ordem de milissegundos "
    "(Li et al., 2021)."
)
body(
    "Essa coexistência entre solver numérico de alta fidelidade, solução analítica "
    "e modelos de aprendizado de máquina impôs um desafio de engenharia de "
    "software: projetar um sistema capaz de suportar múltiplos backends "
    "computacionais sem duplicar regras de negócio nem acoplar o domínio à "
    "tecnologia de resolução. A arquitetura hexagonal, também denominada "
    "“Ports & Adapters”, foi proposta por Alistair Cockburn, sistematizada em "
    "Cockburn e Garrido de Paz (2024) e documentada por Vernon (2013). Ela "
    "endereça esse tipo de problema ao isolar o núcleo de domínio dos detalhes "
    "de infraestrutura por meio de portas (interfaces abstratas definidas pelo "
    "domínio) e de adaptadores (implementações concretas substituíveis sem "
    "alteração das regras centrais). Combinada ao Domain-Driven Design [DDD], "
    "essa abordagem permite decompor sistemas complexos em contextos "
    "delimitados com responsabilidades bem definidas, favorecendo a "
    "testabilidade, a manutenibilidade e a evolução independente de cada módulo "
    "(Evans, 2003)."
)
body(
    "No domínio da simulação científica, contudo, a aplicação desses padrões "
    "ainda é pouco documentada: prevalecem arquiteturas monolíticas fortemente "
    "acopladas ao solver numérico adotado (Logg et al., 2012), e a engenharia de "
    "software de pesquisa só recentemente passou a ser tratada como disciplina "
    "própria (Cohen et al., 2021). A motivação deste trabalho residiu, portanto, "
    "na carência de referências que demonstrem a aplicação de padrões modernos "
    "de engenharia de software, como arquitetura hexagonal, “event sourcing” e "
    "segregação de responsabilidade entre comando e consulta, em plataformas de "
    "simulação numérica tridimensional. A construção de um simulador no qual o "
    "solver FEniCSx e uma solução analítica implementam a mesma interface de "
    "resolução, e no qual modelos de aprendizado de máquina operam em módulo "
    "independente de análise, constitui contribuição prática para a engenharia "
    "de software aplicada à computação científica."
)
body(
    "O objetivo deste trabalho foi projetar, implementar e avaliar a arquitetura "
    "hexagonal da plataforma Poro3D, um simulador web de poroelasticidade "
    "tridimensional baseado em FEniCSx, demonstrando que a mesma interface de "
    "domínio (SolverPort) permite alternar entre o solver de elementos finitos e "
    "um solver analítico em tempo de execução, sem modificação do núcleo do "
    "sistema, e que a arquitetura suporta módulos independentes de análise, como "
    "os modelos substitutos de aprendizado de máquina, sem acoplamento ao solver "
    "principal. Para mensurar o alcance do objetivo, estabeleceu-se que a "
    "plataforma deveria conter ao menos quatro contextos delimitados funcionais; "
    "que os adaptadores de resolução deveriam ser intercambiáveis por injeção de "
    "dependência; que o contexto de análise deveria operar de forma autônoma, com "
    "seus próprios modelos substitutos; que os testes unitários do domínio "
    "deveriam executar sem o FEniCSx instalado; e que o solver de elementos "
    "finitos deveria apresentar erro L2 inferior a 2% frente às soluções "
    "analíticas clássicas (Cryer, 1963; Mandel, 1953; Terzaghi, 1943)."
)

# ---------------------------------------------------------------------------
# 8. Metodologia
#    Os subtitulos (a partir de 'Arquitetura hexagonal...') sao os mesmos de
#    Resultados e Discussao, na mesma ordem (Manual p. 43, item 16.5).
# ---------------------------------------------------------------------------
SUBS = [
    "Arquitetura hexagonal e contextos delimitados",
    "Portas e adaptadores: solvers intercambiáveis",
    "Validação numérica e custo computacional do solver MEF",
    "Infraestrutura como código e integração contínua",
    "Observabilidade e segurança",
    "Frontend e modos de execução",
    "Análise dos resultados e ameaças à validade",
]

heading("Metodologia")
body(
    "Este trabalho consistiu em uma pesquisa aplicada quanto à natureza, "
    "quantitativa quanto à abordagem dos dados e exploratória quanto aos "
    "objetivos, delineada como estudo de caso único (Gil, 2002). O caso foi a "
    "plataforma Poro3D, um simulador web de poroelasticidade tridimensional, "
    "cujo projeto, implementação e avaliação constituíram o objeto de análise. "
    "As evidências foram coletadas do código-fonte, dos registros de execução "
    "dos testes e do pipeline, de medições de desempenho e de capturas da "
    "interface, e foram analisadas frente aos critérios mensuráveis definidos "
    "na Introdução. O trabalho enquadrou-se na linha de pesquisa de Back-end do "
    "curso, no tema de padrões de projeto (DDD, arquitetura limpa e injeção de "
    "dependência), e secundariamente nas linhas de Infraestrutura (contêineres) "
    "e de DevOps. Os dados numéricos foram gerados por simulações executadas "
    "pelo próprio sistema, a partir de procedimentos físicos e numéricos "
    "definidos e reproduzíveis, e as geometrias de reservatório foram "
    "reconstruídas de conjuntos de dados de acesso público, com licença e "
    "atribuição declaradas (Avansi e Schiozer, 2015; Eigestad et al., 2009; "
    "Equinor, 2018; Halland et al., 2011; Osinga e Leeuwenburgh, 2025; "
    "Rwechungura et al., 2010). Não houve participantes humanos, experimentação "
    "com animais nem risco ambiental, o que dispensou a submissão ao Comitê de "
    "Ética em Pesquisa, nos termos do art. 1º, parágrafo único, incisos II e "
    "III, da Resolução nº 510 (Conselho Nacional de Saúde [CNS], 2016)."
)

subheading(SUBS[0])
body(
    "A arquitetura do sistema foi organizada segundo o padrão de portas e "
    "adaptadores (Cockburn e Garrido de Paz, 2024; Vernon, 2013), combinado ao "
    "DDD estratégico (Evans, 2003). O domínio foi decomposto em quatro "
    "contextos delimitados (Simulation, Visualization, Analytics e User "
    "Management), implementados como pacotes Python independentes, cada um com "
    "três camadas: domain (entidades, objetos de valor, eventos e portas), "
    "application (casos de uso, comandos, consultas e manipuladores de eventos) "
    "e adapters (implementações de infraestrutura). A regra de dependência da "
    "arquitetura hexagonal, segundo a qual as dependências apontam apenas para "
    "dentro, foi adotada como invariante de projeto: nenhum módulo de domínio "
    "deveria importar adaptadores e nenhum contexto deveria importar código de "
    "outro contexto. O contexto Simulation constituiu o núcleo do domínio; "
    "Visualization e Analytics constituíram domínios de apoio; e User "
    "Management, subdomínio genérico, recebeu arquitetura deliberadamente "
    "simplificada. A integração entre contextos seguiu os padrões estratégicos "
    "do DDD: linguagem publicada entre Simulation e Visualization (formatos "
    "eXtensible Data Model and Format [XDMF] e Hierarchical Data Format 5 "
    "[HDF5] e esquemas de interface de programação de aplicações [API] do tipo "
    "Representational State Transfer [REST] sobre Hypertext Transfer Protocol "
    "[HTTP] e WebSocket), relação conformista entre Simulation e Analytics, "
    "camada anticorrupção de Analytics para User Management e serviço de host "
    "aberto de User Management para os demais contextos, por meio de tokens em "
    "JavaScript Object Notation [JSON] no padrão JSON Web Token [JWT] e do "
    "protocolo OpenID Connect [OIDC]. A Figura 1 apresenta a visão de portas e "
    "adaptadores da plataforma, com os quatro contextos delimitados e o núcleo "
    "compartilhado."
)
figure(os.path.join(RENDERS, "arquitetura_hexagonal_ports_adapters.png"), 13.5,
       "Arquitetura hexagonal da plataforma Poro3D: os quatro contextos "
       "delimitados, o núcleo compartilhado e os adaptadores de entrada e de "
       "saída", fonte=FONTE_MET)
body(
    "As decisões estruturais foram documentadas em doze registros de decisão "
    "arquitetural [ADR] e em diagramas C4 mantidos no repositório, junto ao mapa "
    "de contextos. A Figura 2 apresenta o diagrama C4 de nível contêiner da "
    "plataforma, no qual se distinguem a camada de apresentação, os serviços de "
    "aplicação, os armazenamentos, a identidade, a pilha de observabilidade e o "
    "pipeline de aprendizado de máquina; o diagrama registra os contêineres "
    "efetivamente declarados no Docker Compose, e não os elementos apenas "
    "planejados no documento de arquitetura."
)
figure(os.path.join(RENDERS, "arquitetura_c4_conteineres.png"), 15.9,
       "Diagrama C4 de nível contêiner da plataforma Poro3D, limitado aos "
       "contêineres implementados: apresentação, serviços de aplicação, dados, "
       "identidade, observabilidade e pipeline de aprendizado de máquina",
       fonte=FONTE_MET)
body(
    "O contexto Simulation foi modelado em torno do agregado Simulation, raiz "
    "de consistência do domínio. A entidade validou invariantes (nome não vazio "
    "e transições de estado permitidas entre os status do ciclo de vida) e "
    "produziu, a cada transição, um evento de domínio imutável, acumulado no "
    "agregado e responsável por incrementar sua versão. A criação seguiu o "
    "padrão Factory: o método de classe Simulation.create construiu o agregado "
    "e registrou o evento SimulationCreated, de modo que nenhuma instância "
    "existisse sem o evento correspondente. Ao todo, nove eventos de domínio "
    "cobriram o ciclo de vida (criação, início, progresso, conclusão, falha e "
    "cancelamento) e os detalhes de execução (malha gerada, condições de "
    "contorno aplicadas e passo do solver concluído)."
)
body(
    "Os eventos foram persistidos por um Event Store em tabela somente de "
    "inserção, com controle de concorrência otimista materializado por "
    "restrição de unicidade sobre o par (aggregate_id, version): a tentativa de "
    "anexar dois eventos à mesma versão do agregado violou a restrição e foi "
    "traduzida para a exceção ConcurrencyError, o que impediu a sobrescrita "
    "silenciosa de estado. O estado do agregado tornou-se reconstruível pela "
    "reaplicação ordenada do seu fluxo de eventos (“event sourcing”). No "
    "caminho de leitura, a projeção SimulationReadModel consumiu os mesmos "
    "eventos para manter a tabela de consulta das simulações: a segregação de "
    "responsabilidade entre comando e consulta (Command Query Responsibility "
    "Segregation [CQRS]) separou o modelo de escrita, que validou invariantes e "
    "emitiu eventos, do modelo de leitura, otimizado para listagens e consultas "
    "de status. Complementarmente, empregou-se o padrão Repository para a "
    "abstração de persistência (PostgreSQL 16 para metadados e MinIO para "
    "malhas e resultados) e o padrão Decorator nas preocupações transversais: "
    "as fábricas de dependências require_role e require_any_role decoraram as "
    "rotas com autorização por papéis, e o decorador trace_span envolveu "
    "operações do solver em “spans” de telemetria."
)
body(
    "A comunicação entre contextos foi implementada com eventos de domínio "
    "segundo o padrão Observer: o EventBus permitiu a inscrição de manipuladores "
    "assíncronos por tipo de evento, com implementação em processo para o "
    "caminho síncrono e publicação via Redis para consumidores externos. Os "
    "contratos publicados, estruturas imutáveis definidas em módulo "
    "compartilhado, constituíram a linguagem publicada entre os contextos, e o "
    "módulo de inicialização atuou como raiz de composição, único ponto "
    "autorizado a importar todos os contextos para registrar os manipuladores "
    "entre contextos. A Tabela 1 relaciona, por contexto, os eventos de domínio "
    "e os contratos publicados."
)
table(
    "Eventos de domínio e contratos publicados por contexto delimitado",
    ["Contexto", "Eventos de domínio", "Contratos publicados"],
    [
        ["Simulation",
         "SimulationCreated, SimulationStarted, SimulationProgressUpdated, "
         "SimulationCompleted, SimulationFailed, SimulationCancelled, "
         "MeshGenerated, BoundaryConditionsApplied, SolverStepCompleted",
         "SimulationCompletedContract; SimulationFailedContract"],
        ["Analytics",
         "SurrogateTrainingStarted, SurrogateTrainingCompleted, "
         "SurrogateTrainingFailed, SensitivityAnalysisCompleted, "
         "OptimizationCompleted, PredictionMade",
         "SurrogateModelTrainedContract; AnalyticsResultContract; "
         "AnalyticsOptimizationCompletedContract"],
        ["Visualization",
         "VisualizationRequested, VisualizationGenerated, VisualizationFailed, "
         "StreamingDataPrepared",
         "VisualizationReadyContract"],
        ["User Management",
         "UserRegistered, UserRoleAssigned, UserDeactivated",
         "UserNotificationContract (consumido)"],
    ],
    widths_cm=[3.0, 6.9, 6.1],
    aligns=["l", "l", "l"],
    fonte=FONTE_MET,
    nota=("Nota: UserNotificationContract é produzido por manipulador do núcleo "
          "compartilhado a partir de SimulationFailed e consumido pelo contexto "
          "User Management"),
)
body(
    "Um manipulador entre contextos conectou Simulation a Analytics (módulo "
    "shared/event_handlers.py): ao receber SimulationCompleted, o manipulador "
    "construído na raiz de composição traduziu o evento para o contrato "
    "SimulationCompletedContract, com o identificador da simulação, o tempo "
    "decorrido e o resumo do resultado, e acionou o serviço de coleta de "
    "candidatos de treinamento do Analytics, sem importar código interno do "
    "contexto de origem. A Figura 3 ilustra esse fluxo de ponta a ponta, com a "
    "persistência do candidato por meio da porta TrainingCandidatePort."
)
figure(os.path.join(RENDERS, "arquitetura_fluxo_eventos_simulation_completed.png"),
       13.5,
       "Fluxo de eventos entre contextos: SimulationCompleted publicado no "
       "EventBus, traduzido para o contrato publicado e persistido como "
       "candidato de treinamento no contexto Analytics", fonte=FONTE_MET)
body(
    "No contexto Analytics, sete portas especificaram as capacidades analíticas "
    "sem qualquer referência ao solver principal: TrainingCandidatePort "
    "(persistência de candidatos de treinamento), MLModelPort (ciclo de vida "
    "dos modelos substitutos, com treinamento, inferência e persistência), "
    "TrainingDataPort (acesso aos dados de treinamento), "
    "SensitivityAnalysisPort (análise de sensibilidade), ExplainabilityPort "
    "(explicabilidade), UncertaintyPort (quantificação de incerteza) e "
    "ModelRegistryPort (registro de modelos). O adaptador "
    "SklearnSurrogateAdapter implementou a MLModelPort com três famílias de "
    "regressores do scikit-learn (processo gaussiano, perceptron multicamadas e "
    "floresta aleatória) e serializou os artefatos treinados (estimadores, "
    "escalonadores e metadados) com joblib; os treinamentos foram rastreados no "
    "MLflow. A orquestração do pipeline de aprendizado de máquina foi "
    "implementada como código no Dagster, com oito ativos em quatro grupos "
    "(dados de treinamento, modelos substitutos, validação e análise), cinco "
    "“jobs”, duas agendas e dois sensores. A alimentação do Analytics ocorreu "
    "exclusivamente por eventos de domínio, sem importação de código do "
    "contexto Simulation."
)
body(
    "O contexto Visualization definiu as portas VTKExportPort (exportação no "
    "formato Visualization Toolkit [VTK]) e SnapshotStoragePort (armazenamento "
    "de instantâneos), com quatro eventos de domínio que cobriram a preparação "
    "dos campos para transmissão contínua ao cliente tridimensional. O "
    "contexto User Management definiu as portas AuthPort e UserRepositoryPort "
    "e três eventos de domínio; quatro adaptadores implementaram a "
    "autenticação e a persistência: integração com o Keycloak, validação local "
    "de JWT, chaves de interface programática e repositório de usuários em "
    "PostgreSQL. No adaptador Keycloak adotou-se o provisionamento sob demanda: "
    "na primeira requisição autenticada de um usuário do domínio de "
    "autenticação (“realm”), a conta local foi criada a partir dos atributos "
    "(“claims”) do token e o evento UserRegistered foi emitido. Esse mecanismo "
    "materializou o serviço de host aberto do contexto, consumido pelos demais "
    "por meio de JWT e OIDC."
)
body(
    "A independência dos contextos foi verificada, sobre o estado do "
    "repositório em 9 jul. 2026, por varredura de importações cruzadas entre "
    "os quatro contextos e de importações de adaptadores pelas camadas de "
    "domínio, e pela execução da suíte completa de testes em contêiner "
    "python:3.12-slim sem FEniCSx, PostgreSQL, Redis ou MinIO, com medição de "
    "cobertura por módulo."
)

subheading(SUBS[1])
body(
    "A porta central do contexto Simulation, denominada SolverPort, foi definida "
    "como classe base abstrata em Python (módulo abc, arquivo "
    "simulation/domain/ports.py) com dois métodos abstratos. O método solve "
    "recebeu a configuração completa da simulação (geometria, material, "
    "condições de contorno e parâmetros temporais) e produziu, de forma "
    "assíncrona, um objeto de valor TimeStep a cada passo de tempo convergido, "
    "o que permitiu o acompanhamento de progresso; o método validate_mesh "
    "verificou a viabilidade da malha, por geração a seco, antes da execução. "
    "As assinaturas usaram apenas objetos de valor do próprio domínio "
    "(SimulationConfig e TimeStep), e a porta não referenciou nenhuma "
    "biblioteca de infraestrutura."
)
body(
    "Dois adaptadores implementaram essa porta. O FEniCSxSolverAdapter "
    "encapsulou o solver de elementos finitos construído sobre o DOLFINx 0.9.0 "
    "(Baratta et al., 2023), com formulação mista de Taylor-Hood (elementos P2 "
    "para o deslocamento e P1 para a pressão), acoplamento monolítico do "
    "sistema de Biot e integração temporal por Euler implícito. O "
    "AnalyticalSolverAdapter implementou a solução em série de Terzaghi (1943) "
    "para a consolidação unidimensional, executável sem qualquer dependência do "
    "FEniCSx e com resposta em tempo real. A seleção do adaptador ocorreu em "
    "tempo de execução por injeção de dependência: a fábrica SolverFactory "
    "(arquivo simulation/adapters/solver_factory.py), que combina os padrões "
    "Factory e Strategy, resolveu o backend a partir de um argumento explícito "
    "ou, na falta dele, da variável de ambiente APP_SOLVER_BACKEND, com os "
    "valores fenicsx, analytical e auto; valores desconhecidos levantaram "
    "ValueError."
)
body(
    "No valor auto, a fábrica resolveu para o backend de elementos finitos e, "
    "quando a pilha FEniCSx não estava instalada, interrompeu a criação com "
    "RuntimeError, em vez de devolver o adaptador analítico. Antes dessa "
    "mudança, a degradação silenciosa fazia um resultado analítico ocupar o lugar de um resultado de "
    "elementos finitos sem que quem o pediu soubesse; com a mudança, o "
    "adaptador analítico permaneceu intercambiável sob a mesma porta, porém só "
    "por seleção declarada. O domínio e a camada de aplicação ficaram "
    "agnósticos ao backend: a escolha passou a ser questão de configuração, e a "
    "indisponibilidade do backend escolhido, um erro explícito. A "
    "intercambiabilidade foi verificada por teste automatizado dedicado à "
    "seleção exclusivamente pela variável APP_SOLVER_BACKEND."
)

subheading(SUBS[2])
body(
    "O solver de elementos finitos foi confrontado com as três soluções "
    "analíticas clássicas da poroelasticidade: a consolidação unidimensional de "
    "Terzaghi (1943), o problema bidimensional de Mandel (1953) e a esfera "
    "drenada de Cryer (1963). Utilizaram-se as propriedades do arenito de Berea "
    "e estudos de convergência de malha, com critério de aceitação de erro L2 "
    "relativo inferior a 2% na malha mais fina de cada caso, e registraram-se "
    "os graus de liberdade e o tempo de parede de cada execução. Nos casos "
    "acoplados de Mandel e Cryer, confirmou-se ainda a captura do efeito "
    "Mandel-Cryer, isto é, a elevação não monotônica da pressão de poro acima "
    "do valor inicial (Cryer, 1963)."
)

subheading(SUBS[3])
body(
    "O ambiente de execução foi conteinerizado com Docker Compose, que "
    "orquestrou 21 serviços de aplicação, dados, identidade, operações de "
    "aprendizado de máquina [MLOps], observabilidade e publicação, agrupados na "
    "Tabela 2. Para produção, foram escritos manifestos Kubernetes, um pacote "
    "Helm (“chart”) parametrizado, com políticas de rede, sondas de saúde e "
    "escalonamento automático, e módulos Terraform para provisionamento de "
    "nuvem."
)
table(
    "Serviços do ambiente Docker Compose, por grupo funcional",
    ["Grupo", "Serviços", "Função"],
    [
        ["Aplicação (4)", "backend, worker, frontend, streamlit",
         "API FastAPI, “worker” Celery com FEniCSx, interface Next.js e painel "
         "auxiliar"],
        ["Dados (5)", "postgres, redis, minio, keycloak-db, dagster-postgres",
         "Metadados, fila e cache, objetos (malhas e resultados) e bancos "
         "dedicados"],
        ["Identidade (1)", "keycloak", "OAuth2/OIDC e papéis"],
        ["MLOps (3)", "mlflow, dagster-webserver, dagster-daemon",
         "Rastreamento de experimentos e orquestração do pipeline"],
        ["Observabilidade (7)",
         "grafana, prometheus, loki, tempo, otel-collector, node-exporter, "
         "cadvisor",
         "Métricas, logs, rastros, coleta de telemetria e painéis"],
        ["Publicação (1)", "ngrok", "Túnel HTTP do modo túnel"],
    ],
    widths_cm=[3.6, 6.0, 6.4],
    aligns=["l", "l", "j"],
    fonte=FONTE_MET,
)
body(
    "O pipeline de integração e entrega contínuas [CI/CD] no GitHub Actions "
    "compreendeu dez verificações independentes, relacionadas na Tabela 3, que "
    "cobriram qualidade de código, testes, segurança, conformidade de licenças "
    "e correção física do solver."
)
table(
    "Verificações do pipeline de integração contínua no GitHub Actions",
    ["Verificação", "Ferramentas", "Escopo"],
    [
        ["Backend Lint", "Ruff e mypy", "Estilo e tipagem estática do backend"],
        ["Backend Test", "pytest e coverage.py",
         "Testes em matriz de Python 3.11 e 3.12, com cobertura"],
        ["Coverage PR Comment", "coverage",
         "Publicação do relatório de cobertura na revisão"],
        ["Frontend Lint", "ESLint e tsc",
         "Estilo e tipagem estática do frontend"],
        ["Frontend Test", "Vitest", "Testes do frontend com cobertura"],
        ["Trivy Container Scan", "Trivy",
         "Vulnerabilidades da imagem de contêiner"],
        ["Snyk Dependency Scan", "Snyk",
         "Vulnerabilidades de dependências Python e Node"],
        ["CodeQL Analysis", "CodeQL",
         "Análise estática de segurança do código"],
        ["License Compliance", "pip-licenses e license-checker",
         "Conformidade de licenças das dependências"],
        ["Scientific Verification", "DOLFINx v0.9.0 em contêiner",
         "Correção física do solver: convergência, resíduo e sinal dos campos"],
    ],
    widths_cm=[4.6, 4.4, 7.0],
    aligns=["l", "l", "j"],
    fonte=FONTE_MET,
)
body(
    "A infraestrutura declarativa foi validada estaticamente, sem ambiente "
    "Kubernetes em execução, com helm lint e renderização integral do pacote "
    "Helm, kubeconform para os manifestos e terraform validate para os módulos "
    "de nuvem; o pipeline foi avaliado pelos registros das suas execuções."
)

subheading(SUBS[4])
body(
    "A observabilidade seguiu a pilha da Grafana: métricas no Prometheus, logs "
    "estruturados no Loki e rastros distribuídos (“traces”) no Tempo, "
    "alimentados por instrumentação OpenTelemetry na API e no “worker” e "
    "agregados por um coletor central, com painéis unificados no Grafana. A "
    "propagação do contexto de rastreamento da API ao “worker” foi implementada "
    "com o CeleryInstrumentor aplicado nos dois lados da fila de mensagens "
    "(“broker”): no processo da API, o instrumentador envolveu o despacho de "
    "tarefas e injetou o cabeçalho traceparent na mensagem; no “worker”, "
    "extraiu o cabeçalho e abriu o “span” da tarefa como filho do “span” "
    "produtor. Quando o pacote de instrumentação não estava presente, caso da "
    "imagem da API, um gancho leve registrado no sinal before_task_publish "
    "injetou o mesmo cabeçalho (módulo shared/telemetry.py)."
)
body(
    "A autenticação e a autorização foram delegadas ao Keycloak (OAuth2/OIDC), "
    "com controle de acesso baseado em papéis [RBAC] em três níveis: Admin, "
    "Engineer e Viewer. A autorização foi verificada por uma matriz de rotas "
    "executada com tokens reais emitidos pelo Keycloak para os três papéis, e o "
    "rastreamento, por consulta à API do Grafana Tempo após uma requisição "
    "autenticada de simulação."
)

subheading(SUBS[5])
body(
    "O frontend foi desenvolvido em Next.js 15 com React 19 e TypeScript, com "
    "renderização tridimensional em Three.js para os campos de pressão, "
    "deslocamento e tensão de von Mises. A interface foi organizada em 14 "
    "rotas, relacionadas na Tabela 4 com o propósito e a origem dos dados de "
    "cada uma."
)
table(
    "Rotas do frontend, propósito e origem dos dados",
    ["Rota", "Propósito", "Origem dos dados"],
    [
        ["/", "Abertura: campo de reservatório real em WebGL, apresentação do "
         "projeto e visita guiada", "Malha do campo servida com a aplicação"],
        ["/info", "Dossiê técnico: capítulos, explorador dos caminhos de "
         "cálculo e referências", "Conteúdo versionado com a aplicação"],
        ["/dashboard", "Visão geral: totais, simulações recentes e status",
         "GET /simulations e /health"],
        ["/simulations", "Listagem e status das simulações",
         "API mesclada ao armazenamento local"],
        ["/simulations/new", "Criação de simulação (redireciona ao solver)",
         "Não se aplica"],
        ["/simulations/{id}",
         "Bancada de pós-processamento: visualizador 3D, sondas e linha do tempo",
         "Malha local ou GET .../{id}/mesh"],
        ["/solver", "Configuração e execução MEF com progresso em tempo real",
         "POST /solver/run e WebSocket"],
        ["/surrogate", "Métricas e predição interativa dos substitutos",
         "GET /surrogate e /surrogate/predict"],
        ["/analytics", "Catálogo dos substitutos e sensibilidade do conjunto "
         "de treinamento", "GET /surrogate-models"],
        ["/sensitivity", "Índices de Sobol de primeira ordem e totais e "
         "gráficos tornado", "GET /sensitivity"],
        ["/optimization", "Frente de Pareto e convergência da otimização",
         "GET /optimization"],
        ["/timeseries", "Séries temporais de sondas, ajustes e previsão",
         "GET /timeseries/{id}"],
        ["/experiments", "Índice de experimentos rastreados (MLflow)",
         "API do MLflow via backend"],
        ["/settings", "Endereços da API e do WebSocket e padrões da interface",
         "Estado local do navegador"],
    ],
    widths_cm=[3.3, 7.1, 5.6],
    aligns=["l", "j", "l"],
    fonte=FONTE_MET,
    nota="Nota: caminhos de dados abreviados, sem o prefixo comum /api/v1",
)
body(
    "Toda a visualização consumiu um único contrato de dados, o MeshPayload "
    "(módulo lib/mesh-store.ts), com as coordenadas dos vértices, a "
    "conectividade das células, as arestas opcionais, os instantes físicos de "
    "cada passo e os campos indexados por passo e por vértice, além de campos "
    "opcionais de tipo de elemento e de quadros analíticos. Com isso, o "
    "visualizador tridimensional independeu do backend que produziu o "
    "resultado."
)
body(
    "Três modos de execução foram implementados e declarados pelo usuário na "
    "barra de status. O modo local consumiu a API em http://localhost:8000, com "
    "o “worker” FEniCSx em Docker e tempo-limite de dois segundos na "
    "verificação de saúde; o modo túnel consumiu o endereço público do ngrok "
    "definido em variável de ambiente, com três segundos; e, no modo nuvem, as "
    "rotas de API do próprio Next.js responderam e o solver analítico de "
    "Terzaghi, reimplementado em TypeScript, foi avaliado no servidor de "
    "aplicação, em manipulador de rota Node.js da mesma origem, cabendo ao "
    "navegador apenas pedir o cálculo e desenhar os campos devolvidos. A "
    "seleção na inicialização foi deliberadamente assimétrica: o cliente partiu "
    "do modo nuvem e só sondou um serviço externo quando o usuário já o havia "
    "escolhido, porque uma instalação pública não deve, em silêncio, preferir o "
    "localhost de quem a acessa. Quando a sondagem do modo escolhido falhou, a "
    "aplicação recuou para o modo nuvem, mas publicou a recusa com o motivo e "
    "não sobrescreveu a preferência salva; a troca foi, assim, anunciada, e não "
    "tácita."
)
body(
    "O visualizador tridimensional foi construído sobre o React Three Fiber, "
    "com mapa de cores científico Turbo, planos de corte por eixo, modo "
    "raio-X, controle orbital de câmera, linha do tempo com navegação por passo "
    "e gráficos por sonda. O progresso das simulações foi transmitido em tempo "
    "real por WebSocket e por sondagem da rota de status. A Figura 4 apresenta "
    "o diagrama de sequência da execução de uma simulação, do envio pelo "
    "frontend ao retorno do progresso pelo WebSocket."
)
figure(os.path.join(RENDERS, "arquitetura_sequencia_simulacao.png"), 11.0,
       "Diagrama de sequência da execução de uma simulação: frontend, API, fila "
       "Redis, “worker” FEniCSx e retorno do progresso por WebSocket",
       fonte=FONTE_MET)

subheading(SUBS[6])
body(
    "Os resultados foram interpretados à luz da literatura de arquitetura de "
    "software (Evans, 2003; Vernon, 2013) e da prática da computação científica "
    "(Logg et al., 2012), e as ameaças à validade foram registradas quanto à "
    "generalização do caso único, às condições de medição e à procedência dos "
    "artefatos numéricos."
)

# ---------------------------------------------------------------------------
# 9. Resultados e Discussao (mesmos subtitulos da Metodologia, mesma ordem)
# ---------------------------------------------------------------------------
heading("Resultados e Discussão")

subheading(SUBS[0])
body(
    "A varredura de fronteiras confirmou a regra de dependência da arquitetura: "
    "nenhuma importação cruzada foi encontrada entre os pacotes dos quatro "
    "contextos (zero ocorrências nas doze direções verificadas, registradas em "
    "resultados/arquitetura/evidencia-fronteiras.txt) e nenhuma camada de "
    "domínio importou adaptadores. Na medição de 9 jul. 2026, a suíte completa "
    "executou em contêiner python:3.12-slim, sem FEniCSx e sem serviços "
    "externos: 313 testes aprovados, 59 ignorados automaticamente por "
    "marcadores de dependência (fenicsx, containers, hypothesis, integration e "
    "e2e), seis falhas esperadas e duas aprovações inesperadas, em 68,4 "
    "segundos, sem nenhuma falha real "
    "(resultados/arquitetura/cobertura-testes.txt). A seleção por marcadores "
    "foi igualmente verificada por coleta a seco: dos 378 testes coletados, 349 "
    "permaneceram com a exclusão do marcador fenicsx e 299 com a exclusão de "
    "todos os marcadores de dependência externa. Os dois desfechos que excedem "
    "a coleta correspondem aos dois módulos de testes de propriedade ignorados "
    "integralmente na importação, contados na execução, mas sem itens "
    "enumerados a seco."
)
body(
    "A cobertura global de 29,6% concentrou-se, por construção, no núcleo do "
    "sistema: os módulos de contratos publicados, de CQRS, de eventos e de "
    "portas do domínio alcançaram 100% de cobertura, o agregado Simulation "
    "94,7%, a fábrica de solvers 95,8% e o Event Store 85,6%, enquanto os "
    "adaptadores que exigem serviços externos (tarefas Celery, MinIO, WebSocket "
    "e telemetria) permaneceram em 0% nesse ambiente, cobertos apenas pelos "
    "testes de integração. A Tabela 5 detalha a cobertura dos módulos-núcleo "
    "dessa execução."
)
table(
    "Cobertura de testes dos módulos-núcleo na execução em contêiner "
    "python:3.12-slim, sem FEniCSx e sem infraestrutura externa",
    ["Módulo", "Papel arquitetural", "Cobertura (%)"],
    [
        ["shared/contracts.py", "Linguagem publicada entre contextos", "100,0"],
        ["shared/cqrs.py", "Modelo de leitura CQRS", "100,0"],
        ["simulation/domain/events.py", "Eventos de domínio", "100,0"],
        ["simulation/domain/ports.py", "Portas hexagonais", "100,0"],
        ["simulation/adapters/solver_factory.py", "Factory e Strategy do solver",
         "95,8"],
        ["simulation/domain/entities.py", "Agregado Simulation", "94,7"],
        ["simulation/adapters/analytical_solver.py", "Solver analítico de "
         "Terzaghi", "88,3"],
        ["shared/event_store.py", "Event Store (concorrência otimista)",
         "85,6"],
        ["shared/events.py", "Base DomainEvent compartilhada", "84,2"],
        ["shared/bootstrap.py", "Raiz de composição entre contextos",
         "82,1"],
        ["shared/event_bus.py", "EventBus em processo e caminho Redis",
         "70,1"],
        ["shared/event_handlers.py", "Manipuladores entre contextos", "68,6"],
        ["Total (8.133 comandos)", "Todos os módulos de backend/src", "29,6"],
    ],
    widths_cm=[7.4, 5.9, 2.7],
    aligns=["l", "j", "r"],
    nota=("Nota: valores de resultados/arquitetura/cobertura-testes.txt "
          "(coverage.py, source=src); módulos sob backend/src"),
)

subheading(SUBS[1])
body(
    "A troca de backend sem modificação de código foi demonstrada pelo teste "
    "automatizado de seleção por ambiente. Com APP_SOLVER_BACKEND igual a "
    "analytical, a SolverFactory devolveu um AnalyticalSolverAdapter; com o "
    "valor auto, devolveu o adaptador MEF quando a pilha FEniCSx estava "
    "instalada e levantou RuntimeError quando não estava, sem substituí-lo pelo "
    "analítico; valores desconhecidos produziram erro explícito; um argumento "
    "explícito prevaleceu sobre o ambiente; e duas chamadas consecutivas com "
    "valores distintos da variável devolveram adaptadores distintos, o que "
    "corresponde exatamente à troca em tempo de execução exigida pelo critério "
    "do projeto. Em todas as variações, o objeto devolvido satisfez o contrato "
    "SolverPort e nenhuma linha do domínio ou da camada de aplicação foi "
    "alterada, evidência de que a decisão de backend é uma preocupação "
    "exclusivamente de configuração."
)

subheading(SUBS[2])
body(
    "O critério de erro L2 relativo inferior a 2% foi atendido nos três "
    "benchmarks, como resume a Tabela 6, que relaciona também os graus de "
    "liberdade [GDL] e o tempo de parede de cada execução. No caso de Terzaghi, "
    "o erro agregado em quatro tempos adimensionais variou de 0,67% na malha "
    "mais grossa a 0,48% na malha [1,1,32], com as curvas do solver sobrepostas "
    "à solução analítica em toda a coluna; no caso de Mandel, o erro agregado "
    "em cinco tempos atingiu 0,39% na malha [48,1,8], com 15.723 GDL; e no caso "
    "de Cryer, resolvido em oitante de esfera com malha tetraédrica não "
    "estruturada, o erro da curva de pressão central caiu de 3,44% para 0,98% "
    "com o refinamento de h=R/4 para h=R/8 (8.463 GDL), e o erro agregado dos "
    "perfis radiais, de 4,44% para 1,13%."
)
table(
    "Erro L2 relativo e custo do solver MEF frente às soluções analíticas, "
    "por benchmark e malha",
    ["Benchmark e métrica", "Malha", "GDL", "Tempo (s)", "Erro L2 (%)"],
    [
        ["Terzaghi (1D): perfis de pressão", "[1,1,4]", "n.d.", "9,67", "0,67"],
        ["", "[1,1,8]", "n.d.", "2,94", "0,40"],
        ["", "[1,1,16]", "n.d.", "4,25", "0,43"],
        ["", "[1,1,32]", "n.d.", "6,27", "0,48"],
        ["Mandel (2D): perfis de pressão", "[16,1,4]", "2.843", "12,74",
         "0,43"],
        ["", "[32,1,6]", "8.067", "38,58", "0,39"],
        ["", "[48,1,8]", "15.723", "45,69", "0,39"],
        ["Cryer (3D): curva de pressão central", "h=R/4", "1.829", "17,19",
         "3,44"],
        ["", "h=R/6", "4.116", "27,06", "2,08"],
        ["", "h=R/8", "8.463", "54,32", "0,98"],
        ["Cryer (3D): perfis radiais", "h=R/4", "1.829", "17,19", "4,44"],
        ["", "h=R/6", "4.116", "27,06", "1,97"],
        ["", "h=R/8", "8.463", "54,32", "1,13"],
    ],
    widths_cm=[6.4, 2.6, 2.2, 2.4, 2.4],
    aligns=["l", "c", "r", "r", "r"],
    nota=("Nota: erros agregados como média sobre os tempos-alvo de cada caso; "
          "critério de aceitação avaliado na malha mais fina (arenito de "
          "Berea); tempos de parede em máquina única, com todos os passos de "
          "tempo; n.d.: GDL não registrado no artefato de Terzaghi; o tempo da "
          "primeira malha de Terzaghi provavelmente inclui a compilação "
          "inicial das formas variacionais; artefatos de 9 jul. 2026, com "
          "procedência discutida nas ameaças à validade"),
)
body(
    "Nos casos acoplados, o solver capturou o efeito Mandel-Cryer. No problema "
    "de Mandel, o pico analítico de pressão central normalizada para o arenito "
    "de Berea vale 1,034 e o solver obteve 1,033 na malha mais fina, como "
    "mostra a Figura 5; no problema de Cryer, o pico analítico vale 1,122 e o "
    "solver obteve 1,134, com convergência monotônica do pico (1,178; 1,151; "
    "1,134) ao longo do refinamento. A captura desse efeito é relevante do "
    "ponto de vista arquitetural porque exige o acoplamento monolítico completo "
    "entre a mecânica e o fluxo, precisamente o cenário de alto custo "
    "computacional que justifica a coexistência de backends de resolução na "
    "plataforma."
)
figure(os.path.join(RENDERS_ES, "mandel_pico_mandel_cryer_fem_analitico.png"),
       9.0,
       "Efeito Mandel-Cryer no benchmark de Mandel: pressão central "
       "normalizada pelo solver MEF (marcadores) sobre a solução analítica "
       "(linha), malha [48,1,8]")
body(
    "Os estudos de convergência de malha confirmaram esse comportamento nos "
    "três benchmarks. Em Terzaghi (Figura 6), o erro agregado estabilizou entre "
    "0,40% e 0,48% já a partir da segunda malha, patamar em que o refinamento "
    "espacial deixa de controlar o erro total."
)
figure(os.path.join(RENDERS_ES, "terzaghi_convergencia_malha_loglog.png"), 8.2,
       "Convergência de malha do benchmark de Terzaghi: erro L2 relativo "
       "agregado em função do tamanho característico do elemento, com o "
       "critério de aceitação de 2%")
body(
    "Em Mandel (Figura 7), o erro agregado caiu de 0,43% para 0,39% entre 2.843 "
    "e 15.723 GDL, sempre abaixo do critério."
)
figure(os.path.join(RENDERS_ES, "mandel_convergencia_malha_loglog.png"), 8.2,
       "Convergência de malha do benchmark de Mandel: erro L2 relativo "
       "agregado em função do tamanho característico do elemento, com o "
       "critério de aceitação de 2%")
body(
    "Em Cryer (Figura 8), as duas métricas (curva de pressão central e perfis "
    "radiais agregados) caíram de 3,44% e 4,44% na malha h=R/4 para 0,98% e "
    "1,13% em h=R/8, cruzando o critério de 2% entre as malhas intermediária e "
    "fina."
)
figure(os.path.join(RENDERS_ES, "cryer_convergencia_malha_loglog.png"), 8.2,
       "Convergência de malha do benchmark de Cryer nas duas métricas (curva "
       "de pressão central e perfis radiais agregados), com o critério de "
       "aceitação de 2%")
body(
    "Quanto ao custo computacional, o tempo de parede acompanhou o crescimento "
    "dos graus de liberdade nos casos acoplados: em Mandel, de 12,74 s (2.843 "
    "GDL) para 45,69 s (15.723 GDL), com 310 passos de tempo; em Cryer, de "
    "17,19 s (1.829 GDL) para 54,32 s (8.463 GDL), com 590 passos. As baterias "
    "completas de Terzaghi, Mandel e Cryer custaram, respectivamente, 23,1 s, "
    "97,5 s e 103,6 s. Na geração do conjunto de dados dos modelos substitutos, "
    "a simulação de referência da plataforma (malha [4,4,32], 50 passos, um "
    "processo) custou 11,98 s por amostra, ordem de grandeza que motiva a "
    "coexistência de backends de resolução com respostas em tempo real."
)

subheading(SUBS[3])
body(
    "O pipeline de integração contínua foi exercitado nas execuções "
    "29035060868 e 29062760974 do GitHub Actions, ambas concluídas com sucesso "
    "e registradas em resultados/arquitetura/evidencia-ci.txt. Sete das nove "
    "verificações então existentes executaram (estilo, tipagem estática, testes "
    "em duas versões de Python, testes de frontend, varreduras Trivy e Snyk e "
    "conformidade de licenças), enquanto a publicação de cobertura na revisão e "
    "a análise CodeQL foram ignoradas por condição de gatilho, por executarem, "
    "respectivamente, apenas em solicitações de integração (“pull requests”) e "
    "em repositório público. A infraestrutura declarativa também foi validada "
    "sem ambiente Kubernetes em execução: o helm lint (Helm 3.16.2) passou "
    "com os valores padrão e os de produção, e o pacote foi renderizado por "
    "inteiro pelo helm template; o kubeconform validou os 47 recursos "
    "declarados em 23 arquivos de manifestos, dos quais três ServiceMonitor só "
    "foram reconhecidos na passada com o catálogo de definições de recursos "
    "customizados; e o terraform validate (Terraform 1.9.8) confirmou os "
    "módulos de nuvem com o provedor da Amazon Web Services [AWS] 5.100.0 e o "
    "módulo de Virtual Private Cloud [VPC] 5.21.0. O caminho de produção, que "
    "abrange imagem, orquestração e provisionamento, mostrou-se, portanto, "
    "verificável de ponta a ponta."
)
body(
    "A décima verificação, de correção física, entrou no pipeline em set. "
    "2026. O fluxo Scientific verification passou a executar o solver no "
    "contêiner oficial dolfinx/dolfinx:v0.9.0 em cada solicitação de "
    "integração e em cada publicação na ramificação principal. Para quatro "
    "combinações de elemento (Tet10 e Hex27), discretização vertical (12 e 24 "
    "divisões) e número de passos (100 e 400), o fluxo exigiu resíduo relativo "
    "abaixo de 10^{-8}, erro L2 relativo abaixo de 1,5% nas três variáveis de "
    "saída frente à solução em série, queda monotônica do erro com o "
    "refinamento e, como critério decisivo, poropressão positiva sob "
    "compressão sem ajuste prévio de sinal. Esse último critério expôs um "
    "defeito que a validação anterior escondia, pois ela invertia o sinal antes "
    "de calcular o erro. A execução 34251780818, de 8 set. 2026, aprovou os "
    "quatro casos, com erros de 0,015% a 0,087% e resíduos da ordem de "
    "10^{-14}; o registro do “job” e o arquivo fem-verification.json gerado "
    "por ele estão em resultados/arquitetura/evidencia-verificacao-cientifica.txt "
    "e resultados/arquitetura/fem-verification.json."
)

subheading(SUBS[4])
body(
    "O rastreamento distribuído foi comprovado com uma requisição real "
    "autenticada com token do papel Engineer: o envio de POST "
    "/api/v1/solver/run disparou uma simulação MEF de 50 passos em malha "
    "tetraédrica de 216 vértices, e o “trace” resultante (identificador "
    "e0c5b352baebc624ac5649c2589cd8af) reuniu dois “spans” de serviços "
    "distintos, vinculados pelo mesmo identificador de mensagem da fila. O "
    "“span” raiz, emitido pela API no despacho da tarefa Celery, durou 2,87 ms; "
    "o “span” filho, emitido pelo “worker” FEniCSx com referência explícita ao "
    "“span” da API, iniciou 9,93 ms após a raiz e durou 3.825,17 ms, com estado "
    "final de sucesso. A duração total do “trace” (3,84 s) coincidiu com o "
    "tempo de solução reportado pela aplicação (3,8 s), e o instante inicial, "
    "com o da requisição; o custo do despacho pela fila correspondeu, portanto, "
    "a menos de 0,1% do tempo de resolução. A Figura 9 apresenta esse “trace” "
    "na interface do Grafana Tempo."
)
figure(os.path.join(ASSETS, "se-11-tempo-trace-recorte.png"), 14.0,
       "“Trace” distribuído da requisição POST /api/v1/solver/run no Grafana "
       "Tempo (recorte do painel; interface em inglês): 3,84 s reunindo o "
       "“span” raiz da API (2,87 ms) e o “span” filho do “worker” FEniCSx "
       "(3,83 s), com o identificador do “trace” e a contagem de dois serviços")
body(
    "As métricas de aplicação também foram exercitadas com tráfego real "
    "autenticado: o painel de desempenho da API provisionado no Grafana exibiu, "
    "a partir do Prometheus, a taxa de requisições por rota, com pico de 0,217 "
    "requisições por segundo, além dos percentis de latência p50, p90 e p99, "
    "dos tamanhos das respostas e das conexões WebSocket ativas, sem nenhum "
    "erro de servidor registrado na janela de observação. A Figura 10 recorta "
    "os três quadros que sustentam essas leituras."
)
figure(os.path.join(ASSETS, "se-12-grafana-api-recorte.png"), 12.5,
       "Recorte do painel de desempenho da API no Grafana (interface em "
       "inglês), alimentado pelo Prometheus com tráfego real: taxa total de "
       "requisições (0,217 req s^{-1}), taxa de erros 5xx sem nenhuma amostra "
       "e percentis de latência p50, p90 e p99 com as médias e os máximos da "
       "janela")
body(
    "A matriz de autorização, executada com tokens reais emitidos pelo Keycloak "
    "para os três papéis, confirmou o RBAC nas rotas avaliadas, como mostra a "
    "Tabela 7: requisições sem token receberam o código 401 em todas as rotas; "
    "o papel Viewer obteve 200 nas leituras e 403 em todas as operações de "
    "escrita; o papel Engineer executou simulações, criações e exclusões, mas "
    "recebeu 403 na rota administrativa de usuários, exclusiva do papel Admin, "
    "que obteve acesso integral."
)
table(
    "Matriz de autorização por papel: códigos HTTP observados com a "
    "autenticação Keycloak habilitada",
    ["Rota (método)", "Sem token", "Viewer", "Engineer", "Admin"],
    [
        ["GET /api/v1/me", "401", "200", "200", "200"],
        ["GET /api/v1/simulations/", "401", "200", "200", "200"],
        ["POST /api/v1/solver/run", "401", "403", "200", "200"],
        ["POST /api/v1/simulations/", "401", "403", "201", "201"],
        ["DELETE /api/v1/simulations/{id}", "401", "403", "204", "204"],
        ["GET /api/v1/users", "401", "403", "403", "200"],
        ["POST /api/v1/analytics/surrogates/train", "401", "403", "202", "409"],
    ],
    widths_cm=[7.6, 2.1, 2.1, 2.1, 2.1],
    aligns=["l", "r", "r", "r", "r"],
    nota=("Nota: na última rota, 202 indica treinamento aceito e 409 indica "
          "conflito de negócio (treinamento já em execução), ambos emitidos "
          "após a autorização"),
)

subheading(SUBS[5])
body(
    "O fluxo completo de uso foi exercitado pela interface, cujos textos são "
    "apresentados em inglês; as Figuras 11 a 14 registram a plataforma na "
    "versão final de set. 2026, sobre a qual foram colhidas as evidências desta "
    "seção. A configuração de uma simulação (Figura 11) partiu de um catálogo de "
    "14 modelos pré-configurados, cada um com procedência e licença declaradas "
    "no próprio artefato. Dez deles são reservatórios, e cinco destes têm "
    "geometria estrutural real reconstruída de conjuntos de dados abertos "
    "(Groningen, Norne, Volve, Johansen e Namorado, este último no modelo "
    "UNISIM-I). Completam o catálogo "
    "quatro formações do atlas de armazenamento de dióxido de carbono do "
    "Norwegian Petroleum Directorate [NPD], atual Sokkeldirektoratet [SODIR], "
    "de geometria regional igualmente real, que não equivalem a modelos "
    "completos de campo produtor. O material e o fluido foram parametrizados a "
    "partir do modelo escolhido."
)
figure(os.path.join(ASSETS, "se-18-solver-catalogo.png"), 13.5,
       "Catálogo de reservatórios na tela de configuração de simulação "
       "(interface em inglês): contador dos 14 modelos e quatro cartões em "
       "vista, com a procedência indicada pelos rótulos “OPEN DATA” (geometria "
       "de dados abertos) e “MANUAL” (bloco do usuário), e Groningen "
       "selecionado")
body(
    "A oferta de tipos de elemento finito dependeu do modo de cálculo "
    "selecionado, e a interface declarou essa restrição em vez de silenciá-la "
    "(Figura 12). Com o serviço externo de elementos finitos em uso, apenas "
    "Tet10 (P2) e Hex27 (Q2) permaneceram selecionáveis, e Tet4 e Hex8 "
    "apareceram desabilitados com o motivo, porque o backend recusa os pares de "
    "baixa ordem. No modo analítico hospedado, os quatro tipos seguiram "
    "disponíveis e determinaram apenas a conectividade de exibição, já que "
    "todos resolvem as mesmas equações unidimensionais. A execução conduzida no modo externo "
    "(bloco de 1 × 1 × 10 m, elemento Tet10, 100 passos de tempo e tolerância "
    "de 10^{-6}) foi resolvida pelo “worker” FEniCSx em contêiner, com os 100 "
    "passos concluídos em 59,5 s e 101 quadros entregues ao visualizador."
)
figure(os.path.join(ASSETS, "se-14-solver-elemento-fem.png"), 13.5,
       "Configuração de uma execução MEF com o serviço externo de elementos "
       "finitos ativo (interface em inglês): o tipo Hex8 aparece desabilitado "
       "com o motivo (não disponível no serviço MEF), ao lado do Hex27 "
       "selecionável, seguido dos parâmetros do solver e da estimativa de "
       "carga da execução")
body(
    "A Figura 13 apresenta o visualizador tridimensional com a geometria "
    "estrutural real do reservatório de Groningen (malha de exibição com 19.560 "
    "elementos e arestas visíveis), o campo de pressão de poro e o histórico "
    "por sonda dos campos de deslocamento, pressão e tensão de von Mises. O "
    "resultado abriu por padrão na pressão de poro porque o deslocamento se "
    "concentra na resposta não drenada do primeiro passo, e é a pressão que "
    "exibe a consolidação. Os campos vieram da rota analítica hospedada, que "
    "resolve a consolidação confinada unidimensional coluna a coluna sobre a "
    "grade real e entregou os 101 quadros da execução; o cabeçalho declarou essa "
    "origem, de modo que um resultado unidimensional nunca se apresente como "
    "resultado de elementos finitos."
)
figure(os.path.join(ASSETS, "se-21-viewer-groningen.png"), 14.0,
       "Visualizador 3D com a geometria estrutural real do reservatório de "
       "Groningen no último dos 101 quadros de uma execução hospedada "
       "(interface em inglês): campo de pressão de poro com arestas da malha e "
       "histórico por sonda; o cabeçalho identifica a execução como solução "
       "analítica de Terzaghi, com elemento Tet10 e hora em formato de 24 horas")
body(
    "A Figura 14 registra a política de execução da entrega publicada. O modo "
    "de cálculo foi declarado pelo usuário na barra de status (solver analítico "
    "hospedado, API externa de elementos finitos ou a mesma API através de "
    "túnel), e a rota técnica correspondente foi exibida em texto: no modo "
    "hospedado, ela vai da aplicação ao servidor hospedado e deste ao solver "
    "analítico de Terzaghi, ou seja, a consolidação confinada é avaliada no "
    "servidor de aplicação, e não no navegador. As duas camadas seguiram "
    "políticas deliberadas e complementares. No backend não houve substituição "
    "alguma: elementos finitos indisponíveis devolveram erro, e o método "
    "analítico só executou por seleção declarada. No frontend, o modo foi "
    "escolha do usuário, e, quando o serviço escolhido não respondeu, a "
    "aplicação recuou para o modo hospedado anunciando a recusa e preservando a preferência "
    "salva, em vez de trocar o motor de resolução em silêncio. Essa honestidade "
    "de rótulo evidencia, na entrega final, a intercambiabilidade projetada no "
    "domínio."
)
figure(os.path.join(ASSETS, "se-20-modo-calculo.png"), 11.0,
       "Seleção declarada do modo de cálculo na barra de status da versão "
       "publicada (interface em inglês): o modo hospedado ativo, as três "
       "opções oferecidas e a rota técnica, que mostra o solver analítico de "
       "Terzaghi sendo avaliado no servidor da aplicação")

subheading(SUBS[6])
body(
    "Os resultados corroboram a proposição central do padrão de portas e "
    "adaptadores, tal como documentado por Vernon (2013): o teste decisivo de "
    "uma arquitetura hexagonal é a capacidade de exercitar o núcleo sem os "
    "dispositivos reais, o que aqui se verificou literalmente, pois a suíte "
    "executou sem o solver, sem banco de dados e sem fila de mensagens, e a "
    "cobertura concentrou-se nos módulos de domínio. A decomposição em "
    "contextos delimitados comportou-se como previsto por Evans (2003): um "
    "núcleo compartilhado mínimo, restrito a eventos, contratos e objetos de "
    "valor, foi suficiente para integrar os contextos sem dependências diretas "
    "de código, e os padrões estratégicos de integração descritos por Vernon "
    "(2013), a saber, linguagem publicada, conformista, camada anticorrupção e "
    "serviço de host aberto, mostraram-se mapeáveis um a um para decisões "
    "concretas de implementação. O contraste com a prática corrente da "
    "computação científica é direto: nos códigos organizados em torno da "
    "biblioteca de elementos finitos, modelo físico, discretização e "
    "orquestração convivem no mesmo módulo (Logg et al., 2012). Neste "
    "trabalho, a troca do motor numérico exigiu apenas um adaptador."
)
body(
    "O custo do desacoplamento, contudo, não é nulo e pôde ser dimensionado. Em "
    "artefatos, a arquitetura exigiu elementos adicionais (portas, contratos, "
    "fábricas e raiz de composição) que elevam a curva de aprendizado; em "
    "qualidade, deslocou parte da garantia para testes de integração mais "
    "caros, já que os adaptadores de infraestrutura permanecem fora do alcance "
    "dos testes unitários (0% de cobertura no ambiente mínimo); em desempenho, "
    "o custo observado do desacoplamento pela fila de tarefas, de 2,87 ms de "
    "despacho contra 3.825,17 ms de resolução no “trace” coletado, mostrou-se "
    "desprezível frente ao trabalho numérico. Esse custo foi compensado pela "
    "extensibilidade demonstrada: a incorporação de um operador neural de "
    "Fourier (Li et al., 2021) como terceiro backend de resolução, decisão já "
    "registrada nos ADR do projeto, requer apenas um novo adaptador da "
    "SolverPort, do mesmo modo que o AnalyticalSolverAdapter foi acomodado sem "
    "alteração do domínio e que o modo nuvem do frontend reproduziu o mesmo "
    "princípio na apresentação."
)
body(
    "As limitações e ameaças à validade devem ser explicitadas. Por se tratar "
    "de estudo de caso único (Gil, 2002), a generalização dos resultados a "
    "outros domínios de simulação exige cautela; as métricas de desempenho "
    "foram medidas em máquina única, sem repetições estatísticas, e valem como "
    "ordem de grandeza; a instrumentação de rastreamento cobre apenas o caminho "
    "da fila de tarefas, sem “spans” HTTP da API; a cobertura global de testes "
    "permanece concentrada no núcleo; e o contexto User Management adotou "
    "arquitetura simplificada, adequada ao seu caráter genérico, mas não "
    "representativa do padrão hexagonal completo. Cabe registrar, ainda, a "
    "procedência dos artefatos numéricos: as três baterias de benchmark foram "
    "produzidas em 9 jul. 2026 e não foram reexecutadas após a correção do "
    "sinal da tração de Neumann, de set. 2026. A correção não altera os erros "
    "aqui reportados, pois os casos de Mandel e de Cryer definem o próprio "
    "termo de Neumann e não empregam o da classe base, e no caso de Terzaghi a "
    "linearidade do problema cancela a inversão simultânea do campo calculado e "
    "da comparação. Ainda assim, a reexecução sob o código corrigido não foi "
    "feita."
)
body(
    "Duas divergências em relação ao projeto de pesquisa devem ser "
    "registradas. Os testes de integração com Testcontainers executam apenas "
    "no ambiente local, com omissão automática quando o serviço do Docker está "
    "ausente; no pipeline de integração contínua, os mesmos cenários utilizam "
    "os contêineres de serviço do GitHub Actions, e não o Testcontainers. A "
    "implantação automatizada prevista existe como os fluxos cd-staging e "
    "cd-production, porém nunca foi exercitada contra um ambiente de nuvem "
    "real, por ausência de credenciais; a evidência de implantação restringe-se, "
    "portanto, à validação estática local com helm lint, kubeconform e "
    "terraform validate."
)

# ---------------------------------------------------------------------------
# 10. Conclusao (sem citacoes, figuras ou tabelas; com limitacoes e futuros)
# ---------------------------------------------------------------------------
heading("Conclusão")
body(
    "Este trabalho projetou, implementou e avaliou a arquitetura hexagonal da "
    "plataforma Poro3D e atendeu aos critérios mensuráveis do projeto de "
    "pesquisa: quatro contextos delimitados funcionais, sem dependências "
    "cruzadas de código; adaptadores de elementos finitos e analítico "
    "alternáveis por configuração sob a mesma porta de domínio; contexto "
    "Analytics autônomo, com modelos substitutos próprios; testes do domínio "
    "executáveis sem o FEniCSx; e solver de elementos finitos com erro L2 "
    "abaixo de 2% nos três problemas clássicos. Padrões consolidados de "
    "engenharia de software, como portas e adaptadores, contextos delimitados, "
    "eventos de domínio e CQRS, mostraram-se aplicáveis a simuladores "
    "científicos tridimensionais e produziram um sistema testável, observável e "
    "preparado para receber novos backends de resolução sem reescrita do "
    "núcleo."
)
body(
    "As conclusões limitam-se a um caso único, com medições de desempenho em "
    "máquina única e sem repetições, benchmarks não reexecutados após a "
    "correção do termo de Neumann, cobertura de testes concentrada no núcleo e "
    "implantação em nuvem validada apenas estaticamente. Como trabalhos "
    "futuros, sugerem-se a incorporação do operador neural de Fourier como "
    "terceiro adaptador da SolverPort, a instrumentação HTTP da API no "
    "rastreamento distribuído, a reexecução dos benchmarks sob o código "
    "corrigido com repetições estatísticas, a ampliação da cobertura dos "
    "adaptadores de infraestrutura e a replicação da arquitetura em outros "
    "domínios de simulação."
)

# ---------------------------------------------------------------------------
# 11. Referencias (ordenadas automaticamente)
# ---------------------------------------------------------------------------
heading("Referências")
REFS = [
    "Avansi, G.D.; Schiozer, D.J. 2015. UNISIM-I: synthetic model for "
    "reservoir development and management applications. International Journal "
    "of Modeling and Simulation for the Petroleum Industry 9(1): 21-30.",

    "Baratta, I.A.; Dean, J.P.; Dokken, J.S.; Habera, M.; Hale, J.S.; "
    "Richardson, C.N.; Rognes, M.E.; Scroggs, M.W.; Sime, N.; Wells, G.N. 2023. "
    "DOLFINx: the next generation FEniCS problem solving environment. "
    "Disponível em: <https://doi.org/10.5281/zenodo.10447666>. Acesso em: 15 "
    "mar. 2026.",

    "Biot, M.A. 1941. General theory of three-dimensional consolidation. "
    "Journal of Applied Physics 12(2): 155-164.",

    "Cockburn, A.; Garrido de Paz, J.M. 2024. Hexagonal Architecture "
    "Explained. Humans and Technology, Salt Lake City, UT, EUA.",

    "Cohen, J.; Katz, D.S.; Barker, M.; Chue Hong, N.; Haines, R.; Jay, C. "
    "2021. The four pillars of research software engineering. IEEE Software "
    "38(1): 97-105.",

    "Conselho Nacional de Saúde [CNS]. 2016. Resolução nº 510, de 7 de abril "
    "de 2016. Dispõe sobre as normas aplicáveis a pesquisas em Ciências "
    "Humanas e Sociais. Diário Oficial da União, Brasília, 24 maio 2016. "
    "Seção 1, p. 44-46.",

    "Cryer, C.W. 1963. A comparison of the three-dimensional consolidation "
    "theories of Biot and Terzaghi. The Quarterly Journal of Mechanics and "
    "Applied Mathematics 16(4): 401-412.",

    "Eigestad, G.T.; Dahle, H.K.; Hellevang, B.; Riis, F.; Johansen, W.T.; "
    "Øian, E. 2009. Geological modeling and simulation of CO2 injection in the "
    "Johansen formation. Computational Geosciences 13(4): 435-450.",

    "Equinor. 2018. Volve field data set. Disponível em: "
    "<https://www.equinor.com/energy/volve-data-sharing>. Acesso em: 26 set. "
    "2026.",

    "Evans, E. 2003. Domain-Driven Design: Tackling complexity in the heart of "
    "software. Addison-Wesley, Boston, MA, EUA.",

    "Gil, A.C. 2002. Como Elaborar Projetos de Pesquisa. 4ed. Atlas, São "
    "Paulo, SP, Brasil.",

    "Halland, E.K.; Johansen, W.T.; Riis, F. 2011. CO2 Storage Atlas: "
    "Norwegian North Sea. Norwegian Petroleum Directorate, Stavanger, Noruega.",

    "Li, Z.; Kovachki, N.; Azizzadenesheli, K.; Liu, B.; Bhattacharya, K.; "
    "Stuart, A.; Anandkumar, A. 2021. Fourier neural operator for parametric "
    "partial differential equations. In: International Conference on Learning "
    "Representations, 2021, evento virtual. Anais... Disponível em: "
    "<https://openreview.net/forum?id=c8P9NQVtmnO>. Acesso em: 12 mar. 2026.",

    "Logg, A.; Mardal, K.-A.; Wells, G.N. 2012. Automated Solution of "
    "Differential Equations by the Finite Element Method: The FEniCS book. "
    "Springer, Heidelberg, Alemanha.",

    "Mandel, J. 1953. Consolidation des sols (étude mathématique). "
    "Géotechnique 3(7): 287-299.",

    "Osinga, S.; Leeuwenburgh, O. 2025. Inputdata for nitrogen injection "
    "study Groningen gas field. Disponível em: "
    "<https://doi.org/10.5281/zenodo.17232638>. Acesso em: 26 set. 2026.",

    "Rwechungura, R.; Suwartadi, E.; Dadashpour, M.; Kleppe, J.; Foss, B. "
    "2010. The Norne field case: a unique comparative case study. In: SPE "
    "Intelligent Energy Conference and Exhibition, 2010, Utrecht, Países "
    "Baixos. Anais... Artigo SPE-127538-MS.",

    "Terzaghi, K. 1943. Theoretical Soil Mechanics. John Wiley & Sons, New "
    "York, NY, EUA.",

    "Vernon, V. 2013. Implementing Domain-Driven Design. Addison-Wesley, Upper "
    "Saddle River, NJ, EUA.",

    "Wang, H.F. 2000. Theory of Linear Poroelasticity with Applications to "
    "Geomechanics and Hydrogeology. Princeton University Press, Princeton, NJ, "
    "EUA.",
]
REFS = sorted(REFS, key=lambda s: s.casefold())
for i, ref in enumerate(REFS):
    p = doc.add_paragraph()
    fmt(p, align=LEFT, fi=None, ls=1.0)
    p.add_run(ref)
    if i < len(REFS) - 1:
        blank(ls=1.0)

# ---------------------------------------------------------------------------
# 12. Apendice A: rastreabilidade. A numeracao das tabelas recomeca no
#     apendice (Manual p. 45, item 16.9): a tabela e a 'Tabela 1' do apendice.
# ---------------------------------------------------------------------------
heading("Apêndice A. Rastreabilidade dos critérios do projeto de pesquisa",
        page_break=True)
body(
    "A Tabela 1 deste apêndice relaciona cada critério mensurável do projeto "
    "de pesquisa à seção do trabalho que o reporta e à evidência verificável "
    "no repositório."
)
table(
    "Rastreabilidade entre critérios do projeto de pesquisa, seções do "
    "trabalho e evidências no repositório",
    ["Critério do projeto", "Seção do trabalho", "Evidência no repositório"],
    [
        ["Quatro contextos delimitados funcionais",
         "Metodologia (Figura 1)",
         "backend/src/{simulation, visualization, analytics, "
         "user_management}"],
        ["Adaptadores MEF e analítico intercambiáveis em tempo de execução",
         "Portas e adaptadores",
         "simulation/adapters/solver_factory.py; "
         "test_solver_factory_env.py"],
        ["Analytics autônomo, com modelos substitutos próprios",
         "Metodologia: contextos delimitados",
         "analytics/domain/ports.py; analytics/adapters/sklearn_surrogate.py"],
        ["Testes do domínio executáveis sem o FEniCSx",
         "Resultados (Tabela 5)",
         "cobertura-testes.txt"],
        ["Erro L2 inferior a 2% nos três benchmarks",
         "Resultados (Tabela 6; Figuras 5 a 8)",
         "resultados/{terzaghi, mandel, cryer}/summary.json"],
        ["Comunicação entre contextos só por eventos e linguagem publicada",
         "Metodologia (Tabela 1; Figura 3)",
         "shared/{contracts, event_bus, bootstrap}.py; "
         "evidencia-fronteiras.txt"],
        ["Integração contínua com estilo, tipos, testes e segurança (parcial)",
         "Infraestrutura como código e integração contínua (Tabela 3)",
         "ci.yml; scientific-verification.yml; evidencia-ci.txt"],
        ["Rastreamento distribuído da API ao “worker”",
         "Resultados (Figuras 9 e 10)",
         "evidencia-trace-tempo.txt; se-11-tempo-trace-recorte.png"],
        ["Controle de acesso por papéis nas rotas",
         "Resultados (Tabela 7)",
         "evidencia-rbac.txt; shared/rbac.py"],
        ["Frontend com visualização 3D em tempo real",
         "Frontend e modos de execução (Tabela 4; Figuras 11 a 14)",
         "frontend/src; se-14, se-18, se-20 e se-21"],
        ["Infraestrutura como código e implantação automatizada (parcial)",
         "Infraestrutura como código e integração contínua",
         "evidencia-helm.txt; evidencia-k8s-manifests.txt; "
         "evidencia-terraform.txt"],
        ["Novos backends por novo adaptador da SolverPort",
         "Análise dos resultados e ameaças à validade",
         "adr/010-fno-surrogate.md; simulation/domain/ports.py"],
    ],
    widths_cm=[5.6, 4.4, 6.0],
    aligns=["l", "j", "l"],
    label="Tabela 1",
    nota=("Nota: tabelas e figuras citadas são as do texto principal; "
          "caminhos relativos a backend/src, resultados/arquitetura, "
          "tcc-assets, docs/architecture e .github/workflows; os critérios "
          "parciais são discutidos em Análise dos resultados e ameaças à "
          "validade"),
)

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
assert N_L2 >= 8, f"esperava >= 8 ocorrencias de L2 para subscrito: {N_L2}"
assert N_SUP == 4, f"sobrescritos: {N_SUP}"
print(f"L2 com subscrito: {N_L2}; sobrescritos: {N_SUP}")

# ---------------------------------------------------------------------------
# 14. Sanidade
# ---------------------------------------------------------------------------
assert FIG["n"] == 14, f"figuras: {FIG['n']}"
assert TAB["n"] == 7, f"tabelas: {TAB['n']}"

textos = [p.text for p in _iter_all_paragraphs()]
textos += [p.text for p in doc.sections[0].header.paragraphs]
full = "\n".join(textos)
for token in ("Atenção", "instruções originais", "nome completo",
              "Título do trabalho", "inserir até cinco", "confirmar",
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
