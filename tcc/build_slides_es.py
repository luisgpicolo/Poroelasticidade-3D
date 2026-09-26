# -*- coding: utf-8 -*-
"""Monta a apresentacao de defesa do TCC de Engenharia de Software.

    python tcc/build_slides_es.py

Fonte de todo numero aqui: o proprio TCC_Engenharia_de_Software.docx e os
artefatos que ele cita em resultados/. Nada foi arredondado ou estimado para
caber no slide: quando um valor nao cabia, a frase foi encurtada, nunca o
numero. Sem travessao, meia-risca de pausa ou hifen duplo no texto (ha um
assert no fim).

Roteiro, pensado para uma defesa de 15 a 20 minutos: problema, arquitetura,
validacao, plataforma, fecho. Os divisores numerados dao a banca um mapa do
percurso.
"""
import os

import slides_comum as S

TITULO = "Arquitetura hexagonal para simulador de poroelasticidade 3D com FEniCSx"
ALUNO = "Luís Gustavo Picolo"
ORIENTADOR = "Orientador: Eduardo Mendes"

R = S.RENDERS
A = S.ASSETS
FONTE_REPO = "Fonte: resultados originais da pesquisa (github.com/luisgpicolo/Poroelasticidade-3D)"


def montar():
    prs = S.abrir()
    S.capa(prs, TITULO, ALUNO, ORIENTADOR)

    # ---------------------------------------------------------------- 1
    S.secao(prs, "1", "O problema", "Três backends de resolução, um só domínio")

    S.numeros(
        prs,
        "Um mesmo fenômeno, dois regimes de tempo",
        [
            ("minutos a horas", "Método dos Elementos Finitos, por cenário tridimensional "
                                "em malha de escala de campo"),
            ("milissegundos", "solução analítica clássica de Terzaghi e modelos "
                              "substitutos de aprendizado de máquina"),
        ],
        nota="Fonte: Baratta et al. (2023); Li et al. (2021); medições do próprio projeto",
    )

    S.marcadores(
        prs,
        "O desafio não é numérico, é arquitetural",
        [
            ("A coexistência é inevitável.", "Quem explora parâmetros precisa de resposta "
             "imediata; quem publica um resultado precisa do solver de alta fidelidade."),
            ("O acoplamento é o risco.", "Cada backend traz a sua tecnologia (DOLFINx, "
             "NumPy, PyTorch), e a tentação é deixá-la vazar para as regras de negócio."),
            ("A literatura é escassa.", "Padrões modernos de engenharia de software são "
             "pouco documentados em simulação científica, onde prevalecem monolitos "
             "acoplados ao solver adotado."),
        ],
    )

    S.marcadores(
        prs,
        "Objetivo e critérios mensuráveis",
        [
            ("Objetivo.", "Projetar, implementar e avaliar a arquitetura hexagonal da "
             "plataforma Poro3D, demonstrando que a mesma porta de domínio alterna o "
             "backend de resolução sem modificar o núcleo."),
            ("1", "ao menos quatro contextos delimitados funcionais"),
            ("2", "adaptadores de resolução intercambiáveis por injeção de dependência"),
            ("3", "contexto de análise autônomo, com modelos substitutos próprios"),
            ("4", "testes de domínio executáveis sem o FEniCSx instalado"),
            ("5", "erro L2 inferior a 2% frente a Terzaghi, Mandel e Cryer"),
        ],
        tam=15,
    )

    # ---------------------------------------------------------------- 2
    S.secao(prs, "2", "A arquitetura", "Portas, adaptadores e contextos delimitados")

    S.figura(
        prs,
        "Ports & Adapters: o domínio no centro, a tecnologia na borda",
        os.path.join(R, "arquitetura_hexagonal_ports_adapters.png"),
        fonte=FONTE_REPO,
    )

    S.tabela(
        prs,
        "Quatro contextos delimitados, sem dependência cruzada de código",
        ["Contexto", "Principais portas", "Responsabilidade"],
        [
            ["Simulation", "SolverPort, SimulationRepositoryPort, MeshRepositoryPort",
             "Ciclo de vida da simulação, com “event sourcing” e CQRS"],
            ["Analytics", "MLModelPort, SensitivityAnalysisPort, UncertaintyPort",
             "Modelos substitutos, sensibilidade e explicabilidade"],
            ["Visualization", "VTKExportPort, SnapshotStoragePort",
             "Exportação de campos e instantâneos para o visualizador 3D"],
            ["User Management", "AuthPort, UserRepositoryPort",
             "Autenticação, papéis e controle de acesso"],
        ],
        larguras=[2.0, 5.3, 4.4],
        tam=13,
        fonte="Fonte: varredura de importações em resultados/arquitetura/evidencia-fronteiras.txt, "
              "com zero importações cruzadas nas doze direções possíveis",
    )

    # O diagrama C4 de conteineres saiu do roteiro de propósito. Ele existe no
    # documento, onde o leitor aproxima a pagina, mas projetado numa parede os
    # rotulos de caixa ficam em torno de 8 pt e varios encostam nas bordas: a
    # banca gastaria quarenta segundos tentando ler, e a mensagem de
    # arquitetura ja foi dada pelo hexagono.

    S.marcadores(
        prs,
        "A porta de resolução e a recusa de degradar em silêncio",
        [
            ("Um contrato, dois adaptadores.", "FEniCSxSolverAdapter, com formulação "
             "mista Taylor-Hood P2-P1 e acoplamento monolítico de Biot, e "
             "AnalyticalSolverAdapter, com a série de Terzaghi."),
            ("Escolha por configuração.", "A fábrica SolverFactory resolve o backend pela "
             "variável APP_SOLVER_BACKEND, com os valores fenicsx, analytical e auto."),
            ("E o que ela NÃO faz.", "Em auto, a fábrica resolve para elementos finitos e "
             "interrompe com erro explícito se a pilha não estiver instalada. A "
             "degradação silenciosa fazia um resultado analítico ocupar o lugar de um "
             "resultado de elementos finitos sem que quem o pediu soubesse."),
            ("Por que isso é arquitetura, e não detalhe.", "A indisponibilidade do backend "
             "escolhido é um erro do contrato da porta, nunca uma substituição tácita."),
        ],
        tam=15,
    )

    S.figura(
        prs,
        "Comunicação entre contextos por eventos de domínio",
        os.path.join(R, "arquitetura_fluxo_eventos_simulation_completed.png"),
        fonte=FONTE_REPO,
    )

    # ---------------------------------------------------------------- 3
    S.secao(prs, "3", "A validação", "O que foi medido, e contra o quê")

    S.marcadores(
        prs,
        "Duas dimensões de validação",
        [
            ("Funcional.", "O solver foi confrontado com as três soluções analíticas "
             "clássicas, de Terzaghi (1943), Mandel (1953) e Cryer (1963), com "
             "propriedades do arenito de Berea e estudo de convergência de malha."),
            ("Arquitetural.", "Suíte completa em contêiner sem FEniCSx, PostgreSQL, Redis "
             "ou MinIO; seleção de backend por variável de ambiente; varredura de "
             "importações cruzadas; matriz de autorização com tokens reais do Keycloak; e "
             "propagação do rastreamento da API ao “worker”, consultada no Grafana Tempo."),
        ],
        tam=16,
    )

    S.tabela(
        prs,
        "Critério de 2% atendido nos três benchmarks",
        ["Benchmark e métrica", "Malha", "GDL", "Tempo (s)", "Erro L2 (%)"],
        [
            ["Terzaghi (1D): perfis de pressão", "[1,1,32]", "n.d.", "6,27", "0,48"],
            ["Mandel (2D): perfis de pressão", "[48,1,8]", "15.723", "45,69", "0,39"],
            ["Cryer (3D): curva de pressão central", "h = R/8", "8.463", "54,32", "0,98"],
            ["Cryer (3D): perfis radiais", "h = R/8", "8.463", "54,32", "1,13"],
        ],
        larguras=[4.6, 1.9, 1.7, 1.7, 1.9],
        alinhar_direita=(2, 3, 4),
        fonte="Fonte: resultados/{terzaghi, mandel, cryer}/summary.json, artefatos de 09 jul. 2026 "
              "(n.d.: GDL não registrado no artefato de Terzaghi)",
    )

    # Graficos iguais aos da monografia (Figuras 5 e 8), em Arial. Os perfis de
    # Terzaghi e o pico de Cryer sairam do TCC de ES (eram as mesmas imagens do
    # TCC de Data Science) e, por isso, tambem sairam do deck.
    S.figura(
        prs,
        "Cryer: o erro cruza o critério de 2% com o refinamento",
        os.path.join(R, "es", "cryer_convergencia_malha_loglog.png"),
        legenda="Convergência de malha nas duas métricas, de h=R/4 a h=R/8",
        fonte=FONTE_REPO,
    )

    S.figura_com_texto(
        prs,
        "O efeito Mandel-Cryer, capturado no problema de Mandel",
        os.path.join(R, "es", "mandel_pico_mandel_cryer_fem_analitico.png"),
        [
            ("Por que importa.", "A pressão de poro sobe acima do valor inicial antes de "
             "dissipar. Reproduzir isso exige o acoplamento monolítico completo entre "
             "mecânica e fluxo."),
            ("Mandel.", "Pico analítico 1,034; solver 1,033."),
            ("Cryer.", "Pico analítico 1,122; solver 1,134, com convergência monotônica "
             "1,178 → 1,151 → 1,134 no refinamento."),
            ("A leitura arquitetural.", "É justamente o cenário caro que justifica a "
             "coexistência de backends."),
        ],
        fonte=FONTE_REPO,
        largura_fig=6.6,
    )

    S.numeros(
        prs,
        "Verificação arquitetural",
        [
            ("313", "testes executados em contêiner python:3.12-slim, sem FEniCSx, "
                    "PostgreSQL, Redis ou MinIO"),
            ("0", "importações cruzadas entre os quatro contextos, nas doze direções "
                  "possíveis"),
            ("10", "verificações independentes no pipeline de integração contínua"),
        ],
        nota="Fonte: resultados/arquitetura/, coletas de 09 jul. 2026",
    )

    S.marcadores(
        prs,
        "A décima verificação: a física entra no pipeline",
        [
            ("O fluxo.", "Scientific verification executou o solver no contêiner "
             "oficial dolfinx/dolfinx:v0.9.0 em cada solicitação de integração e em "
             "cada publicação na ramificação principal."),
            ("O que exigiu.", "Resíduo relativo abaixo de 0,00000001, erro L2 relativo abaixo "
             "de 1,5% nas três variáveis de saída e queda monotônica do erro com o "
             "refinamento."),
            ("O critério decisivo.", "Poropressão positiva sob compressão, sem ajuste "
             "prévio de sinal. Ele expôs um defeito que a validação anterior escondia, "
             "pois ela invertia o sinal antes de calcular o erro."),
            ("O resultado.", "A execução 34251780818, de 08 set. 2026, aprovou os quatro "
             "casos, com erros de 0,015% a 0,087%."),
        ],
        tam=15,
    )

    # ---------------------------------------------------------------- 4
    S.secao(prs, "4", "A plataforma", "A arquitetura chegando ao usuário")

    # Recorte do visualizador, nao a captura inteira: projetada em 13", a tela
    # completa reduz os rotulos dos paineis laterais a uns quatro pontos, e a
    # banca nao le nem "Groningen". O recorte mantem o solido, as anotacoes de
    # condicao de contorno e a barra de cores (o que a figura precisa provar)
    # a quase o dobro do tamanho aparente.
    S.figura(
        prs,
        "Visualizador tridimensional sobre geometria real de reservatório",
        os.path.join(A, "slides", "se-05-viewer-3d-recorte.png"),
        legenda="Campo de pressão no campo de Groningen, com o plano de corte e as condições de contorno anotadas",
        fonte="Fonte: captura da plataforma Poro3D, versão de julho de 2026",
    )

    S.marcadores(
        prs,
        "Três modos de execução, uma só decisão de configuração",
        [
            ("Local.", "API em localhost:8000, com o “worker” FEniCSx em Docker."),
            ("Túnel.", "A mesma pilha exposta por ngrok ao frontend hospedado."),
            ("Nuvem.", "As rotas do próprio Next.js respondem e o solver analítico é "
             "avaliado no servidor de aplicação, na mesma origem."),
            ("A assimetria é deliberada.", "O cliente parte do modo nuvem e só sonda um "
             "serviço externo quando o usuário já o escolheu: uma instalação pública não "
             "deve, em silêncio, preferir o localhost de quem a acessa."),
        ],
        tam=15,
    )

    # ---------------------------------------------------------------- 5
    S.secao(prs, "5", "O que se conclui", "E o que fica em aberto")

    S.marcadores(
        prs,
        "Limitações e ameaças à validade",
        [
            ("Estudo de caso único.", "A generalização a outros domínios de simulação "
             "exige cautela."),
            ("Medições sem repetição.", "Os tempos foram medidos em máquina única e valem "
             "como ordem de grandeza."),
            ("Procedência dos artefatos.", "As três baterias são de 09 jul. 2026 e "
             "não foram reexecutadas após a correção do sinal da tração, de set. 2026. A "
             "correção não altera os erros: Mandel e Cryer definem o próprio termo de "
             "Neumann, e em Terzaghi a linearidade cancela a inversão simultânea do campo "
             "e da comparação."),
            ("Implantação em nuvem.", "Os fluxos de entrega existem, porém nunca foram "
             "exercitados contra um ambiente real, por ausência de credenciais."),
        ],
        tam=15,
    )

    S.marcadores(
        prs,
        "Conclusões",
        [
            ("Os cinco critérios foram atendidos.", "Quatro contextos sem dependência "
             "cruzada, dois adaptadores sob a mesma porta alternáveis por configuração, "
             "Analytics autônomo, domínio testável sem FEniCSx e erro L2 entre 0,39% e "
             "1,13% nos três benchmarks."),
            ("A tese central se sustenta.", "Padrões consolidados de engenharia de "
             "software aplicam-se com benefício líquido à simulação científica "
             "tridimensional."),
            ("O custo do desacoplamento é real e mensurável.", "Mais artefatos e mais "
             "indireção, em troca de um sistema testável, observável e preparado para "
             "receber novos backends, como operadores neurais, sem reescrita do núcleo."),
        ],
        tam=16,
    )

    S.encerramento(prs)
    _notas(prs)
    _sem_tracos(prs)
    S.salvar(prs, os.path.join(S.TCC, "Apresentacao_TCC_Engenharia_de_Software.pptx"))


# Notas do apresentador, por posicao do slide. Ficam no modo apresentador e
# nunca aparecem na projecao. O tempo somado da cerca de 17 minutos, deixando
# folga na janela usual de 20.
NOTAS = {
    1: "Abertura, 30 s. Nome, título e a frase de enquadramento: este trabalho não é "
       "sobre resolver Biot mais rápido, é sobre como organizar um software que "
       "precisa resolver Biot de três maneiras diferentes.",
    3: "1 min. Deixe o contraste falar: dezenas de minutos contra milissegundos. "
       "Ninguém escolhe um dos três: o sistema real precisa dos três.",
    4: "1 min 30. O ponto a fixar é que o desafio é arquitetural, não numérico. Se a "
       "banca só levar uma frase daqui, é esta.",
    5: "1 min 30. Leia o objetivo e passe rápido pelos cinco critérios: eles voltam "
       "no fim, um a um, e é assim que a defesa fecha o ciclo.",
    7: "1 min. Aponte o domínio no centro e a tecnologia na borda. As setas apontam "
       "para dentro. É a regra de dependência, e ela é verificada por varredura "
       "automatizada, não por convenção.",
    8: "1 min. Não leia a tabela inteira. Diga os quatro nomes e vá direto ao rodapé: "
       "zero importações cruzadas nas doze direções possíveis.",
    9: "2 min. Este é o coração do trabalho. Dê ênfase ao terceiro item: o que a "
        "fábrica NÃO faz. Se perguntarem por que remover a degradação automática, a "
        "resposta é que ela fazia um resultado analítico ocupar, em silêncio, o lugar "
        "de um resultado de elementos finitos.",
    10: "45 s. Os contextos conversam por evento, não por chamada direta. É o que "
        "permite Analytics operar sem conhecer Simulation.",
    12: "1 min. Duas dimensões, porque arquitetura sem número é opinião e número sem "
        "arquitetura não responde à pergunta de pesquisa.",
    13: "1 min 30. O critério era 2%. Os três benchmarks ficaram entre 0,39% e 1,13%. "
        "Se perguntarem da data dos artefatos, ela está nas limitações e a resposta "
        "está pronta.",
    14: "45 s. As duas métricas de Cryer caem com o refinamento e cruzam o critério "
        "de 2% entre as malhas intermediária e fina.",
    15: "1 min 30. O efeito Mandel-Cryer é o argumento mais forte: capturá-lo exige o "
        "acoplamento monolítico completo, e é justamente o cenário caro que justifica "
        "a coexistência de backends.",
    16: "1 min. Três números, três critérios. O 313 responde ao critério de testes sem "
        "FEniCSx; o zero, à regra de dependência.",
    17: "1 min 30. Novidade de setembro. O ponto alto é o critério de sinal: a "
        "validação anterior invertia o sinal antes de comparar, o que tornava um erro "
        "de convenção invisível para a própria validação.",
    19: "1 min. Mostre que a arquitetura chega ao usuário: geometria real de "
        "reservatório, campo de pressão, plano de corte e sondas.",
    20: "1 min. O fecho do argumento: a mesma decisão de configuração que troca o "
        "backend no domínio aparece, na interface, como modo de execução.",
    22: "1 min 30. Antecipe as perguntas difíceis. Declarar a procedência dos "
        "artefatos antes que a banca pergunte é o que separa rigor de defesa "
        "improvisada.",
    23: "1 min 30. Volte aos cinco critérios na ordem em que foram apresentados e "
        "encerre na frase sobre o custo do desacoplamento, que mostra julgamento, "
        "não só resultado.",
    24: "Agradecimento e abertura para perguntas.",
}


def _notas(prs):
    for posicao, texto in NOTAS.items():
        if posicao <= len(prs.slides):
            S.nota(prs.slides[posicao - 1], texto)


def _sem_tracos(prs):
    """Garante que nenhum texto do deck (slides e notas) use travessao,
    meia-risca de pausa ou hifen duplo."""
    textos = []
    for sl in prs.slides:
        for sh in sl.shapes:
            if sh.has_text_frame:
                textos.append(sh.text_frame.text)
            if getattr(sh, "has_table", False) and sh.has_table:
                for row in sh.table.rows:
                    for cell in row.cells:
                        textos.append(cell.text)
        if sl.has_notes_slide:
            textos.append(sl.notes_slide.notes_text_frame.text)
    tudo = "\n".join(textos)
    for traco in ("—", "–", "--"):
        assert traco not in tudo, f"traço proibido no deck: {traco!r}"


if __name__ == "__main__":
    montar()
