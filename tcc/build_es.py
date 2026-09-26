# -*- coding: utf-8 -*-
"""Monta o TCC de Engenharia de Software do projeto Poro3D (USP/Esalq).

Idempotente: SEMPRE parte de uma copia fresca do template oficial
('D:/Downloads/DOCS TCC FINAL/Template TCC_PT (251, 252).docx') e produz
'tcc/TCC_Engenharia_de_Software.docx'.

Figuras: tcc-assets/renders/*.png (re-renders com virgula decimal, manifest em
tcc-assets/renders/manifest.json) + screenshots de UI em tcc-assets/*.png.

Uso:
    python tcc/build_es.py
"""
import datetime
import os
import shutil

import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

TEMPLATE = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "templates", "Template_TCC_PT.docx"
)
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "tcc", "TCC_Engenharia_de_Software.docx")
ASSETS = os.path.join(REPO, "tcc-assets")
RENDERS = os.path.join(ASSETS, "renders")
RES = os.path.join(REPO, "resultados")

JUST = WD_ALIGN_PARAGRAPH.JUSTIFY
LEFT = WD_ALIGN_PARAGRAPH.LEFT
CENTER = WD_ALIGN_PARAGRAPH.CENTER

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
# 2. Cabecalho: preenche curso/ano preservando o logo (unico texto alterado)
# ---------------------------------------------------------------------------
HEADER_TXT = ("Trabalho de Conclusão de Curso apresentado para obtenção do "
              "título de especialista em Engenharia de Software – 2026 ")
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
# 3. Folha de rosto
# ---------------------------------------------------------------------------
TITULO = "Arquitetura Hexagonal para Simulador de Poroelasticidade 3D com FEniCSx"
ps = doc.paragraphs
assert ps[0].text.startswith("Título"), ps[0].text[:40]
clear_runs(ps[0])
ps[0].add_run(TITULO).bold = True

assert ps[3].text.startswith("nome completo"), ps[3].text[:40]
clear_runs(ps[3])
r = ps[3].add_run("Luís Gustavo Picolo")
r = ps[3].add_run("1*")
r.font.superscript = True
ps[3].add_run("; Eduardo Mendes")
r = ps[3].add_run("2")
r.font.superscript = True

assert ps[5].text.startswith("1*"), ps[5].text[:40]
clear_runs(ps[5])
r = ps[5].add_run("1*")
r.font.size = Pt(9)
r.font.superscript = True
r = ps[5].add_run(" Engenheiro. E-mail autor correspondente: luisgpicolo@gmail.com")
r.font.size = Pt(9)

assert ps[6].text.startswith("2"), ps[6].text[:40]
clear_runs(ps[6])
r = ps[6].add_run("2")
r.font.size = Pt(9)
r.font.superscript = True
r = ps[6].add_run(" Professor orientador do MBA em Engenharia de Software USP/Esalq.")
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
    "máquina responderam em tempo real — coexistência que impôs o desafio de "
    "suportar múltiplos backends de resolução sem acoplar o domínio à "
    "tecnologia. Este trabalho projetou, implementou e avaliou a arquitetura "
    "hexagonal da plataforma Poro3D, um simulador web de poroelasticidade "
    "tridimensional baseado em FEniCSx, por meio de um estudo de caso único "
    "aplicado. O domínio foi decomposto em quatro contextos delimitados "
    "(Simulation, Visualization, Analytics e User Management); a porta "
    "SolverPort foi definida como contrato único de resolução e implementada "
    "por dois adaptadores — o solver de elementos finitos com formulação "
    "Taylor-Hood P2-P1 e o solver analítico de Terzaghi —, selecionados em "
    "tempo de execução por injeção de dependência via variável de ambiente. "
    "A validação combinou benchmarks numéricos e verificações arquiteturais "
    "automatizadas. O solver reproduziu as soluções de Terzaghi, Mandel e "
    "Cryer com erros L2 de 0,48%, 0,39% e 0,98%, abaixo do critério de 2%. A troca de backend ocorreu sem "
    "alteração do domínio ou da aplicação; 313 testes executaram sem o "
    "FEniCSx instalado; os quatro contextos não apresentaram dependências "
    "cruzadas de código; o pipeline de integração contínua executou sem "
    "falhas; o rastreamento distribuído cobriu a requisição "
    "da API ao worker; e o controle de acesso por papéis foi confirmado "
    "em todas as rotas avaliadas. Os resultados demonstraram que padrões consolidados "
    "de engenharia de software se aplicam com êxito à simulação científica "
    "tridimensional."
)
n_words = len(RESUMO.split())
assert n_words <= 250, f"resumo com {n_words} palavras (max 250)"
print(f"resumo: {n_words} palavras")

assert ps[12].text.startswith("O resumo é"), ps[12].text[:30]
clear_runs(ps[12])
fmt(ps[12], align=JUST, fi=None, ls=1.0)
ps[12].add_run(RESUMO)

assert ps[13].text.startswith("Palavras-chave"), ps[13].text[:30]
clear_runs(ps[13])
fmt(ps[13], align=JUST, fi=None, ls=1.0)
ps[13].add_run("Palavras-chave: ").bold = True
ps[13].add_run("portas e adaptadores; contextos delimitados; solvers "
               "intercambiáveis; método dos elementos finitos; observabilidade.")

# ---------------------------------------------------------------------------
# 5. Remove bloco de titulo em ingles/instrucoes e TUDO apos o heading
#    'Introdução' — o conteudo e reconstruido programaticamente
# ---------------------------------------------------------------------------
ps = doc.paragraphs
intro_idx = next(i for i, p in enumerate(ps) if p.text.strip() == "Introdução")
# remove instrucoes entre Palavras-chave (13) e o branco antes de Introducao
for p in list(ps[14:intro_idx - 1]):
    delete_paragraph(p)
# normaliza o branco antes do heading
ps = doc.paragraphs
intro_idx = next(i for i, p in enumerate(ps) if p.text.strip() == "Introdução")
fmt(ps[intro_idx - 1], align=LEFT, ls=1.0)
# o heading 'Introdução' do template (List Paragraph, bold) e mantido
fmt(ps[intro_idx], align=LEFT, fi=None, ls=1.5)
# apaga tudo apos o heading
for p in list(ps[intro_idx + 1:]):
    delete_paragraph(p)
# apaga tabelas remanescentes do template (nao ha nenhuma, mas por seguranca)
for t in list(doc.tables):
    t._element.getparent().remove(t._element)

# ---------------------------------------------------------------------------
# 6. Helpers de conteudo
# ---------------------------------------------------------------------------
FIG = {"n": 0}
TAB = {"n": 0}


def blank(ls=1.5):
    p = doc.add_paragraph()
    fmt(p, align=LEFT, fi=None, ls=ls)
    return p


def heading(text, page_break=False):
    blank()
    p = doc.add_paragraph()
    fmt(p, align=LEFT, fi=None, ls=1.5)
    if page_break:
        p.paragraph_format.page_break_before = True
    p.add_run(text).bold = True
    blank()
    return p


def subheading(text):
    blank()
    p = doc.add_paragraph()
    fmt(p, align=LEFT, fi=Cm(1.25), ls=1.5)
    p.add_run(text).bold = True
    blank()
    return p


def body(text):
    p = doc.add_paragraph()
    fmt(p, align=JUST, fi=Cm(1.25), ls=1.5)
    p.add_run(text)
    return p


def code(lines, size=9):
    """Trecho de codigo real: monoespacado, espacamento simples."""
    blank(ls=1.0)
    for i, ln in enumerate(lines):
        p = doc.add_paragraph()
        fmt(p, align=LEFT, fi=None, ls=1.0)
        p.paragraph_format.left_indent = Cm(0.75)
        if i < len(lines) - 1:
            p.paragraph_format.keep_with_next = True
        r = p.add_run(ln if ln.strip() else " ")
        r.font.name = "Consolas"
        r.font.size = Pt(size)
    blank(ls=1.0)


def figure(path, width_cm, caption, fonte="Resultados originais da pesquisa"):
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


def table(title, headers, rows, widths_cm, aligns, fonte="Resultados originais da pesquisa",
          nota=None, label=None, font_pt=11, keep_together=False):
    """Tabela no padrao USP/Esalq: titulo acima, bordas apenas horizontais
    (superior/inferior do cabecalho + inferior da ultima linha), Fonte abaixo.

    aligns: lista por coluna com 'l' (esquerda), 'c' (centro) ou 'r' (direita).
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
    # bordas da tabela: topo e fundo apenas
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

    amap = {"l": LEFT, "c": CENTER, "r": WD_ALIGN_PARAGRAPH.RIGHT}
    data = [headers] + rows
    for i, row in enumerate(data):
        for j, val in enumerate(row):
            cell = t.cell(i, j)
            cell.width = Cm(widths_cm[j])
            cp = cell.paragraphs[0]
            align = CENTER if i == 0 else amap[aligns[j]]
            fmt(cp, align=align, fi=None, ls=1.0)
            r = cp.add_run(str(val))
            r.font.size = Pt(font_pt)
        if i == 0:
            for cell in t.rows[0].cells:
                _set_cell_border_bottom(cell)
            # Norma USP/Esalq: tabela que continua em outra pagina repete o
            # cabecalho. Sem w:tblHeader a Tabela 5 seguia na pagina seguinte
            # sem nenhuma linha de titulo de coluna.
            trPr = t.rows[0]._tr.get_or_add_trPr()
            th = OxmlElement("w:tblHeader")
            th.set(qn("w:val"), "true")
            trPr.append(th)
    for j, w in enumerate(widths_cm):
        t.columns[j].width = Cm(w)
    if keep_together:
        # impede a quebra da tabela entre paginas: todas as linhas, exceto a
        # ultima, "seguram" a seguinte
        for row in t.rows[:-1]:
            for cell in row.cells:
                for cp in cell.paragraphs:
                    cp.paragraph_format.keep_with_next = True

    f = doc.add_paragraph()
    fmt(f, align=JUST, fi=None, ls=1.0)
    f.add_run(f"Fonte: {fonte}")
    if nota:
        np_ = doc.add_paragraph()
        fmt(np_, align=JUST, fi=None, ls=1.0)
        np_.add_run(nota)
    blank(ls=1.0)
    return label


# ---------------------------------------------------------------------------
# 7. Introducao
# ---------------------------------------------------------------------------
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
    "por execução. Para cenários que exigem "
    "resposta imediata, soluções analíticas clássicas — como a consolidação "
    "unidimensional de Terzaghi (1943) — fornecem resultados em tempo real, porém "
    "restritas a geometrias e condições de contorno simplificadas. Paralelamente, "
    "modelos substitutos baseados em aprendizado de máquina passaram a ser "
    "propostos como alternativa ao MEF, com tempos de inferência da ordem de "
    "milissegundos (Li et al., 2021)."
)
body(
    "Essa coexistência entre solver numérico de alta fidelidade, solução analítica "
    "e modelos de aprendizado de máquina impôs um desafio de engenharia de "
    "software: projetar um sistema capaz de suportar múltiplos backends "
    "computacionais sem duplicar regras de negócio nem acoplar o domínio à "
    "tecnologia de resolução. A Arquitetura Hexagonal — também denominada Ports & "
    "Adapters —, proposta por Cockburn (2005) e documentada formalmente por "
    "Vernon (2013), endereça esse tipo de problema ao isolar o núcleo de domínio "
    "dos detalhes de infraestrutura por meio de portas — interfaces abstratas "
    "definidas pelo domínio — e adaptadores — implementações concretas "
    "substituíveis sem alteração das regras centrais. Combinada ao Domain-Driven "
    "Design [DDD], essa abordagem permite decompor sistemas complexos em "
    "contextos delimitados com responsabilidades bem definidas, favorecendo a "
    "testabilidade, a manutenibilidade e a evolução independente de cada módulo "
    "(Evans, 2003)."
)
body(
    "No domínio da simulação científica, contudo, a aplicação desses padrões "
    "ainda é pouco documentada, prevalecendo arquiteturas monolíticas fortemente "
    "acopladas ao solver numérico adotado (Logg et al., 2012). A motivação deste "
    "trabalho residiu, portanto, na carência de referências que demonstrem a "
    "aplicação de padrões modernos de engenharia de software — arquitetura "
    "hexagonal, event sourcing e segregação de responsabilidade entre comando e "
    "consulta — em plataformas de simulação numérica tridimensional. A construção "
    "de um simulador no qual o solver FEniCSx e uma solução analítica implementam "
    "a mesma interface de resolução, e no qual modelos de aprendizado de máquina "
    "operam em módulo independente de análise, constitui contribuição prática "
    "para a comunidade de engenharia de software aplicada à computação científica."
)
body(
    "O objetivo deste trabalho foi projetar, implementar e avaliar a arquitetura "
    "hexagonal da plataforma Poro3D, um simulador web de poroelasticidade "
    "tridimensional baseado em FEniCSx, demonstrando que a mesma interface de "
    "domínio (SolverPort) permite alternar entre o solver de elementos finitos e "
    "um solver analítico em tempo de execução, sem modificação do núcleo do "
    "sistema, e que a arquitetura suporta módulos independentes de análise — como "
    "modelos substitutos de aprendizado de máquina — sem acoplamento ao solver "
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
# ---------------------------------------------------------------------------
heading("Metodologia")

subheading("Classificação da pesquisa e aspectos éticos")
body(
    "Este trabalho consistiu em uma pesquisa aplicada quanto à natureza, "
    "quantitativa quanto à abordagem dos dados e exploratória quanto aos "
    "objetivos, delineada como estudo de caso único (Gil, 2002): o projeto, a "
    "implementação e a avaliação da plataforma Poro3D, um simulador web de "
    "poroelasticidade tridimensional. Os dados analisados foram gerados "
    "integralmente por simulações numéricas executadas pelo próprio sistema, a "
    "partir de procedimentos físicos e numéricos bem definidos e reproduzíveis, "
    "conforme permitido pelas diretrizes do curso para pesquisas com dados "
    "simulados. Nenhum dado de participantes humanos foi coletado, o que "
    "dispensou a submissão do projeto ao Comitê de Ética em Pesquisa, nos termos "
    "do artigo 1º, parágrafo único, inciso V, da Resolução nº 510 de 2016 (Conselho Nacional "
    "de Saúde, 2016)."
)

subheading("Arquitetura hexagonal e contextos delimitados")
body(
    "A arquitetura do sistema foi organizada segundo o padrão Ports & Adapters — "
    "proposto por Cockburn (2005) e documentado por Vernon (2013) —, combinado "
    "ao DDD estratégico (Evans, 2003). "
    "O domínio foi decomposto em quatro contextos delimitados — Simulation, "
    "Visualization, Analytics e User Management — implementados como pacotes "
    "Python independentes, cada um com três camadas: domain (entidades, objetos "
    "de valor, eventos e portas), application (casos de uso, comandos, consultas "
    "e manipuladores de eventos) e adapters (implementações de infraestrutura). "
    "A regra de dependência da arquitetura hexagonal — dependências apontam "
    "apenas para dentro — foi adotada como invariante de projeto: nenhum módulo "
    "de domínio deveria importar adaptadores e nenhum contexto deveria importar "
    "código de outro "
    "contexto. O contexto Simulation constituiu o núcleo do domínio; Visualization "
    "e Analytics constituíram domínios de apoio; e User Management, subdomínio "
    "genérico, "
    "com arquitetura deliberadamente simplificada. A integração entre contextos "
    "seguiu os padrões estratégicos do DDD: linguagem publicada entre Simulation "
    "e Visualization (formatos XDMF/HDF5 e esquemas de interface de programação "
    "de aplicações [API] do tipo Representational State Transfer [REST] e "
    "WebSocket), relação "
    "conformista entre Simulation e Analytics, camada anticorrupção de Analytics "
    "para User Management e serviço de host aberto de User Management para os "
    "demais contextos, por meio de JSON Web Token [JWT] e OpenID Connect [OIDC]. "
    "A Figura 1 apresenta a visão de portas e adaptadores da plataforma, com os "
    "quatro contextos delimitados e o núcleo compartilhado."
)
figure(os.path.join(RENDERS, "arquitetura_hexagonal_ports_adapters.png"), 13.5,
       "Arquitetura hexagonal (Ports & Adapters) da plataforma Poro3D: os "
       "quatro contextos delimitados, o núcleo compartilhado e os adaptadores "
       "de entrada e de saída")
body(
    "As decisões estruturais foram documentadas em doze registros de decisão "
    "arquitetural [ADR] e em diagramas C4 mantidos no repositório, junto ao mapa "
    "de contextos. A Figura 2 apresenta o diagrama C4 de nível contêiner da "
    "plataforma, no qual se distinguem a camada de apresentação, os serviços de "
    "aplicação, os armazenamentos, a identidade, a pilha de observabilidade e o "
    "pipeline de aprendizado de máquina; o diagrama registra os contêineres "
    "efetivamente declarados no Docker Compose (Tabela 3), e não os elementos "
    "apenas planejados no documento de arquitetura."
)
figure(os.path.join(RENDERS, "arquitetura_c4_conteineres.png"), 15.9,
       "Diagrama C4 de nível contêiner da plataforma Poro3D, limitado aos "
       "contêineres implementados: apresentação, "
       "serviços de aplicação, dados, identidade, observabilidade e pipeline "
       "de aprendizado de máquina")

subheading("Contexto Simulation: agregado, eventos e persistência")
body(
    "O contexto Simulation foi modelado em torno do agregado Simulation, raiz "
    "de consistência do domínio: a entidade valida invariantes — nome não "
    "vazio, transições de estado permitidas entre os status do ciclo de vida — "
    "e produz, a cada transição, um evento de domínio imutável que é acumulado "
    "no agregado e incrementa sua versão. A criação seguiu o padrão Factory: o "
    "método de classe Simulation.create constrói o agregado e registra o evento "
    "SimulationCreated, de modo que nenhuma instância exista sem o evento "
    "correspondente. Ao todo, nove eventos de domínio cobriram o ciclo de vida "
    "(criação, início, progresso, conclusão, falha e cancelamento) e os "
    "detalhes de execução (malha gerada, condições de contorno aplicadas e "
    "passo do solver concluído)."
)
body(
    "Os eventos foram persistidos por um Event Store em tabela append-only, "
    "com controle de concorrência otimista materializado por restrição de "
    "unicidade sobre o par (aggregate_id, version): a tentativa de anexar dois "
    "eventos à mesma versão do agregado viola a restrição e é traduzida para a "
    "exceção ConcurrencyError, impedindo a sobrescrita silenciosa de estado. O "
    "estado do agregado pode ser reconstruído pela reaplicação ordenada do seu "
    "fluxo de eventos (event sourcing). No caminho de leitura, a projeção "
    "SimulationReadModel consumiu os mesmos eventos para manter a tabela de "
    "consulta das simulações: a segregação de responsabilidade entre comando e "
    "consulta (Command Query Responsibility Segregation [CQRS]) separou o "
    "modelo de escrita, que valida invariantes e emite eventos, do modelo de "
    "leitura, otimizado para listagens e consultas de status. Complementarmente, "
    "empregou-se o padrão Repository para a abstração de persistência "
    "(PostgreSQL 16 para metadados e MinIO para malhas e resultados) e o padrão "
    "Decorator nas preocupações transversais: as fábricas de dependências "
    "require_role e require_any_role decoraram as rotas com autorização por "
    "papéis e o decorador trace_span envolveu operações do solver em spans de "
    "telemetria."
)

subheading("Portas e adaptadores: solvers intercambiáveis")
body(
    "A porta central do contexto Simulation, denominada SolverPort, foi definida "
    "como classe base abstrata em Python (módulo abc), especificando o contrato "
    "de resolução: o método solve recebe a configuração completa da simulação "
    "(geometria, material, condições de contorno e parâmetros temporais) e "
    "produz, de forma assíncrona, um objeto de valor TimeStep a cada passo de "
    "tempo convergido, o que permite o acompanhamento de progresso; o método "
    "validate_mesh verifica a viabilidade da malha antes da execução. O contrato "
    "real, transcrito a seguir de forma abreviada do módulo "
    "simulation/domain/ports.py, evidencia que a porta não referencia nenhuma "
    "biblioteca de infraestrutura."
)
code([
    "class SolverPort(abc.ABC):",
    "    # Porta do solver poroelástico: contrato definido pelo domínio",
    "",
    "    @abc.abstractmethod",
    "    def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:",
    "        ...  # produz um TimeStep a cada passo de tempo convergido",
    "",
    "    @abc.abstractmethod",
    "    async def validate_mesh(self, config: SimulationConfig) -> bool:",
    "        ...  # geração de malha a seco, antes da execução completa",
])
body(
    "Dois adaptadores implementaram essa porta. O FEniCSxSolverAdapter encapsulou "
    "o solver de elementos finitos construído sobre o DOLFINx 0.9.0 (Baratta et "
    "al., 2023), com formulação mista de Taylor-Hood — elementos P2 para o "
    "deslocamento e P1 para a pressão —, acoplamento monolítico do sistema de "
    "Biot e integração temporal por Euler implícito. O AnalyticalSolverAdapter "
    "implementou a solução em série de Terzaghi (1943) para a consolidação "
    "unidimensional, executável sem qualquer dependência do FEniCSx e com "
    "resposta em tempo real. A seleção do adaptador ocorreu em tempo de execução "
    "por injeção de dependência: a fábrica SolverFactory — combinação dos "
    "padrões Factory e Strategy — resolve o backend a partir da variável de "
    "ambiente APP_SOLVER_BACKEND, com os valores fenicsx, analytical e auto, "
    "conforme o código real abreviado do módulo "
    "simulation/adapters/solver_factory.py."
)
code([
    "class SolverFactory:",
    "    @staticmethod",
    "    def create(solver_type: str | None = None) -> SolverPort:",
    "        # argumento explícito prevalece sobre a variável de ambiente",
    "        backend = (solver_type or get_settings().solver_backend).lower()",
    "        if backend == SOLVER_AUTO:  # auto NAO degrada para o analitico",
    "            backend = SOLVER_FENICSX",
    "        if backend == SOLVER_FENICSX:",
    "            if not is_fenicsx_available():",
    "                raise RuntimeError(\"...FEniCSx/DOLFINx não instalado\")",
    "            return FEniCSxSolverAdapter()",
    "        if backend == SOLVER_ANALYTICAL:",
    "            return AnalyticalSolverAdapter()",
    "        raise ValueError(f\"Unknown solver backend: {backend!r}\")",
])
body(
    "No valor auto a fábrica resolve para o backend de elementos finitos e, se "
    "a pilha FEniCSx não estiver instalada, interrompe a criação com "
    "RuntimeError, em vez de devolver o adaptador analítico: a degradação "
    "silenciosa fazia um resultado analítico ocupar o lugar de um resultado de "
    "elementos finitos sem que quem o pediu soubesse. O adaptador analítico "
    "segue intercambiável sob a mesma porta, porém só por seleção declarada. O "
    "domínio e a camada de aplicação permaneceram agnósticos ao backend: a "
    "decisão é de configuração, e a indisponibilidade do backend escolhido é "
    "erro explícito, nunca substituição tácita."
)

subheading("Comunicação por eventos e contratos publicados")
body(
    "A comunicação entre contextos foi implementada com eventos de domínio "
    "segundo o padrão Observer: o EventBus permite a inscrição de manipuladores "
    "assíncronos por tipo de evento, com implementação em processo para o "
    "caminho síncrono e publicação via Redis para consumidores externos. Os "
    "contratos publicados — estruturas imutáveis definidas em módulo "
    "compartilhado — constituíram a linguagem publicada entre os contextos, e o "
    "módulo de bootstrap atuou como raiz de composição, único ponto autorizado a "
    "importar todos os contextos para registrar os manipuladores cruzados. A "
    "Tabela 1 relaciona, por contexto, os eventos de domínio e os contratos "
    "publicados."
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
    widths_cm=[2.8, 7.6, 5.6],
    aligns=["l", "l", "l"],
    font_pt=9,    nota=("Nota: UserNotificationContract é produzido por manipulador do núcleo "
          "compartilhado a partir de SimulationFailed e consumido pelo contexto "
          "User Management"),
)
body(
    "Um manipulador cross-context real conectou Simulation a Analytics: ao "
    "receber SimulationCompleted, o manipulador construído na raiz de composição "
    "traduz o evento para o contrato publicado e aciona o serviço de coleta de "
    "candidatos de treinamento do Analytics, sem importar código interno do "
    "contexto de origem, como mostra o trecho real abreviado do módulo "
    "shared/event_handlers.py."
)
code([
    "async def on_simulation_completed_register_training_candidate(",
    "    event: DomainEvent,",
    ") -> None:",
    "    if not isinstance(event, SimulationCompleted):",
    "        return",
    "    contract = SimulationCompletedContract(  # linguagem publicada",
    "        simulation_id=event.simulation_id,",
    "        elapsed_seconds=event.elapsed_seconds,",
    "        result_summary=event.result_summary,",
    "    )",
    "    # persiste a simulação como candidata a treinamento no Analytics",
    "    await training_collection_service.register_completed_simulation(",
    "        contract)",
])
body(
    "A Figura 3 ilustra esse fluxo de ponta a ponta: o evento "
    "SimulationCompleted, publicado no EventBus ao término da simulação, é "
    "traduzido para SimulationCompletedContract e persistido como candidato de "
    "treinamento no contexto Analytics, por meio da porta TrainingCandidatePort."
)
figure(os.path.join(RENDERS, "arquitetura_fluxo_eventos_simulation_completed.png"),
       13.5,
       "Fluxo de eventos entre contextos: SimulationCompleted publicado no "
       "EventBus, traduzido para o contrato publicado e persistido como "
       "candidato de treinamento no contexto Analytics")

subheading("Autonomia do contexto Analytics")
body(
    "No contexto Analytics, sete portas especificaram as capacidades analíticas "
    "sem qualquer referência ao solver principal: TrainingCandidatePort "
    "(persistência de candidatos de treinamento), MLModelPort (ciclo de vida "
    "dos modelos substitutos — treinamento, inferência e persistência), "
    "TrainingDataPort (acesso aos dados de treinamento), "
    "SensitivityAnalysisPort (análise de sensibilidade), ExplainabilityPort "
    "(explicabilidade), UncertaintyPort (quantificação de incerteza) e "
    "ModelRegistryPort (registro de modelos). O adaptador "
    "SklearnSurrogateAdapter implementou a MLModelPort com três famílias de "
    "regressores do scikit-learn — processo gaussiano, perceptron multicamadas "
    "e floresta aleatória —, serializando os artefatos treinados (estimadores, "
    "escalonadores e metadados) com joblib; os treinamentos foram rastreados no "
    "MLflow."
)
body(
    "A orquestração do pipeline de aprendizado de máquina foi implementada como "
    "código no Dagster: oito ativos organizados em quatro grupos — dados de "
    "treinamento, modelos substitutos, validação e análise —, cinco jobs (entre "
    "eles o pipeline completo, que percorre geração de dados, treinamento, "
    "análise de sensibilidade, otimização e validação), duas agendas (validação "
    "diária e retreinamento semanal) e dois sensores (chegada de novos dados "
    "MEF e degradação de qualidade de modelo), com gerenciadores de "
    "entrada/saída para HDF5 e MinIO e recursos injetáveis de banco de dados, "
    "solver e rastreador MLflow. A alimentação do Analytics ocorreu "
    "exclusivamente por eventos de domínio: ao término de cada simulação, o "
    "evento SimulationCompleted era traduzido para o contrato publicado e "
    "registrado como candidato de treinamento, sem importação de código do "
    "contexto Simulation."
)

subheading("Contextos Visualization e User Management")
body(
    "O contexto Visualization definiu as portas VTKExportPort e "
    "SnapshotStoragePort para a exportação de dados de visualização e o "
    "armazenamento de instantâneos, com quatro eventos de domínio "
    "(VisualizationRequested, VisualizationGenerated, VisualizationFailed e "
    "StreamingDataPrepared) cobrindo a preparação dos dados de streaming dos "
    "campos para o cliente tridimensional. O contexto User Management, "
    "subdomínio genérico, definiu as portas AuthPort e UserRepositoryPort e "
    "três eventos de domínio (UserRegistered, UserRoleAssigned e "
    "UserDeactivated); quatro adaptadores implementaram a autenticação e a "
    "persistência — integração com o Keycloak, validação local de JWT, chaves "
    "de interface programática e repositório de usuários em PostgreSQL. No "
    "adaptador Keycloak adotou-se o aprovisionamento just-in-time: na primeira "
    "requisição autenticada de um usuário do realm, a conta local é criada a "
    "partir das claims do token e o evento UserRegistered é emitido — "
    "materializando o serviço de host aberto do contexto, consumido pelos "
    "demais por meio de JWT/OIDC."
)

subheading("Frontend: rotas, contrato de dados e modos de execução")
body(
    "O frontend foi desenvolvido em Next.js 15 com React 19 e TypeScript, com "
    "renderização tridimensional em Three.js para os campos de pressão, "
    "deslocamento e tensão de von Mises. A interface foi organizada em 14 "
    "rotas, relacionadas na Tabela 2 com o propósito e a origem dos dados de "
    "cada uma."
)
table(
    "Rotas do frontend, propósito e origem dos dados",
    ["Rota", "Propósito", "Origem dos dados"],
    [
        ["/", "Abertura: campo de reservatório real em WebGL, apresentação do "
         "projeto e tour guiado", "Malha do campo servida com a aplicação"],
        ["/info", "Dossiê técnico: capítulos, explorador dos caminhos de "
         "cálculo e referências", "Conteúdo versionado com a aplicação"],
        ["/dashboard", "Visão geral: totais, simulações recentes e status",
         "GET /simulations e /health"],
        ["/simulations", "Listagem e status das simulações",
         "API mesclada ao armazenamento local"],
        ["/simulations/new", "Criação de simulação (redireciona ao solver)",
         "—"],
        ["/simulations/{id}",
         "Bancada de pós-processamento: viewer 3D, sondas e linha do tempo",
         "Malha local ou GET .../{id}/mesh"],
        ["/solver", "Configuração e execução MEF com progresso em tempo real",
         "POST /solver/run + WebSocket"],
        ["/surrogate", "Métricas e predição interativa dos substitutos",
         "GET /surrogate e /surrogate/predict"],
        ["/analytics", "Catálogo dos substitutos e sensibilidade do conjunto de treinamento",
         "GET /surrogate-models"],
        ["/sensitivity", "Índices de Sobol (S1/ST) e gráficos tornado",
         "GET /sensitivity"],
        ["/optimization", "Frente de Pareto e convergência da otimização",
         "GET /optimization"],
        ["/timeseries", "Séries temporais de sondas, ajustes e previsão",
         "GET /timeseries/{id}"],
        ["/experiments", "Índice de experimentos rastreados (MLflow)",
         "API do MLflow via backend"],
        ["/settings", "Endereços da API/WebSocket e padrões da interface",
         "Estado local do navegador"],
    ],
    widths_cm=[3.1, 7.1, 5.8],
    aligns=["l", "l", "l"],
    font_pt=9,    nota=("Nota: caminhos de dados abreviados — o prefixo comum /api/v1 foi "
          "omitido"),
)
body(
    "Toda a visualização consumiu um único contrato de dados, o MeshPayload, "
    "transcrito a seguir de forma abreviada do módulo lib/mesh-store.ts — a "
    "declaração completa acrescenta os campos opcionais element_type, elements, "
    "node_indices e analytical_frames —, de modo que o visualizador "
    "tridimensional independa do backend que produziu o resultado."
)
code([
    "interface MeshPayload {",
    "  vertices: number[];                  // coordenadas x, y, z achatadas",
    "  cells: number[];                     // conectividade (formato VTK)",
    "  edges?: number[];                    // arestas para o modo wireframe",
    "  time_steps: number[];                // instantes físicos de cada passo",
    "  fields: Record<string, number[][]>;  // campo -> [passo][vértice]",
    "}",
])
body(
    "Três modos de execução foram implementados, declarados pelo usuário na "
    "barra de status: o "
    "modo local, que consome a API em http://localhost:8000 com o worker "
    "FEniCSx em Docker e tempo-limite de dois segundos no health check; o modo "
    "túnel, que consome a URL Hypertext Transfer Protocol [HTTP] do ngrok "
    "definida em variável de ambiente, com três segundos; e o modo nuvem, no "
    "qual as rotas de API do próprio Next.js respondem e o solver analítico de "
    "Terzaghi, reimplementado em TypeScript, é avaliado no servidor de "
    "aplicação, em manipulador de rota Node.js da mesma origem, cabendo ao "
    "navegador apenas pedir o cálculo e desenhar os campos devolvidos. A "
    "seleção no arranque é deliberadamente assimétrica: o cliente parte do "
    "modo nuvem e só sonda um serviço externo quando o usuário já o havia "
    "escolhido, porque uma instalação pública não deve, em silêncio, preferir "
    "o localhost de quem a acessa. Quando a sondagem do modo escolhido falha, "
    "a aplicação recua para o modo nuvem, mas publica a recusa com o motivo e "
    "não sobrescreve a preferência salva — a troca é anunciada, e não tácita. "
    "A latência do health check bem-sucedido e o "
    "rótulo do solver ativo são exibidos na barra de status."
)
body(
    "O visualizador tridimensional foi construído sobre o React Three Fiber, "
    "com mapa de cores científico Turbo, planos de corte por eixo com "
    "atualização interativa, modo raio-X, controle orbital de câmera, linha do "
    "tempo com navegação por passo e linha de sondas com gráficos por passo de "
    "tempo. O progresso das simulações é transmitido em tempo real por "
    "WebSocket e por sondagem do endpoint de status. A Figura 4 apresenta o "
    "diagrama de sequência da execução de uma simulação, do envio pelo frontend "
    "ao retorno do progresso pelo WebSocket."
)
figure(os.path.join(RENDERS, "arquitetura_sequencia_simulacao.png"), 11.0,
       "Diagrama de sequência da execução de uma simulação: frontend, API, "
       "broker Redis, worker FEniCSx e retorno do progresso por WebSocket")

subheading("Infraestrutura, integração contínua e observabilidade")
body(
    "O ambiente de execução foi containerizado com Docker Compose, orquestrando "
    "21 serviços — de aplicação, dados, identidade, operações de aprendizado "
    "de máquina [MLOps], observabilidade e publicação — agrupados na Tabela 3. "
    "Para produção, foram produzidos "
    "manifests Kubernetes, um chart Helm parametrizado — com políticas de rede, "
    "sondas de saúde e escalonamento automático — e módulos Terraform para "
    "provisionamento de nuvem."
)
table(
    "Serviços do ambiente Docker Compose, por grupo funcional",
    ["Grupo", "Serviços", "Função"],
    [
        ["Aplicação (4)", "backend, worker, frontend, streamlit",
         "API FastAPI, worker Celery com FEniCSx, interface Next.js e painel "
         "auxiliar"],
        ["Dados (5)", "postgres, redis, minio, keycloak-db, dagster-postgres",
         "Metadados, broker e cache, objetos (malhas e resultados) e bancos "
         "dedicados"],
        ["Identidade (1)", "keycloak", "OAuth2/OIDC e papéis"],
        ["MLOps (3)", "mlflow, dagster-webserver, dagster-daemon",
         "Rastreamento de experimentos e orquestração do pipeline"],
        ["Observabilidade (7)",
         "grafana, prometheus, loki, tempo, otel-collector, node-exporter, "
         "cadvisor",
         "Métricas, logs, traces, coleta de telemetria e painéis"],
        ["Publicação (1)", "ngrok", "Túnel HTTP do modo túnel"],
    ],
    widths_cm=[3.4, 6.4, 6.2],
    aligns=["l", "l", "l"],
    font_pt=9,)
body(
    "O pipeline de integração e entrega contínuas [CI/CD] no GitHub Actions "
    "compreendeu dez verificações independentes, relacionadas na Tabela 4, "
    "cobrindo qualidade de código, testes, segurança e conformidade de "
    "licenças."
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
         "Vulnerabilidades da imagem de container"],
        ["Snyk Dependency Scan", "Snyk",
         "Vulnerabilidades de dependências Python e Node"],
        ["CodeQL Analysis", "CodeQL",
         "Análise estática de segurança do código"],
        ["License Compliance", "pip-licenses e license-checker",
         "Conformidade de licenças das dependências"],
        ["Scientific Verification", "DOLFINx v0.9.0 em contêiner",
         "Correção física do solver: convergência, resíduo e sinal dos campos"],
    ],
    widths_cm=[4.6, 4.6, 6.8],
    aligns=["l", "l", "l"],
    font_pt=9,)
body(
    "A observabilidade seguiu a pilha da Grafana: métricas no Prometheus, logs "
    "estruturados no Loki e traces distribuídos no Tempo, alimentados por "
    "instrumentação OpenTelemetry na API e no worker e agregados por um "
    "coletor central, com painéis unificados no Grafana. A propagação do "
    "contexto de rastreamento da API ao worker foi implementada com o "
    "CeleryInstrumentor aplicado nos dois lados do broker: no processo da API, "
    "o instrumentador envolve o despacho de tarefas e injeta o cabeçalho "
    "traceparent na mensagem; no worker, extrai o cabeçalho e abre o span da "
    "tarefa como filho do span produtor. Quando o pacote de instrumentação não "
    "está presente — caso da imagem da API —, um gancho leve registrado no "
    "sinal before_task_publish injeta o mesmo cabeçalho, como mostra o trecho "
    "real abreviado do módulo shared/telemetry.py."
)
code([
    "def instrument_celery() -> bool:",
    "    try:",
    "        from opentelemetry.instrumentation.celery import (",
    "            CeleryInstrumentor)",
    "    except ImportError:  # imagem da API não embarca o pacote:",
    "        # gancho before_task_publish injeta apenas o traceparent",
    "        return _register_producer_propagation_fallback()",
    "    instrumentor = CeleryInstrumentor()",
    "    if not instrumentor.is_instrumented_by_opentelemetry:",
    "        instrumentor.instrument()  # produtor e consumidor",
    "    return True",
])
body(
    "A autenticação e a autorização foram delegadas ao Keycloak (OAuth2/OIDC), "
    "com controle de acesso baseado em papéis [RBAC] em três níveis: Admin, "
    "Engineer e Viewer."
)

subheading("Procedimentos de validação")
body(
    "A validação foi conduzida em duas dimensões. Na dimensão funcional, o "
    "solver de elementos finitos foi confrontado com as três soluções analíticas "
    "clássicas da poroelasticidade — a consolidação unidimensional de Terzaghi "
    "(1943), o problema bidimensional de Mandel (1953) e a esfera drenada de "
    "Cryer (1963) — utilizando as propriedades do arenito de Berea e estudos de "
    "convergência de malha, com critério de aceitação de erro L2 relativo "
    "inferior a 2% na malha mais fina de cada caso. Nos casos acoplados de "
    "Mandel e Cryer verificou-se, adicionalmente, a captura do efeito "
    "Mandel-Cryer — a elevação não monotônica da pressão de poro acima do valor "
    "inicial (Cryer, 1963). Na dimensão arquitetural foram executadas cinco "
    "verificações, todas sobre o estado do repositório em 9 de julho de 2026: "
    "execução da suíte completa de testes em container "
    "python:3.12-slim sem FEniCSx, PostgreSQL, Redis ou MinIO, com medição de "
    "cobertura por módulo; teste automatizado da seleção de backend "
    "exclusivamente pela variável APP_SOLVER_BACKEND; varredura de importações "
    "cruzadas entre os quatro contextos e de importações de adaptadores pelas "
    "camadas de domínio; execução da matriz de autorização com tokens reais "
    "emitidos pelo Keycloak para os três papéis; e consulta à API do Grafana "
    "Tempo para comprovar a propagação do contexto de rastreamento da API ao "
    "worker. A infraestrutura declarativa foi validada estaticamente com helm "
    "lint e renderização integral do chart, kubeconform para os manifests e "
    "terraform validate para os módulos de nuvem."
)

# ---------------------------------------------------------------------------
# 9. Resultados e Discussao
# ---------------------------------------------------------------------------
heading("Resultados e Discussão")

subheading("Validação numérica e custo computacional do solver MEF")
body(
    "O critério de erro L2 relativo inferior a 2% foi atendido nos três "
    "benchmarks, como resume a Tabela 5, que relaciona também os graus de "
    "liberdade [GDL] e o tempo de parede de cada execução. No caso de Terzaghi, "
    "o erro agregado em quatro tempos adimensionais variou de 0,67% na malha "
    "mais grossa a 0,48% na malha [1,1,32]; no caso de Mandel, o erro agregado "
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
        ["Terzaghi (1D) — perfis de pressão", "[1,1,4]", "–", "9,67", "0,67"],
        ["", "[1,1,8]", "–", "2,94", "0,40"],
        ["", "[1,1,16]", "–", "4,25", "0,43"],
        ["", "[1,1,32]", "–", "6,27", "0,48"],
        ["Mandel (2D) — perfis de pressão", "[16,1,4]", "2.843", "12,74",
         "0,43"],
        ["", "[32,1,6]", "8.067", "38,58", "0,39"],
        ["", "[48,1,8]", "15.723", "45,69", "0,39"],
        ["Cryer (3D) — curva de pressão central", "h=R/4", "1.829", "17,19",
         "3,44"],
        ["", "h=R/6", "4.116", "27,06", "2,08"],
        ["", "h=R/8", "8.463", "54,32", "0,98"],
        ["Cryer (3D) — perfis radiais", "h=R/4", "1.829", "17,19", "4,44"],
        ["", "h=R/6", "4.116", "27,06", "1,97"],
        ["", "h=R/8", "8.463", "54,32", "1,13"],
    ],
    widths_cm=[6.4, 2.6, 2.2, 2.4, 2.4],
    aligns=["l", "c", "r", "r", "r"],
    nota=("Nota: erros agregados como média sobre os tempos-alvo de cada caso; "
          "critério de aceitação avaliado na malha mais fina (material: arenito "
          "de Berea); tempos de parede medidos em máquina única, incluindo "
          "todos os passos de tempo de cada execução; artefatos produzidos em 9 "
          "de julho de 2026 — ver a procedência nas limitações"),
)
body(
    "A Figura 5 apresenta os perfis de pressão de poro normalizada do benchmark "
    "de Terzaghi em quatro tempos adimensionais, obtidos na malha mais fina: as "
    "curvas do solver sobrepõem-se visualmente à solução analítica em toda a "
    "coluna, do transiente inicial ao regime de dissipação."
)
figure(os.path.join(RENDERS, "terzaghi_perfis_pressao_fem_analitico.png"), 9.0,
       "Perfis de pressão de poro normalizada do benchmark de Terzaghi em "
       "quatro tempos adimensionais: solução analítica (linhas) e solver MEF "
       "(marcadores), malha [1,1,32]")
body(
    "Nos casos acoplados, o solver capturou o efeito Mandel-Cryer. No problema "
    "de Mandel (Figura 6), o pico analítico de pressão central normalizada para "
    "o arenito de Berea vale 1,034 e o solver obteve 1,033 na malha mais fina; "
    "no problema de Cryer (Figura 7), o pico analítico vale 1,122 e o solver "
    "obteve 1,134, com convergência monotônica do pico (1,178; 1,151; 1,134) ao "
    "longo do refinamento. A captura desse efeito é relevante do ponto de vista "
    "arquitetural porque exige o acoplamento monolítico completo entre a "
    "mecânica e o fluxo — precisamente o cenário de alto custo computacional "
    "que justifica a coexistência de backends de resolução na plataforma."
)
figure(os.path.join(RENDERS, "mandel_pico_mandel_cryer_fem_analitico.png"), 9.0,
       "Efeito Mandel-Cryer no benchmark de Mandel: pressão central "
       "normalizada pelo solver MEF (marcadores) sobre a solução analítica "
       "(linha), malha [48,1,8]")
figure(os.path.join(RENDERS, "cryer_pico_mandel_cryer_fem_analitico.png"), 9.0,
       "Efeito Mandel-Cryer no benchmark de Cryer: pressão central da esfera "
       "normalizada pelo solver MEF (marcadores) sobre a solução analítica "
       "(linha), malha h=R/8")
body(
    "Os estudos de convergência de malha dos três benchmarks são apresentados "
    "nas Figuras 8, 9 e 10. Em Terzaghi (Figura 8), o erro agregado estabiliza "
    "entre 0,40% e 0,48% já a partir da segunda malha — patamar em que o "
    "refinamento espacial deixa de controlar o erro total. Em Mandel (Figura "
    "9), o erro agregado cai de 0,43% para 0,39% entre 2.843 e 15.723 GDL, "
    "sempre abaixo do critério. Em Cryer (Figura 10), as duas métricas — curva "
    "de pressão central e perfis radiais agregados — caem de 3,44% e 4,44% na "
    "malha h=R/4 para 0,98% e 1,13% em h=R/8, cruzando o critério de 2% entre "
    "as malhas intermediária e fina."
)
figure(os.path.join(RENDERS, "terzaghi_convergencia_malha_loglog.png"), 8.2,
       "Convergência de malha do benchmark de Terzaghi: erro L2 relativo "
       "agregado em função do tamanho característico do elemento, com o "
       "critério de aceitação de 2%")
figure(os.path.join(RENDERS, "mandel_convergencia_malha_loglog.png"), 8.2,
       "Convergência de malha do benchmark de Mandel: erro L2 relativo "
       "agregado em função do tamanho característico do elemento, com o "
       "critério de aceitação de 2%")
figure(os.path.join(RENDERS, "cryer_convergencia_malha_loglog.png"), 8.2,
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
    "processo) custou 11,98 s por amostra — a ordem de grandeza que motiva a "
    "coexistência de backends de resolução com respostas em tempo real."
)

subheading("Intercambiabilidade de solvers em tempo de execução")
body(
    "A troca de backend sem modificação de código foi demonstrada por teste "
    "automatizado dedicado à seleção por ambiente. Com APP_SOLVER_BACKEND igual "
    "a analytical, a SolverFactory devolve um AnalyticalSolverAdapter; com o "
    "valor auto, devolve o adaptador MEF quando a pilha FEniCSx está instalada "
    "e levanta RuntimeError quando não está, sem substituí-lo pelo analítico; "
    "valores desconhecidos produzem erro explícito; um argumento explícito "
    "prevalece sobre o ambiente; e duas "
    "chamadas consecutivas com valores distintos da variável devolvem "
    "adaptadores distintos — exatamente a troca em tempo de execução exigida "
    "pelo critério do projeto. Em todas as variações, o objeto devolvido "
    "satisfaz o contrato SolverPort e nenhuma linha do domínio ou da camada de "
    "aplicação é alterada, evidenciando que a decisão de backend é uma "
    "preocupação exclusivamente de configuração."
)

subheading("Independência dos contextos e testes sem FEniCSx")
body(
    "A varredura de fronteiras confirmou a regra de dependência da arquitetura: "
    "nenhuma importação cruzada foi encontrada entre os pacotes dos quatro "
    "contextos (zero ocorrências nas doze direções verificadas, registradas em "
    "resultados/arquitetura/evidencia-fronteiras.txt) e nenhuma camada de "
    "domínio importa adaptadores. Na medição de 9 de julho de 2026, a suíte "
    "completa executou em "
    "container python:3.12-slim, sem FEniCSx e sem serviços externos: 313 testes "
    "aprovados, 59 ignorados automaticamente por marcadores de dependência "
    "(fenicsx, containers, hypothesis, integration, e2e), seis falhas esperadas "
    "e duas aprovações inesperadas, em 68,4 segundos, sem nenhuma falha real "
    "(resultados/arquitetura/cobertura-testes.txt). A seleção por marcadores "
    "foi igualmente verificada por coleta a seco: dos 378 testes coletados na "
    "suíte completa, 349 permanecem com a exclusão do marcador fenicsx e 299 "
    "com a exclusão de todos os marcadores de dependência externa — os dois "
    "desfechos que excedem a coleta correspondem aos dois módulos de testes de "
    "propriedade ignorados integralmente na importação, contados na execução, "
    "mas sem itens enumerados a seco."
)
body(
    "A cobertura global de 29,6% concentra-se, "
    "por construção, no núcleo do sistema: os módulos de contratos publicados, "
    "de CQRS, de eventos e de portas do domínio alcançaram 100% de cobertura, o "
    "agregado Simulation 94,7%, a fábrica de solvers 95,8% e o Event Store "
    "85,6%, enquanto os adaptadores que exigem serviços externos (tarefas "
    "Celery, MinIO, WebSocket e telemetria) permaneceram em 0% nesse ambiente, "
    "cobertos apenas pelos testes de integração. A Tabela 6 detalha a cobertura "
    "dos módulos-núcleo dessa execução."
)
table(
    "Cobertura de testes dos módulos-núcleo na execução em container "
    "python:3.12-slim, sem FEniCSx e sem infraestrutura externa",
    ["Módulo", "Papel arquitetural", "Cobertura (%)"],
    [
        ["shared/contracts.py", "Linguagem publicada entre contextos", "100,0"],
        ["shared/cqrs.py", "Modelo de leitura CQRS", "100,0"],
        ["simulation/domain/events.py", "Eventos de domínio", "100,0"],
        ["simulation/domain/ports.py", "Portas hexagonais", "100,0"],
        ["simulation/adapters/solver_factory.py", "Factory/Strategy do solver",
         "95,8"],
        ["simulation/domain/entities.py", "Agregado Simulation", "94,7"],
        ["simulation/adapters/analytical_solver.py", "Solver analítico de "
         "Terzaghi", "88,3"],
        ["shared/event_store.py", "Event Store (concorrência otimista)",
         "85,6"],
        ["shared/events.py", "Base DomainEvent compartilhada", "84,2"],
        ["shared/bootstrap.py", "Raiz de composição (wiring cross-context)",
         "82,1"],
        ["shared/event_bus.py", "EventBus em processo e caminho Redis",
         "70,1"],
        ["shared/event_handlers.py", "Manipuladores cross-context", "68,6"],
        ["Total (8.133 comandos)", "—", "29,6"],
    ],
    widths_cm=[7.8, 5.8, 2.4],
    aligns=["l", "l", "r"],
    font_pt=10,
    keep_together=True,
    nota=("Nota: valores de resultados/arquitetura/cobertura-testes.txt "
          "(coverage.py, source=src); módulos sob backend/src"),
)

subheading("Pipeline CI/CD e infraestrutura como código")
body(
    "O pipeline de integração contínua foi exercitado nas execuções "
    "29035060868 e 29062760974 do GitHub Actions, ambas concluídas com "
    "sucesso e registradas em resultados/arquitetura/evidencia-ci.txt: sete "
    "das nove verificações então existentes na Tabela 4 executaram — lint, "
    "tipagem estática, "
    "testes em duas versões de Python, testes de frontend, varreduras Trivy e "
    "Snyk e conformidade de licenças —, enquanto a publicação de cobertura na "
    "revisão e a análise CodeQL foram ignoradas por condição de gatilho, por "
    "executarem, respectivamente, apenas em pull requests e em repositório "
    "público. A "
    "infraestrutura declarativa também foi validada, e sem cluster ativo: o "
    "helm lint (Helm 3.16.2) passou com os valores padrão e os de produção, e "
    "o chart foi renderizado por inteiro pelo helm template; o kubeconform "
    "validou os 47 recursos declarados em 23 arquivos de manifests, dos quais "
    "três ServiceMonitor só foram reconhecidos na passada com o catálogo de "
    "definições de recursos customizados; e o terraform validate (Terraform "
    "1.9.8) confirmou os módulos de nuvem com o provedor da Amazon Web "
    "Services [AWS] 5.100.0 e o módulo de VPC 5.21.0. O caminho de produção — "
    "imagem, orquestração e provisionamento — é, portanto, verificável de "
    "ponta a ponta."
)
body(
    "Em setembro de 2026 o pipeline recebeu uma décima verificação, dedicada à "
    "correção física. O fluxo Scientific verification executa o solver dentro "
    "do contêiner oficial dolfinx/dolfinx:v0.9.0, a cada requisição de "
    "integração e a cada publicação na ramificação principal, e exige, em "
    "quatro casos — tet10 e hex27, com 12 e com 24 divisões verticais, em 100 "
    "e em 400 passos —, resíduo relativo inferior a 10⁻⁸, erro L2 relativo "
    "inferior a 1,5% frente à solução em série nas três variáveis de saída, "
    "redução monotônica sob refinamento e, o critério decisivo, poropressão "
    "positiva sob compressão sem casamento de sinal — defeito que a validação "
    "anterior mascarava ao inverter o sinal antes de calcular o erro. Na "
    "execução 34251780818, de 8 de setembro de 2026, os quatro casos passaram, "
    "com erros entre 0,015% e 0,087% e resíduos da ordem de 10⁻¹⁴; a saída do "
    "job e o artefato fem-verification.json por ele publicado foram arquivados "
    "em resultados/arquitetura/evidencia-verificacao-cientifica.txt e "
    "resultados/arquitetura/fem-verification.json."
)

subheading("Observabilidade e segurança")
body(
    "O rastreamento distribuído foi comprovado com uma requisição real "
    "autenticada com token do papel Engineer: o envio de POST "
    "/api/v1/solver/run disparou uma simulação MEF de 50 passos em malha "
    "tetraédrica de 216 vértices, e o trace resultante (identificador "
    "e0c5b352baebc624ac5649c2589cd8af) reuniu dois spans de serviços distintos, "
    "vinculados pelo mesmo identificador de mensagem do broker. O span raiz, "
    "emitido pela API no despacho da tarefa Celery, durou 2,87 ms; o span "
    "filho, emitido pelo worker FEniCSx com referência explícita ao span da "
    "API, iniciou 9,93 ms após a raiz e durou 3.825,17 ms, com estado final de "
    "sucesso. A duração total do trace (3,84 s) coincidiu com o tempo de "
    "solução reportado pela aplicação (3,8 s) e o instante inicial coincidiu "
    "com o da requisição — o custo do despacho pela fila correspondeu, "
    "portanto, a menos de 0,1% do tempo de resolução. A Figura 11 apresenta "
    "esse trace na interface do Grafana Tempo."
)
figure(os.path.join(ASSETS, "se-11-tempo-trace-recorte.png"), 14.0,
       "Trace distribuído da requisição POST /api/v1/solver/run no Grafana "
       "Tempo (recorte do painel do trace; interface em inglês): trace de "
       "3,84 s reunindo o span raiz da API (2,87 ms) e o span filho do worker "
       "FEniCSx (3,83 s), com o identificador do trace e a contagem de dois "
       "serviços")
body(
    "As métricas de aplicação também foram exercitadas com tráfego real "
    "autenticado: o painel de desempenho da API provisionado no Grafana "
    "exibiu, a partir do Prometheus, a taxa de requisições por "
    "endpoint — com pico de 0,217 requisições por segundo —, os percentis de "
    "latência p50, p90 e p99, os tamanhos de payload e as conexões WebSocket "
    "ativas, sem nenhum erro de servidor registrado na janela de observação. A "
    "Figura 12 recorta os três quadros que sustentam essas leituras."
)
figure(os.path.join(ASSETS, "se-12-grafana-api-recorte.png"), 12.5,
       "Recorte do painel de desempenho da API no Grafana (interface em "
       "inglês), alimentado pelo Prometheus com tráfego real: taxa total de "
       "requisições (0,217 req/s), taxa de erros 5xx sem nenhuma amostra e "
       "percentis de latência p50, p90 e p99 com as médias e os máximos da "
       "janela")
body(
    "A matriz de autorização, executada com tokens reais emitidos pelo Keycloak "
    "para os três papéis, confirmou o RBAC nas rotas avaliadas, como mostra a "
    "Tabela 7: requisições sem token receberam o código 401 em todos os "
    "endpoints; o papel Viewer obteve 200 nas leituras e 403 em todas as "
    "operações de escrita; o papel Engineer executou simulações, criações e "
    "exclusões, mas recebeu 403 na rota administrativa de usuários, exclusiva do "
    "papel Admin, que obteve acesso integral."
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

subheading("Plataforma em operação")
body(
    "O fluxo completo de uso foi exercitado pela interface, cujos textos são "
    "apresentados em inglês; as Figuras 13 a 17 registram a plataforma na "
    "versão final de setembro de 2026, sobre a qual foram "
    "colhidas as evidências desta seção. A configuração de "
    "uma simulação (Figura 13) parte de um catálogo de catorze modelos "
    "pré-configurados, cada um com procedência e licença declaradas no próprio "
    "artefato: dez reservatórios, cinco deles — Groningen, Norne, Volve, "
    "Namorado (UNISIM-I) e Johansen — com geometria estrutural real "
    "reconstruída de conjuntos de dados abertos, e quatro formações regionais "
    "do atlas de armazenamento de dióxido de carbono do NPD/SODIR, de "
    "geometria regional igualmente real, que não equivalem a modelos completos "
    "de campo produtor. O material e o fluido são parametrizados a partir do "
    "modelo escolhido."
)
figure(os.path.join(ASSETS, "se-18-solver-catalogo.png"), 13.5,
       "Catálogo de reservatórios na tela de configuração de simulação "
       "(interface em inglês): contador dos catorze modelos e quatro cartões em "
       "vista, com procedência indicada por rótulo — OPEN DATA para geometria "
       "de dados abertos e MANUAL para o bloco do usuário —, e Groningen "
       "selecionado")
body(
    "A oferta de tipos de elemento finito depende do modo de cálculo "
    "selecionado, e a interface declara essa restrição em vez de a silenciar "
    "(Figura 14): com o serviço externo de elementos finitos em uso, apenas "
    "Tet10 (P2) e Hex27 (Q2) permanecem selecionáveis — Tet4 e Hex8 aparecem "
    "desabilitados com o motivo, porque o backend recusa os pares de baixa "
    "ordem —, ao passo que no modo analítico hospedado os quatro tipos seguem "
    "disponíveis e determinam apenas a conectividade de exibição, já que todos "
    "resolvem as mesmas equações unidimensionais. A execução conduzida nesse "
    "modo externo — bloco de 1 × 1 × 10 m, elemento Tet10, 100 passos de tempo "
    "e tolerância de 10⁻⁶ — foi resolvida pelo worker FEniCSx em contêiner, "
    "com os 100 passos concluídos em 59,5 s e cento e um quadros entregues ao "
    "visualizador."
)
figure(os.path.join(ASSETS, "se-14-solver-elemento-fem.png"), 13.5,
       "Configuração de uma execução MEF com o serviço externo de elementos "
       "finitos ativo (interface em inglês): o tipo Hex8 aparece desabilitado "
       "com o motivo — não disponível no serviço MEF —, ao lado do Hex27 "
       "selecionável, seguido dos parâmetros do solver e da estimativa de "
       "carga da execução")
body(
    "A Figura 15 apresenta o visualizador tridimensional com a geometria "
    "estrutural real do reservatório de Groningen — malha de exibição com "
    "19.560 elementos, arestas visíveis —, o campo de pressão de poro, que o "
    "resultado abre por padrão porque o deslocamento se concentra na resposta "
    "não drenada do primeiro passo e é a pressão que exibe a consolidação, e o "
    "histórico por sonda dos campos de deslocamento, pressão e tensão de von "
    "Mises. Os campos vieram da rota analítica hospedada, que resolve a "
    "consolidação confinada unidimensional coluna a coluna sobre a grade real "
    "e entrega os 101 quadros da execução; o cabeçalho declara essa origem, de "
    "modo que um resultado unidimensional nunca se apresente como resultado de "
    "elementos finitos."
)
figure(os.path.join(ASSETS, "se-21-viewer-groningen.png"), 14.0,
       "Visualizador 3D com a geometria estrutural real do reservatório de "
       "Groningen no último dos 101 quadros de uma execução hospedada "
       "(interface em inglês): campo de pressão de poro com arestas da malha e "
       "histórico por sonda; o cabeçalho identifica a execução como solução "
       "analítica de Terzaghi, com elemento TET10 e hora em formato de 24 horas")
body(
    "A operação do pipeline de MLOps também foi exercitada: a Figura 16 "
    "apresenta o grafo de ativos do job de pipeline completo (full_ml_pipeline) "
    "no Dagster, cujos quatro grupos — dados de treinamento, modelos "
    "substitutos, validação e análise — reúnem os oito ativos descritos na "
    "Metodologia."
)
figure(os.path.join(ASSETS, "se-16-dagster-job-recorte.png"), 13.5,
       "Grafo de ativos do job full_ml_pipeline no Dagster (recorte do grafo; "
       "interface em inglês), com os quatro grupos recolhidos e o número de "
       "ativos de cada um — training_data (2), surrogate_models (3), "
       "validation (1) e analysis (2) —, que somam os oito ativos do pipeline "
       "completo")
body(
    "A Figura 17 registra a política de execução da entrega publicada. O modo "
    "de cálculo é declarado pelo usuário na barra de status — solver analítico "
    "hospedado, API externa de elementos finitos ou a mesma API através de "
    "túnel — e a rota técnica correspondente é exibida em texto: no modo "
    "hospedado ela vai da aplicação ao servidor hospedado e deste ao solver "
    "analítico de Terzaghi, ou seja, a consolidação confinada é avaliada no "
    "servidor de aplicação, e não no navegador. As duas camadas seguem "
    "políticas deliberadas e complementares: no "
    "backend não há substituição alguma — elementos finitos indisponíveis "
    "devolvem erro e o método analítico só executa por seleção declarada; no "
    "frontend, o modo é escolha do usuário, e quando o serviço escolhido não "
    "responde a aplicação recua para o modo hospedado anunciando a recusa e "
    "preservando a preferência salva, em vez de trocar o motor de resolução em "
    "silêncio. É essa honestidade de rótulo que evidencia, na entrega final, a "
    "intercambiabilidade projetada no domínio."
)
figure(os.path.join(ASSETS, "se-20-modo-calculo.png"), 11.0,
       "Seleção declarada do modo de cálculo na barra de status da versão "
       "publicada (interface em inglês): o modo hospedado ativo, as três "
       "opções oferecidas e a rota técnica, que mostra o solver analítico de "
       "Terzaghi sendo avaliado no servidor da aplicação")

subheading("Discussão")
body(
    "Os resultados corroboram a proposição central do padrão de portas e "
    "adaptadores, tal como documentado por Vernon (2013): o teste decisivo de "
    "uma arquitetura hexagonal é a capacidade de "
    "exercitar o núcleo sem os dispositivos reais, o que aqui se verificou "
    "literalmente — a suíte executou sem o solver, sem banco de dados e sem "
    "broker, e a cobertura concentrou-se nos módulos de domínio. A decomposição "
    "em contextos delimitados comportou-se como previsto por Evans (2003): um "
    "núcleo compartilhado mínimo, restrito a eventos, contratos e objetos de "
    "valor, foi suficiente para integrar os contextos sem dependências diretas "
    "de código, e os padrões estratégicos de integração descritos por Vernon "
    "(2013) — linguagem publicada, conformista, camada anticorrupção e serviço "
    "de host aberto — mostraram-se mapeáveis um a um para decisões concretas de "
    "implementação. O contraste com a prática corrente da computação científica "
    "é direto: nos códigos organizados em torno da biblioteca de elementos "
    "finitos, modelo físico, discretização e orquestração convivem no mesmo "
    "módulo (Logg et al., 2012) — aqui, a troca do motor numérico implicou "
    "um adaptador."
)
body(
    "O custo do desacoplamento, contudo, não é nulo e pôde ser dimensionado. Em "
    "artefatos, a arquitetura exigiu elementos adicionais — portas, contratos, "
    "fábricas e raiz de composição — que elevam a curva de aprendizado; em "
    "qualidade, deslocou parte da garantia para testes de integração mais "
    "caros, já que os adaptadores de infraestrutura permanecem fora do alcance "
    "dos testes unitários (0% de cobertura no ambiente mínimo); em desempenho, "
    "o custo observado do desacoplamento pela fila de tarefas — 2,87 ms de "
    "despacho contra 3.825,17 ms de resolução no trace coletado — mostrou-se "
    "desprezível frente ao trabalho numérico. Esse custo foi compensado pela "
    "extensibilidade demonstrada: a incorporação de um operador neural de "
    "Fourier (Li et al., 2021) como terceiro backend de resolução, decisão já "
    "registrada nos ADR do projeto, requer apenas um novo adaptador da "
    "SolverPort — exatamente como o AnalyticalSolverAdapter foi acomodado sem "
    "alteração do domínio e como o modo nuvem do frontend reproduziu o mesmo "
    "princípio na apresentação."
)
body(
    "As limitações e ameaças à validade devem ser explicitadas. Por se tratar "
    "de estudo de caso único (Gil, 2002), a generalização dos resultados a "
    "outros domínios de simulação exige cautela; as métricas de desempenho "
    "foram medidas em máquina única, sem repetições estatísticas, e valem como "
    "ordem de grandeza; a instrumentação de rastreamento cobre apenas o caminho "
    "da fila de tarefas, sem spans HTTP da API; a cobertura global de testes "
    "permanece concentrada no núcleo; e o contexto User Management adotou "
    "arquitetura simplificada, adequada ao seu caráter genérico, mas não "
    "representativa do padrão hexagonal completo. Cabe registrar, ainda, a "
    "procedência dos artefatos numéricos: as três baterias de benchmark foram "
    "produzidas em 9 de julho de 2026 e não foram reexecutadas após a correção "
    "do sinal da tração de Neumann, de setembro de 2026. A correção não altera "
    "os erros aqui reportados — os casos de Mandel e de Cryer definem o próprio "
    "termo de Neumann e não empregam o da classe base, e no caso de Terzaghi a "
    "linearidade do problema cancela a inversão simultânea do campo calculado e "
    "da comparação —, mas a reexecução sob o código corrigido não foi feita."
)
body(
    "Duas divergências em relação ao projeto de pesquisa devem ser "
    "registradas. Os testes de integração com Testcontainers executam apenas "
    "no ambiente local, com skip automático quando o daemon Docker está "
    "ausente; no pipeline de integração contínua, os mesmos cenários utilizam "
    "os service containers do GitHub Actions, e não o Testcontainers. O deploy "
    "automatizado previsto existe como workflows cd-staging e cd-production, "
    "porém nunca foi exercitado contra um ambiente de nuvem real, por ausência "
    "de credenciais; a evidência de implantação restringe-se, portanto, à "
    "validação estática local com helm lint, kubeconform e terraform validate, "
    "conforme reportado na seção de pipeline e infraestrutura."
)

# ---------------------------------------------------------------------------
# 10. Conclusao
# ---------------------------------------------------------------------------
heading("Conclusão")
body(
    "Este trabalho projetou, implementou e avaliou a arquitetura hexagonal da "
    "plataforma Poro3D. Os critérios mensuráveis definidos no projeto de "
    "pesquisa foram atendidos. A plataforma contém quatro contextos delimitados "
    "funcionais, sem dependências cruzadas de código. Os adaptadores "
    "FEniCSxSolverAdapter e AnalyticalSolverAdapter implementam a mesma porta de "
    "domínio e são alternáveis em tempo de execução por configuração, sem "
    "alteração do núcleo. O contexto Analytics opera de forma autônoma, com seus "
    "próprios modelos substitutos atrás da porta MLModelPort. A suíte de testes "
    "do domínio executa integralmente sem o FEniCSx instalado. O solver de "
    "elementos finitos reproduziu as três soluções analíticas clássicas com "
    "erros L2 entre 0,39% e 1,13% nas malhas mais finas, abaixo do critério de "
    "2%, capturando o efeito Mandel-Cryer."
)
body(
    "Adicionalmente, o pipeline de integração contínua com dez verificações, a "
    "observabilidade com rastreamento distribuído da API ao worker, o controle de "
    "acesso baseado em papéis confirmado com tokens reais e a operação da "
    "plataforma em produção evidenciaram a viabilidade operacional do projeto. "
    "Conclui-se que padrões consolidados de engenharia de software — portas e "
    "adaptadores, contextos delimitados, eventos de domínio, event sourcing e "
    "CQRS — são aplicáveis com benefício líquido a simuladores científicos "
    "tridimensionais, produzindo sistemas testáveis, observáveis e preparados "
    "para incorporar novos backends computacionais, como operadores neurais, "
    "sem reescrita do núcleo."
)

# ---------------------------------------------------------------------------
# 11. Referencias
# ---------------------------------------------------------------------------
heading("Referências")
REFS = [
    "Baratta, I.A.; Dean, J.P.; Dokken, J.S.; Habera, M.; Hale, J.S.; "
    "Richardson, C.N.; Rognes, M.E.; Scroggs, M.W.; Sime, N.; Wells, G.N. 2023. "
    "DOLFINx: the next generation FEniCS problem solving environment. "
    "Disponível em: <https://doi.org/10.5281/zenodo.10447666>. Acesso em: 15 "
    "mar. 2026.",

    "Biot, M.A. 1941. General theory of three-dimensional consolidation. "
    "Journal of Applied Physics 12(2): 155-164.",

    "Conselho Nacional de Saúde. 2016. Resolução nº 510, de 7 de abril de "
    "2016. Diário Oficial da União, Brasília, DF, 24 maio 2016. Seção 1, p. 44-46.",

    "Cockburn, A. 2005. Hexagonal architecture. Disponível em: "
    "<https://alistair.cockburn.us/hexagonal-architecture/>. Acesso em: 10 mar. "
    "2026.",

    "Cryer, C.W. 1963. A comparison of the three-dimensional consolidation "
    "theories of Biot and Terzaghi. The Quarterly Journal of Mechanics and "
    "Applied Mathematics 16(4): 401-412.",

    "Evans, E. 2003. Domain-Driven Design: Tackling complexity in the heart of "
    "software. Addison-Wesley, Boston, MA, EUA.",

    "Gil, A.C. 2002. Como Elaborar Projetos de Pesquisa. 4ed. Atlas, São "
    "Paulo, SP, Brasil.",

    "Li, Z.; Kovachki, N.; Azizzadenesheli, K.; Liu, B.; Bhattacharya, K.; "
    "Stuart, A.; Anandkumar, A. 2021. Fourier neural operator for parametric "
    "partial differential equations. International Conference on Learning "
    "Representations. Disponível em: "
    "<https://openreview.net/forum?id=c8P9NQVtmnO>. Acesso em: 12 mar. 2026.",

    "Logg, A.; Mardal, K.A.; Wells, G.N. 2012. Automated Solution of "
    "Differential Equations by the Finite Element Method: The FEniCS book. "
    "Springer, Heidelberg, Alemanha.",

    "Mandel, J. 1953. Consolidation des sols (étude mathématique). "
    "Géotechnique 3(7): 287-299.",

    "Terzaghi, K. 1943. Theoretical Soil Mechanics. John Wiley & Sons, New "
    "York, NY, EUA.",

    "Vernon, V. 2013. Implementing Domain-Driven Design. Addison-Wesley, Upper "
    "Saddle River, NJ, EUA.",

    "Wang, H.F. 2000. Theory of Linear Poroelasticity with Applications to "
    "Geomechanics and Hydrogeology. Princeton University Press, Princeton, NJ, "
    "EUA.",
]
for i, ref in enumerate(REFS):
    p = doc.add_paragraph()
    fmt(p, align=LEFT, fi=None, ls=1.0)
    p.add_run(ref)
    if i < len(REFS) - 1:
        blank(ls=1.0)

# ---------------------------------------------------------------------------
# 12. Apendice A — rastreabilidade
# ---------------------------------------------------------------------------
heading("Apêndice A. Rastreabilidade dos critérios do projeto de pesquisa",
        page_break=True)
body(
    "A Tabela 1A relaciona cada critério mensurável definido no projeto de "
    "pesquisa à seção deste trabalho que o reporta e à evidência verificável no "
    "repositório do projeto."
)
table(
    "Rastreabilidade entre critérios do projeto de pesquisa, seções do TCC e "
    "evidências no repositório",
    ["Critério do projeto", "Seção do TCC", "Evidência no repositório"],
    [
        ["Quatro contextos delimitados funcionais",
         "Metodologia — Arquitetura hexagonal",
         "backend/src/{simulation, visualization, analytics, "
         "user_management}"],
        ["Adaptadores MEF e analítico intercambiáveis em tempo de execução",
         "Metodologia — Portas e adaptadores; Resultados — "
         "Intercambiabilidade",
         "src/simulation/adapters/solver_factory.py; tests/unit/simulation/"
         "test_solver_factory_env.py"],
        ["Analytics autônomo, com modelos substitutos próprios via MLModelPort",
         "Metodologia — Autonomia do Analytics",
         "src/analytics/domain/ports.py; src/analytics/adapters/"
         "sklearn_surrogate.py"],
        ["Testes unitários do domínio executáveis sem FEniCSx instalado",
         "Resultados — Independência dos contextos (Tabela 6)",
         "resultados/arquitetura/cobertura-testes.txt (container "
         "python:3.12-slim)"],
        ["Erro L2 inferior a 2% frente a Terzaghi, Mandel e Cryer",
         "Resultados — Validação numérica (Tabela 5; Figuras 5 a 10)",
         "resultados/{terzaghi, mandel, cryer}/summary.json"],
        ["Comunicação entre contextos apenas por eventos e linguagem publicada",
         "Metodologia — Comunicação por eventos (Tabela 1)",
         "src/shared/{contracts.py, event_bus.py, bootstrap.py}; resultados/"
         "arquitetura/evidencia-fronteiras.txt (zero importações cruzadas)"],
        ["Pipeline CI/CD com lint, tipos, testes e segurança (parcial: "
         "Testcontainers apenas local; no CI, service containers; CodeQL e "
         "cobertura de PR condicionados ao gatilho)",
         "Resultados — Pipeline CI/CD; Discussão",
         ".github/workflows/{ci, scientific-verification}.yml; resultados/"
         "arquitetura/{evidencia-ci, evidencia-verificacao-cientifica}.txt"],
        ["Rastreamento distribuído ponta a ponta (API ao worker)",
         "Resultados — Observabilidade (Figuras 11 e 12)",
         "resultados/arquitetura/evidencia-trace-tempo.txt; tcc-assets/"
         "se-09-tempo-trace.png"],
        ["Controle de acesso por papéis em todas as rotas (confirmado nas "
         "sete rotas representativas da Tabela 7)",
         "Resultados — Observabilidade (Tabela 7)",
         "resultados/arquitetura/evidencia-rbac.txt; src/shared/rbac.py"],
        ["Frontend React 19/Next.js 15 com visualização 3D em tempo real",
         "Metodologia — Frontend (Tabela 2); Resultados — Plataforma em "
         "operação (Figuras 13 a 17)",
         "frontend/src; tcc-assets/se-14, se-16, se-18, se-20 e se-21"],
        ["Infraestrutura como código e deploy automatizado (parcial: validação "
         "estática; cd-staging/cd-production não exercitados)",
         "Resultados — Pipeline CI/CD e infraestrutura; Discussão",
         "resultados/arquitetura/{evidencia-helm, evidencia-k8s-manifests, "
         "evidencia-terraform}.txt"],
        ["Novos backends (operador neural de Fourier) via novo adaptador da "
         "SolverPort",
         "Resultados — Discussão",
         "docs/architecture/adr/010-fno-surrogate.md; src/simulation/domain/"
         "ports.py"],
    ],
    widths_cm=[5.6, 4.6, 5.8],
    aligns=["l", "l", "l"],
    font_pt=10,
    label="Tabela 1A",
)

# ---------------------------------------------------------------------------
# 13. Pos-processamento: subscrito no '2' de 'L2' (texto casa com as figuras)
# ---------------------------------------------------------------------------
import copy


def _iter_all_paragraphs():
    for p in doc.paragraphs:
        yield p
    for t in doc.tables:
        for row in t.rows:
            for cell in row.cells:
                for p in cell.paragraphs:
                    yield p


def _new_run_like(base, text, subscript=False):
    el = copy.deepcopy(base)
    for t_el in el.findall(qn("w:t")):
        el.remove(t_el)
    t_el = OxmlElement("w:t")
    t_el.set(qn("xml:space"), "preserve")
    t_el.text = text
    el.append(t_el)
    if subscript:
        rPr = el.find(qn("w:rPr"))
        if rPr is None:
            rPr = OxmlElement("w:rPr")
            el.insert(0, rPr)
        va = OxmlElement("w:vertAlign")
        va.set(qn("w:val"), "subscript")
        rPr.append(va)
    return el


def subscript_l2():
    n = 0
    for p in _iter_all_paragraphs():
        for r in list(p.runs):
            if "L2" not in r.text:
                continue
            parts = r.text.split("L2")
            n += len(parts) - 1
            base = r._element
            anchor = base
            segs = []
            if parts[0]:
                segs.append((parts[0], False))
            for part in parts[1:]:
                segs.append(("L", False))
                segs.append(("2", True))
                if part:
                    segs.append((part, False))
            for text, sub in segs:
                new = _new_run_like(base, text, subscript=sub)
                anchor.addnext(new)
                anchor = new
            base.getparent().remove(base)
    return n


N_L2 = subscript_l2()
assert N_L2 >= 8, f"esperava >= 8 ocorrencias de L2 para subscrito: {N_L2}"
print(f"L2 com subscrito: {N_L2} ocorrencias")

# ---------------------------------------------------------------------------
# 14. Sanidade
# ---------------------------------------------------------------------------
assert FIG["n"] == 17, f"figuras: {FIG['n']}"
assert TAB["n"] == 7, f"tabelas: {TAB['n']}"

full = "\n".join(p.text for p in doc.paragraphs)
for token in ("Atenção", "instruções originais", "nome completo",
              "Título do trabalho", "inserir até cinco",
              "confirmar", "Dados originais"):
    assert token not in full, f"token proibido no texto: {token}"

# ---------------------------------------------------------------------------
# 15. Propriedades do documento
# ---------------------------------------------------------------------------
# O template oficial chega com os metadados de quem o montou ('thiago' como
# autor, titulo vazio, datas de 2025). Um .docx entregue com esses campos
# credita o trabalho a outra pessoa em qualquer leitor que mostre as
# propriedades — inclusive no PDF exportado pelo LibreOffice, que copia
# autor e titulo. Aqui eles passam a descrever este trabalho.
cp = doc.core_properties
cp.title = TITULO
cp.author = "Luís Gustavo Picolo"
cp.last_modified_by = "Luís Gustavo Picolo"
cp.subject = ("Trabalho de Conclusão de Curso — MBA em Engenharia de Software, "
              "USP/Esalq")
cp.category = "Trabalho de Conclusão de Curso"
cp.comments = ("Gerado por tcc/build_es.py a partir de "
               "tcc/templates/Template_TCC_PT.docx")
cp.keywords = ("portas e adaptadores; contextos delimitados; solvers "
               "intercambiáveis; método dos elementos finitos; "
               "observabilidade")
_agora = datetime.datetime.now(datetime.timezone.utc).replace(
    microsecond=0, tzinfo=None)
cp.created = _agora
cp.modified = _agora
cp.revision = 1

doc.save(OUT)
print("ok:", OUT)
print("propriedades: autor=%s | titulo=%s | data=%s"
      % (cp.author, cp.title[:40], _agora.isoformat()))
