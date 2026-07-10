# -*- coding: utf-8 -*-
"""Monta o TCC de Engenharia de Software do projeto Poro3D (USP/Esalq).

Idempotente: SEMPRE parte de uma copia fresca do template oficial
('D:/Downloads/DOCS TCC FINAL/Template TCC_PT (251, 252).docx') e produz
'tcc/TCC_Engenharia_de_Software_WORKING.docx'.

Pre-requisitos (gerados por scripts irmaos, tambem idempotentes):
    python tcc/render_fig_arquitetura.py   -> tcc-assets/se-00-arquitetura-hexagonal.png
    python tcc/render_fig_picos.py         -> tcc-assets/se-00b-picos-mandel-cryer.png
    python tcc/render_fig_terzaghi.py      -> tcc-assets/se-00c-terzaghi-perfis.png

Uso:
    python tcc/build_es.py
"""
import os
import shutil

import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

TEMPLATE = r"D:\Downloads\DOCS TCC FINAL\Template TCC_PT (251, 252).docx"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "tcc", "TCC_Engenharia_de_Software_WORKING.docx")
ASSETS = os.path.join(REPO, "tcc-assets")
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
r = ps[6].add_run(" Professor orientador do MBA em Engenharia de Software USP/Esalq. "
                  "E-mail: (confirmar antes do envio)")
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
    "elementos finitos exige infraestrutura computacional significativa, "
    "enquanto soluções analíticas e modelos substitutos de aprendizado de "
    "máquina respondem em tempo real — coexistência que impõe o desafio de "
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
    "cruzadas de código; o pipeline de integração contínua executou nove "
    "verificações com sucesso; o rastreamento distribuído cobriu a requisição "
    "da interface ao worker; e o controle de acesso por papéis foi confirmado "
    "em todas as rotas. Os resultados demonstraram que padrões consolidados "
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


def figure(path, width_cm, caption, fonte="Resultados originais da pesquisa"):
    FIG["n"] += 1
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
    "bibliotecas como o FEniCSx, exige infraestrutura computacional significativa, "
    "com simulações tridimensionais que demandam de dez minutos a uma hora por "
    "cenário (Baratta et al., 2023; Logg et al., 2012). Para cenários que exigem "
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
    "tecnologia de resolução. A Arquitetura Hexagonal, proposta por Cockburn "
    "(2005) e também denominada Ports & Adapters, endereça esse tipo de problema "
    "ao isolar o núcleo de domínio dos detalhes de infraestrutura por meio de "
    "portas — interfaces abstratas definidas pelo domínio — e adaptadores — "
    "implementações concretas substituíveis sem alteração das regras centrais "
    "(Vernon, 2013). Combinada ao Domain-Driven Design [DDD], essa abordagem "
    "permite decompor sistemas complexos em contextos delimitados com "
    "responsabilidades bem definidas, favorecendo a testabilidade, a "
    "manutenibilidade e a evolução independente de cada módulo (Evans, 2003)."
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
    "do artigo 1º, parágrafo V, da Resolução nº 510 de 2016 (Conselho Nacional "
    "de Saúde, 2016)."
)

subheading("Arquitetura hexagonal e contextos delimitados")
body(
    "A arquitetura do sistema foi organizada segundo o padrão Ports & Adapters "
    "(Cockburn, 2005), combinado ao DDD estratégico (Evans, 2003; Vernon, 2013). "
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
    "e Visualization (formatos XDMF/HDF5 e esquemas REST/WebSocket), relação "
    "conformista entre Simulation e Analytics, camada anticorrupção de Analytics "
    "para User Management e serviço de host aberto de User Management para os "
    "demais contextos, por meio de JSON Web Token [JWT] e OpenID Connect [OIDC]. "
    "A Figura 1 apresenta a visão de portas e adaptadores do contexto Simulation "
    "e o mapa de contextos da plataforma."
)
figure(os.path.join(ASSETS, "se-00-arquitetura-hexagonal.png"), 14.5,
       "Arquitetura hexagonal do contexto Simulation, com portas e adaptadores "
       "(A), e mapa dos quatro contextos delimitados da plataforma Poro3D (B)",
       fonte="Dados originais da pesquisa")

subheading("Portas e adaptadores: solvers intercambiáveis")
body(
    "A porta central do contexto Simulation, denominada SolverPort, foi definida "
    "como classe base abstrata em Python (módulo abc), especificando o contrato "
    "de resolução: o método solve recebia a configuração completa da simulação "
    "(geometria, material, condições de contorno e parâmetros temporais) e "
    "produzia, de forma assíncrona, um objeto de valor TimeStep a cada passo de "
    "tempo convergido, o que permitia o acompanhamento de progresso; o método "
    "validate_mesh verificava a viabilidade da malha antes da execução. Dois "
    "adaptadores implementaram essa porta. O FEniCSxSolverAdapter encapsulou o "
    "solver de elementos finitos construído sobre o DOLFINx 0.9.0 (Baratta et "
    "al., 2023), com formulação mista de Taylor-Hood — elementos P2 para o "
    "deslocamento e P1 para a pressão —, acoplamento monolítico do sistema de "
    "Biot e integração temporal por Euler implícito. O AnalyticalSolverAdapter "
    "implementou a solução em série de Terzaghi (1943) para a consolidação "
    "unidimensional, executável sem qualquer dependência do FEniCSx e com "
    "resposta em tempo real. A seleção do adaptador ocorreu em tempo de execução "
    "por injeção de dependência: a fábrica SolverFactory — combinação dos "
    "padrões Factory e Strategy — resolvia o backend a partir da variável de "
    "ambiente APP_SOLVER_BACKEND, com os valores fenicsx, analytical e auto, em "
    "que auto detectava a disponibilidade da pilha FEniCSx no ambiente. O domínio "
    "e a camada de aplicação permaneceram, assim, agnósticos ao backend de "
    "resolução."
)

subheading("Autonomia do contexto Analytics")
body(
    "No contexto Analytics, uma porta independente, denominada MLModelPort, "
    "especificou o ciclo de vida dos modelos substitutos de aprendizado de "
    "máquina — treinamento, inferência e persistência — sem qualquer referência "
    "ao solver principal. Os adaptadores dessa porta encapsularam três famílias "
    "de regressores: processo gaussiano, perceptron multicamadas e floresta "
    "aleatória, treinados com dados gerados pelo solver de elementos finitos e "
    "rastreados no MLflow; um pipeline de ativos no Dagster orquestrou a geração "
    "de dados, o treinamento, a análise de sensibilidade e a validação. A "
    "alimentação do Analytics ocorreu exclusivamente por eventos de domínio: ao "
    "término de cada simulação, o evento SimulationCompleted era traduzido para um "
    "contrato publicado e registrado como candidato de treinamento, sem "
    "importação de código do contexto Simulation."
)

subheading("Comunicação por eventos, segregação comando-consulta e Event Store")
body(
    "A comunicação entre contextos foi implementada com eventos de domínio "
    "segundo o padrão Observer: o EventBus permitia a inscrição de manipuladores "
    "assíncronos por tipo de evento, com implementação em processo para o "
    "caminho síncrono e publicação via Redis para consumidores externos. Os "
    "contratos publicados — estruturas imutáveis como SimulationCompletedContract "
    "e SurrogateModelTrainedContract, definidas em módulo compartilhado — "
    "constituíram a linguagem publicada entre os contextos, e o módulo de "
    "bootstrap atuou como raiz de composição, único ponto autorizado a importar "
    "todos os contextos para registrar os manipuladores cruzados. Um manipulador "
    "cross-context real conectou Simulation a Analytics: ao receber "
    "SimulationCompleted, traduzia o evento para o contrato publicado e acionava o "
    "serviço de coleta de candidatos de treinamento do Analytics."
)
body(
    "A segregação de responsabilidade entre comando e consulta (Command Query "
    "Responsibility Segregation [CQRS]) separou o caminho de escrita — comandos "
    "que alteram o agregado Simulation e emitem eventos — do caminho de leitura "
    "— um modelo de leitura (SimulationReadModel) projetado a partir dos "
    "próprios eventos. O Event Store persistiu todos os eventos de domínio em "
    "tabela append-only com controle de concorrência otimista por versão de "
    "agregado, garantindo rastreabilidade completa das transições de estado das "
    "simulações (event sourcing). Complementarmente, empregou-se o padrão "
    "Repository para a abstração de persistência (PostgreSQL 16 para metadados e "
    "MinIO para malhas e resultados), o padrão Factory no método de criação do "
    "agregado — Simulation.create, que registra o evento de criação — e o padrão "
    "Decorator nas preocupações transversais: as fábricas de dependências "
    "require_role e require_any_role decoravam as rotas com autorização por papéis "
    "e o decorador trace_span envolvia operações do solver em spans de telemetria."
)

subheading("Frontend e contrato de visualização")
body(
    "O frontend foi desenvolvido em Next.js 15 com React 19 e TypeScript, com "
    "renderização tridimensional em Three.js para os campos de pressão, "
    "deslocamento e tensão de von Mises, incluindo planos de corte e linha de "
    "sondas. Três modos de execução foram implementados, alternáveis pela "
    "interface: local, no qual o frontend consumia a interface de programação de "
    "aplicações [API] FastAPI com o worker FEniCSx em Docker; túnel, no qual a "
    "mesma pilha era exposta por túnel HTTP ao frontend hospedado em nuvem; e "
    "nuvem, no qual, sem backend disponível, o mesmo fluxo de simulação executava "
    "o solver analítico de Terzaghi diretamente no navegador — materializando, "
    "na camada de apresentação, a intercambiabilidade de backends projetada no "
    "domínio. A visualização consumiu um contrato de dados único, o MeshPayload, "
    "composto pelos campos vertices, cells, edges, time_steps e fields, de modo "
    "que o visualizador tridimensional independesse do backend que produziu o "
    "resultado. O progresso das simulações era transmitido em tempo real por "
    "WebSocket e por sondagem do endpoint de status."
)

subheading("Infraestrutura, integração contínua e observabilidade")
body(
    "O ambiente de execução foi containerizado com Docker Compose, orquestrando "
    "21 serviços: aplicação (backend FastAPI, worker Celery com FEniCSx, "
    "frontend e painel Streamlit), dados (PostgreSQL 16, Redis, MinIO e os "
    "bancos dedicados do Keycloak e do Dagster), identidade (Keycloak), MLOps "
    "(MLflow, Dagster webserver e Dagster daemon), observabilidade (Grafana, "
    "Prometheus, Loki, Tempo, OpenTelemetry Collector, node-exporter e cAdvisor) "
    "e túnel de publicação (ngrok). Para produção, foram produzidos manifests "
    "Kubernetes, um chart Helm parametrizado — com políticas de rede, sondas de "
    "saúde e escalonamento automático — e módulos Terraform para provisionamento "
    "de nuvem. O pipeline de integração e entrega contínuas [CI/CD] no GitHub "
    "Actions compreendeu nove verificações: lint do backend (Ruff e mypy), "
    "testes do backend em matriz de Python 3.11 e 3.12, relatório de cobertura, "
    "lint do frontend, testes do frontend, varredura de containers (Trivy), "
    "varredura de dependências (Snyk), análise estática de segurança (CodeQL) e "
    "conformidade de licenças. A observabilidade seguiu a pilha da Grafana: "
    "métricas no Prometheus, logs estruturados no Loki e traces distribuídos no "
    "Tempo, alimentados por instrumentação OpenTelemetry na API e no worker, com "
    "painéis unificados no Grafana. A autenticação e a autorização foram "
    "delegadas ao Keycloak (OAuth2/OIDC), com controle de acesso baseado em "
    "papéis [RBAC] em três níveis: Admin, Engineer e Viewer."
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
    "verificações: execução da suíte completa de testes em container "
    "python:3.12-slim sem FEniCSx, PostgreSQL, Redis ou MinIO, com medição de "
    "cobertura por módulo; teste automatizado da seleção de backend "
    "exclusivamente pela variável APP_SOLVER_BACKEND; varredura de importações "
    "cruzadas entre os quatro contextos e de importações de adaptadores pelas "
    "camadas de domínio; execução da matriz de autorização com tokens reais "
    "emitidos pelo Keycloak para os três papéis; e consulta à API do Grafana "
    "Tempo para confirmar a propagação do contexto de rastreamento da API ao "
    "worker. A infraestrutura declarativa foi validada estaticamente com helm "
    "lint e renderização integral do chart, kubeconform para os manifests e "
    "terraform validate para os módulos de nuvem."
)

# ---------------------------------------------------------------------------
# 9. Resultados e Discussao
# ---------------------------------------------------------------------------
heading("Resultados e Discussão")

subheading("Validação numérica do solver MEF")
body(
    "O critério de erro L2 relativo inferior a 2% foi atendido nos três "
    "benchmarks, como resume a Tabela 1. No caso de Terzaghi, o erro agregado em "
    "quatro tempos adimensionais variou de 0,67% na malha mais grossa a 0,48% na "
    "malha [1,1,32]; no caso de Mandel, o erro agregado em cinco tempos atingiu "
    "0,39% na malha [48,1,8], com 15.723 graus de liberdade [GDL]; e no caso de "
    "Cryer, resolvido em oitante de esfera com malha tetraédrica não "
    "estruturada, o erro da curva de pressão central caiu de 3,44% para 0,98% "
    "com o refinamento de h=R/4 para h=R/8 (8.463 GDL), e o erro agregado dos "
    "perfis radiais, de 4,44% para 1,13%."
)
table(
    "Erro L2 relativo do solver MEF frente às soluções analíticas, por "
    "benchmark e malha",
    ["Benchmark e métrica", "Malha", "GDL", "Erro L2 (%)"],
    [
        ["Terzaghi (1D) — perfis de pressão", "[1,1,4]", "–", "0,67"],
        ["", "[1,1,8]", "–", "0,40"],
        ["", "[1,1,16]", "–", "0,43"],
        ["", "[1,1,32]", "–", "0,48"],
        ["Mandel (2D) — perfis de pressão", "[16,1,4]", "2.843", "0,43"],
        ["", "[32,1,6]", "8.067", "0,39"],
        ["", "[48,1,8]", "15.723", "0,39"],
        ["Cryer (3D) — curva de pressão central", "h=R/4", "1.829", "3,44"],
        ["", "h=R/6", "4.116", "2,08"],
        ["", "h=R/8", "8.463", "0,98"],
        ["Cryer (3D) — perfis radiais", "h=R/4", "1.829", "4,44"],
        ["", "h=R/6", "4.116", "1,97"],
        ["", "h=R/8", "8.463", "1,13"],
    ],
    widths_cm=[7.2, 3.0, 2.6, 3.2],
    aligns=["l", "c", "r", "r"],
    nota=("Nota: erros agregados como média sobre os tempos-alvo de cada caso; "
          "critério de aceitação avaliado na malha mais fina (material: arenito "
          "de Berea)"),
)
body(
    "A Figura 2 apresenta os perfis de pressão de poro normalizada do benchmark "
    "de Terzaghi em quatro tempos adimensionais, obtidos na malha mais fina: as "
    "curvas do solver sobrepõem-se visualmente à solução analítica em toda a "
    "coluna, do transiente inicial ao regime de dissipação."
)
figure(os.path.join(ASSETS, "se-00c-terzaghi-perfis.png"), 9.5,
       "Perfis de pressão de poro normalizada do benchmark de Terzaghi em "
       "quatro tempos adimensionais: solução analítica (linhas) e solver MEF "
       "(círculos), malha [1,1,32]")
body(
    "Nos casos acoplados, o solver capturou o efeito Mandel-Cryer, apresentado "
    "na Figura 3. No problema de Cryer, o pico analítico de pressão central "
    "normalizada vale 1,122 e o solver obteve 1,134 na malha mais fina, com "
    "convergência monotônica do pico (1,178; 1,151; 1,134) ao longo do "
    "refinamento; no problema de Mandel, o pico previsto para o arenito de "
    "Berea, de 1,034, foi igualmente reproduzido. A captura desse efeito é "
    "relevante do ponto de vista arquitetural porque exige o acoplamento "
    "monolítico completo entre a mecânica e o fluxo — precisamente o cenário de "
    "alto custo computacional que justifica a coexistência de backends de "
    "resolução na plataforma."
)
figure(os.path.join(ASSETS, "se-00b-picos-mandel-cryer.png"), 15.0,
       "Pressão central normalizada nos benchmarks de Mandel (A) e de Cryer "
       "(B): efeito Mandel-Cryer capturado pelo solver MEF (círculos) sobre a "
       "solução analítica (linha), malhas mais finas")

subheading("Intercambiabilidade de solvers em tempo de execução")
body(
    "A troca de backend sem modificação de código foi demonstrada por teste "
    "automatizado dedicado à seleção por ambiente. Com APP_SOLVER_BACKEND igual "
    "a analytical, a SolverFactory devolve um AnalyticalSolverAdapter; com o "
    "valor auto, devolve o adaptador MEF quando a pilha FEniCSx está instalada e "
    "o analítico em caso contrário; valores desconhecidos produzem erro "
    "explícito; um argumento explícito prevalece sobre o ambiente; e duas "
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
    "domínio importa adaptadores. A suíte completa executou em "
    "container python:3.12-slim, sem FEniCSx e sem serviços externos: 313 testes "
    "aprovados, 59 ignorados automaticamente por marcadores de dependência "
    "(fenicsx, containers, hypothesis, integration, e2e), seis falhas esperadas "
    "e duas aprovações inesperadas, em 68,4 segundos, sem nenhuma falha real "
    "(resultados/arquitetura/cobertura-testes.txt). A cobertura global de 29,6% "
    "concentra-se, "
    "por construção, no núcleo do sistema: os módulos de contratos publicados, "
    "de CQRS, de eventos e de portas do domínio alcançaram 100% de cobertura, o "
    "agregado Simulation 94,7%, a fábrica de solvers 95,8% e o Event Store "
    "85,6%, enquanto os adaptadores que exigem serviços externos (tarefas "
    "Celery, MinIO, WebSocket e telemetria) permaneceram em 0% nesse ambiente, "
    "cobertos apenas pelos testes de integração. A Tabela 2 detalha a cobertura "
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
    "O pipeline de integração contínua executou as nove verificações com "
    "sucesso nas execuções 29035060868 e 29062760974 do GitHub Actions, "
    "cobrindo lint, tipagem estática, testes em duas versões de Python, testes "
    "de frontend, três varreduras de segurança e conformidade de licenças. A "
    "infraestrutura declarativa também foi validada: o chart Helm passou pelo "
    "helm lint sem falhas com os valores padrão e com os valores de produção, e "
    "foi renderizado integralmente pelo helm template; os manifests Kubernetes "
    "foram validados pelo kubeconform, com 47 recursos válidos e nenhum "
    "inválido, incluindo os recursos ServiceMonitor verificados contra o "
    "catálogo de definições de recursos customizados; e o terraform validate "
    "confirmou a validade dos módulos de nuvem com o provedor da Amazon Web "
    "Services [AWS], versão 5.100.0. "
    "Essas evidências indicam que o caminho de produção — imagem, orquestração "
    "e provisionamento — é verificável de ponta a ponta sem um cluster ativo."
)

subheading("Observabilidade e segurança")
body(
    "O rastreamento distribuído foi comprovado com uma requisição real "
    "autenticada: o envio de POST /api/v1/solver/run disparou uma simulação MEF "
    "de 50 passos em malha tetraédrica e o trace resultante (identificador "
    "e0c5b352baebc624ac5649c2589cd8af) reuniu dois spans de serviços distintos — "
    "o span raiz emitido pela API no despacho da tarefa Celery, com 2,87 ms, e o "
    "span filho emitido pelo worker FEniCSx, com 3.825,17 ms — vinculados pelo "
    "mesmo identificador de mensagem e com estado final de sucesso. A duração do "
    "span do worker coincidiu com o tempo de solução reportado pela aplicação "
    "(3,8 s), e o instante inicial do trace coincidiu com o da requisição. A "
    "Figura 4 apresenta esse trace na interface do Grafana Tempo."
)
figure(os.path.join(ASSETS, "se-09-tempo-trace.png"), 14.5,
       "Trace distribuído da requisição POST /api/v1/solver/run no Grafana "
       "Tempo: trace de 3,84 s reunindo o span raiz da API (2,87 ms) e o span "
       "filho do worker FEniCSx (3,83 s)")
body(
    "As métricas de aplicação também foram exercitadas com tráfego real "
    "autenticado: o painel de desempenho da API provisionado no Grafana "
    "(Figura 5) exibiu, a partir do Prometheus, a taxa de requisições por "
    "endpoint, os percentis de latência p50, p90 e p99, os tamanhos de payload "
    "e as conexões WebSocket ativas, sem nenhum erro de servidor registrado na "
    "janela de observação."
)
figure(os.path.join(ASSETS, "se-08-grafana-dashboards.png"), 14.5,
       "Painel de desempenho da API no Grafana, alimentado pelo Prometheus com "
       "tráfego real: taxa de requisições por endpoint, latências p50/p90/p99 "
       "e conexões WebSocket ativas")
body(
    "A matriz de autorização, executada com tokens reais emitidos pelo Keycloak "
    "para os três papéis, confirmou o RBAC nas rotas avaliadas, como mostra a "
    "Tabela 3: requisições sem token receberam o código 401 em todos os "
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
    "O fluxo completo de uso foi exercitado pela interface. A Figura 6 mostra a "
    "execução de uma simulação MEF real: configuração de geometria, material e "
    "tipo de elemento, log de progresso transmitido em tempo real (50 passos "
    "concluídos em 2,7 s) e visualização tridimensional do resultado."
)
figure(os.path.join(ASSETS, "se-04-solver-resultado.png"), 14.5,
       "Execução de simulação MEF real pela interface: configuração, progresso "
       "em tempo real e visualização 3D do resultado produzido pelo worker "
       "FEniCSx")
body(
    "A Figura 7 apresenta o visualizador tridimensional com a geometria real do "
    "reservatório de Groningen — malha de visualização com 38.885 vértices e "
    "22.512 faces —, incluindo plano de corte interativo, campo de pressão com "
    "condições de contorno anotadas e análise de sondas dos campos de "
    "deslocamento, pressão e tensão de von Mises ao longo do eixo central, com "
    "curvas por passo de tempo e taxa de variação para diagnóstico de regime "
    "estacionário."
)
figure(os.path.join(ASSETS, "se-05-viewer-3d.png"), 14.5,
       "Visualizador 3D com a geometria real do reservatório de Groningen: "
       "campo de pressão, plano de corte e análise de sondas ao longo do eixo "
       "central")
body(
    "A Figura 8 registra a plataforma em produção na Vercel: com os serviços "
    "Docker desligados, o mesmo fluxo de configuração de simulação detecta a "
    "indisponibilidade da API, avisa explicitamente o usuário e executa o "
    "solver analítico de Terzaghi no navegador — evidência, na entrega final ao "
    "usuário, da intercambiabilidade de backends projetada no domínio e "
    "replicada na camada de apresentação pelos três modos de execução."
)
figure(os.path.join(ASSETS, "vercel-02-solver-analitico.png"), 14.5,
       "Plataforma em produção na Vercel: com a API FEniCSx indisponível, o "
       "mesmo fluxo executa o solver analítico de Terzaghi no navegador, com "
       "aviso explícito do modo de execução")

subheading("Discussão")
body(
    "Os resultados corroboram a proposição central de Cockburn (2005): o teste "
    "decisivo de uma arquitetura de portas e adaptadores é a capacidade de "
    "exercitar o núcleo sem os dispositivos reais, o que aqui se verificou "
    "literalmente — a suíte executou sem o solver, sem banco de dados e sem "
    "broker, e a cobertura concentrou-se nos módulos de domínio. A decomposição "
    "em contextos delimitados comportou-se como previsto por Evans (2003): um "
    "núcleo compartilhado mínimo, restrito a eventos, contratos e objetos de "
    "valor, foi suficiente para integrar os contextos sem dependências diretas "
    "de código, e os padrões estratégicos de integração descritos por Vernon "
    "(2013) — linguagem publicada, conformista, camada anticorrupção e serviço "
    "de host aberto — mostraram-se mapeáveis um a um para decisões concretas de "
    "implementação."
)
body(
    "O custo do desacoplamento, contudo, não é nulo: a arquitetura exigiu "
    "artefatos adicionais — portas, contratos, fábricas e raiz de composição —, "
    "elevou a curva de aprendizado e deslocou parte da garantia de qualidade "
    "para testes de integração mais caros, já que os adaptadores de "
    "infraestrutura permanecem fora do alcance dos testes unitários. Esse custo "
    "foi compensado pela extensibilidade demonstrada: a incorporação de um "
    "operador neural de Fourier (Li et al., 2021) como terceiro backend de "
    "resolução, decisão já registrada na documentação arquitetural do projeto, "
    "requer apenas um novo adaptador da SolverPort — exatamente como o "
    "AnalyticalSolverAdapter foi acomodado sem alteração do domínio, e como o "
    "modo nuvem do frontend reproduziu o mesmo princípio na apresentação. Como "
    "limitações, a instrumentação de rastreamento cobre apenas o caminho da "
    "fila de tarefas, sem spans HTTP da API; a cobertura global de testes "
    "permanece concentrada no núcleo; e o contexto User Management adotou "
    "arquitetura simplificada, adequada ao seu caráter genérico, mas não "
    "representativa do padrão hexagonal completo."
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
    "Adicionalmente, o pipeline de integração contínua com nove verificações, a "
    "observabilidade com rastreamento distribuído ponta a ponta, o controle de "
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

    "Cockburn, A. 2005. Hexagonal architecture. Disponível em: "
    "<https://alistair.cockburn.us/hexagonal-architecture/>. Acesso em: 10 mar. "
    "2026.",

    "Conselho Nacional de Saúde. 2016. Resolução nº 510, de 7 de abril de "
    "2016. Diário Oficial da União, Brasília, 24 maio 2016. Seção 1, p. 44-46.",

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

    "Terzaghi, K. 1943. Theoretical Soil Mechanics. John Wiley & Sons, Nova "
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
         "Resultados — Independência dos contextos (Tabela 2)",
         "resultados/arquitetura/cobertura-testes.txt (container "
         "python:3.12-slim)"],
        ["Erro L2 inferior a 2% frente a Terzaghi, Mandel e Cryer",
         "Resultados — Validação numérica (Tabela 1; Figuras 2 e 3)",
         "resultados/{terzaghi, mandel, cryer}/summary.json"],
        ["Comunicação entre contextos apenas por eventos e linguagem publicada",
         "Metodologia — Comunicação por eventos",
         "src/shared/{contracts.py, event_bus.py, bootstrap.py}; resultados/"
         "arquitetura/evidencia-fronteiras.txt (zero importações cruzadas)"],
        ["Pipeline CI/CD com lint, tipos, testes e segurança (parcial: "
         "Testcontainers apenas local; no CI, service containers)",
         "Resultados — Pipeline CI/CD; Discussão",
         ".github/workflows/ci.yml; execuções 29035060868 e 29062760974"],
        ["Rastreamento distribuído ponta a ponta (API ao worker)",
         "Resultados — Observabilidade (Figuras 4 e 5)",
         "resultados/arquitetura/evidencia-trace-tempo.txt; tcc-assets/"
         "se-09-tempo-trace.png"],
        ["Controle de acesso por papéis em todas as rotas",
         "Resultados — Observabilidade (Tabela 3)",
         "resultados/arquitetura/evidencia-rbac.txt; src/shared/rbac.py"],
        ["Frontend React 19/Next.js 15 com visualização 3D em tempo real",
         "Resultados — Plataforma em operação (Figuras 6 a 8)",
         "frontend/src; tcc-assets/se-04, se-05 e vercel-02"],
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
# 13. Sanidade: nenhuma instrucao do template restante
# ---------------------------------------------------------------------------
full = "\n".join(p.text for p in doc.paragraphs)
for token in ("Atenção", "instruções originais", "nome completo",
              "Título do trabalho", "inserir até cinco"):
    assert token not in full, f"instrucao restante do template: {token}"

doc.save(OUT)
print("ok:", OUT)
