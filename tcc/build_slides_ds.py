# -*- coding: utf-8 -*-
"""Monta a apresentacao de defesa do TCC de Data Science e Analytics.

    python tcc/build_slides_ds.py

Todo numero vem do proprio TCC_Data_Science.docx e dos artefatos que ele cita
em resultados/ml/. Nenhum foi arredondado para caber no slide.

Roteiro para 15 a 20 minutos: problema, dados, modelos, resultados, fecho. As
figuras sao as mesmas do documento, o que deixa a banca reconhecer de imediato
o grafico que ja leu.
"""
import os

import slides_comum as S

TITULO = "Modelos Neurais para Poroelasticidade 3D a partir de Simulações Geradas no FEniCSx"
ALUNO = "Luís Gustavo Picolo"
ORIENTADOR = "Orientador: Thiago Gentil Ramires"

R = S.RENDERS
A = S.ASSETS
FONTE_REPO = "Fonte: resultados originais da pesquisa — github.com/luisgpicolo/Poroelasticidade-3D"


def montar():
    prs = S.abrir()
    S.capa(prs, TITULO, ALUNO, ORIENTADOR)

    # ---------------------------------------------------------------- 1
    S.secao(prs, "1", "O problema", "Alta fidelidade custa tempo que o estudo paramétrico não tem")

    S.numeros(
        prs,
        "O gargalo, em números",
        [
            ("11,98 s", "por amostra do conjunto de treinamento, na malha de referência "
                        "[4,4,32] com 50 passos"),
            ("10–60 min", "por cenário tridimensional completo em elementos finitos"),
            ("500", "simulações necessárias só para cobrir o espaço de cinco parâmetros"),
        ],
        nota="Fonte: geração do conjunto de dados; Baratta et al. (2023)",
    )

    S.marcadores(
        prs,
        "A proposta, e o que ela precisa provar",
        [
            ("A ideia não é nova.", "Substituir o solver por um modelo aprendido é linha "
             "estabelecida desde os operadores neurais de Fourier e as redes informadas "
             "pela física."),
            ("A lacuna é a comparação.", "Falta literatura que confronte sistematicamente "
             "famílias diferentes — operadores neurais, redes com física e métodos "
             "clássicos — no mesmo problema tridimensional de Biot, com dados de um "
             "solver validado."),
            ("O que um substituto precisa entregar.", "Acurácia, sim, mas também incerteza "
             "confiável, explicação coerente com a física e um caminho reprodutível da "
             "geração do dado ao modelo publicado."),
        ],
    )

    S.marcadores(
        prs,
        "Objetivo e critérios de êxito",
        [
            ("Objetivo", "treinar, comparar e validar modelos substitutos de aprendizado "
             "de máquina para as equações de Biot em três dimensões, com dados gerados no "
             "FEniCSx."),
            ("i", "treinar e comparar ao menos cinco abordagens — FNO, PINN, GP, MLP e RF "
                  "— por R², erro L2 relativo, MAE, RMSE e tempo de inferência"),
            ("ii", "validar os modelos contra as soluções de Terzaghi, Mandel e Cryer"),
            ("iii", "quantificar a influência dos parâmetros com índices de Sobol"),
            ("iv", "garantir a reprodutibilidade integral do pipeline, da geração do dado "
                   "ao rastreamento de experimentos"),
        ],
        tam=15,
    )

    # ---------------------------------------------------------------- 2
    S.secao(prs, "2", "Os dados", "De onde vem cada campo que o modelo aprendeu")

    S.figura(
        prs,
        "Pipeline, da geração das simulações à análise dos modelos",
        os.path.join(A, "ds-00-pipeline.png"),
        fonte=FONTE_REPO,
    )

    # A matriz de pares do hipercubo latino ficou fora do roteiro. Sao cinco por
    # cinco paineis numa figura quase quadrada: projetada, cada painel vira um
    # selo de um centimetro e os numeros dos eixos somem. A mensagem dela — 500
    # pontos com cobertura uniforme — cabe numa frase do slide seguinte, e a
    # figura continua no documento para quem quiser conferir de perto.

    S.marcadores(
        prs,
        "Geração e particionamento do conjunto",
        [
            ("Cinco parâmetros constitutivos.", "Módulo de Young, coeficiente de Poisson, "
             "permeabilidade intrínseca, coeficiente de Biot e porosidade, amostrados por "
             "hipercubo latino em faixas fisicamente plausíveis."),
            ("Três campos de saída.", "Pressão de poro, deslocamento vertical e tensão de "
             "von Mises, ao longo do tempo, na malha [4,4,32]."),
            ("Partição 70/15/15.", "Treinamento, validação e teste, com o conjunto de "
             "teste tocado uma única vez, ao fim."),
            ("Versionado de ponta a ponta.", "Armazenamento em HDF5 convertido para Zarr, "
             "versionamento por DVC e artefatos em MinIO, com experimentos rastreados no "
             "MLflow."),
        ],
        tam=15,
    )

    S.marcadores(
        prs,
        "O gerador foi validado antes de gerar",
        [
            ("Terzaghi (1D).", "erro L2 de 0,48% na malha [1,1,32]."),
            ("Mandel (2D).", "erro L2 de 0,39% na malha [48,1,8], com 15.723 graus de "
             "liberdade."),
            ("Cryer (3D).", "0,98% na curva de pressão central e 1,13% nos perfis radiais, "
             "com h = R/8."),
            ("Por que isso vem antes de tudo.", "Todo campo aprendido pelos modelos deriva "
             "de um gerador com erro conhecido e controlado. Sem esse passo, a acurácia "
             "dos substitutos mediria apenas a fidelidade a um gerador desconhecido."),
        ],
        tam=16,
    )

    S.figura_com_texto(
        prs,
        "A estrutura efetiva dos dados é de baixa dimensão",
        os.path.join(R, "ml_svd_espectro_campos.png"),
        [
            ("O que o espectro mostra.", "Os valores singulares dos campos caem várias "
             "ordens de grandeza nos primeiros modos."),
            ("A consequência prática.", "Uma redução por componentes principais captura "
             "quase toda a variedade, e métodos de núcleo passam a competir de igual para "
             "igual com operadores neurais."),
            ("Guarde esta figura.", "Ela explica, mais adiante, por que o processo "
             "gaussiano venceu."),
        ],
        fonte=FONTE_REPO,
        largura_fig=6.6,
    )

    # ---------------------------------------------------------------- 3
    S.secao(prs, "3", "Os modelos", "Cinco abordagens, dois mundos")

    S.marcadores(
        prs,
        "As cinco abordagens comparadas",
        [
            ("FNO — Operador Neural de Fourier.", "Aprende o mapeamento no domínio "
             "espectral, filtrando os modos de menor frequência."),
            ("PINN — rede informada pela física.", "Soma ao erro nos dados o resíduo das "
             "próprias equações de Biot."),
            ("GP — processo gaussiano.", "Método de núcleo sobre componentes principais, "
             "com variância posterior nativa."),
            ("MLP — perceptron multicamadas.", "Linha de base neural densa, mesmo "
             "pré-processamento."),
            ("RF — floresta aleatória.", "Linha de base interpretável, com importância de "
             "atributos."),
        ],
        tam=15,
    )

    # ---------------------------------------------------------------- 4
    S.secao(prs, "4", "Os resultados", "Quem acertou, quão rápido, e com que confiança")

    S.tabela(
        prs,
        "Os cinco aprovados, e a distância entre eles",
        ["Modelo", "R² agregado", "L2 agregado (%)", "Tempo (ms)", "Aceleração", "Aprovado"],
        [
            ["GP", "0,9999", "0,21", "2,6", "4.559 ×", "✓ Sim"],
            ["MLP", "0,9996", "1,22", "2,7", "4.494 ×", "✓ Sim"],
            ["PINN", "0,9991", "1,69", "9,5", "1.260 ×", "✓ Sim"],
            ["FNO", "0,9901", "5,69", "220,8", "54 ×", "✓ Sim"],
            ["RF", "0,9897", "6,21", "567,3", "21 ×", "✓ Sim"],
        ],
        larguras=[1.6, 2.0, 2.4, 1.8, 2.0, 1.6],
        alinhar_direita=(1, 2, 3, 4),
        tam=14,
        fonte="Critérios definidos antes da avaliação: R² ≥ 0,90 e erro L2 relativo ≤ 10% por "
              "variável. Aceleração sobre os 11,98 s por amostra do solver.",
    )

    # O grafico de barras de R² e L2 por variavel saiu do roteiro por um defeito
    # da propria figura: no painel da esquerda a legenda e desenhada POR CIMA das
    # barras de PINN e FNO, sem fundo opaco, e as cores atravessam o texto. Alem
    # disso ele ordena os modelos de forma diferente da tabela do slide anterior,
    # o que faria a banca comparar duas telas com ordens trocadas. A tabela ja
    # carrega os mesmos numeros, com mais precisao.

    S.figura_com_texto(
        prs,
        "A fronteira de Pareto entre acurácia e tempo",
        os.path.join(R, "ml_pareto_acuracia_tempo.png"),
        [
            ("O processo gaussiano domina.", "Menor erro agregado e um dos menores tempos "
             "de inferência, ao mesmo tempo."),
            ("O operador neural não compensa aqui.", "Custa duas ordens de grandeza mais "
             "tempo por amostra para um erro maior — consequência direta da baixa dimensão "
             "efetiva vista no espectro."),
            ("A leitura para engenharia.", "Com orçamento de dados limitado e estrutura de "
             "baixa dimensão, o método clássico é a primeira escolha."),
        ],
        fonte=FONTE_REPO,
        largura_fig=6.6,
    )

    S.numeros(
        prs,
        "O modelo vencedor, em três medidas",
        [
            ("0,21%", "erro L2 relativo agregado sobre as três variáveis de saída"),
            ("4.559 ×", "aceleração sobre o solver de elementos finitos"),
            ("227 Pa", "erro absoluto médio de pressão, ou 0,02% da carga aplicada de 1 MPa"),
        ],
        nota=FONTE_REPO,
    )

    S.figura(
        prs,
        "A incerteza do processo gaussiano acompanha os perfis",
        os.path.join(R, "ml_uq_perfis_bandas_gp.png"),
        legenda="Perfis previstos com bandas de ±2 desvios-padrão contra a referência de elementos finitos",
        fonte=FONTE_REPO,
    )

    S.figura_com_texto(
        prs,
        "A incerteza é informativa, não decorativa",
        os.path.join(R, "ml_uq_incerteza_vs_distancia_escalares.png"),
        [
            ("Cresce onde deve crescer.", "O desvio-padrão posterior aumenta com a "
             "distância à borda do domínio de treinamento, com correlações de Spearman "
             "de 0,62 a 0,82."),
            ("E é calibrada.", "A cobertura empírica acompanha o nível nominal em duas das "
             "três variáveis."),
            ("Por que importa.", "Um substituto que não sabe quando não sabe não pode "
             "apoiar decisão de engenharia."),
        ],
        fonte=FONTE_REPO,
        largura_fig=6.6,
    )

    S.figura_com_texto(
        prs,
        "O modelo aprendeu a física, não correlações da amostragem",
        os.path.join(R, "ml_xai_shap_vs_analitico.png"),
        [
            ("O teste.", "Comparar a importância global SHAP do substituto com a "
             "sensibilidade derivada das fórmulas fechadas da consolidação, sob o mesmo "
             "protocolo."),
            ("O resultado.", "Diferenças abaixo de 0,005 década em todas as variáveis e "
             "alvos, para o processo gaussiano."),
            ("A conclusão.", "A concordância é quantitativa, não apenas ordinal."),
        ],
        fonte=FONTE_REPO,
        largura_fig=6.6,
    )

    S.figura_com_texto(
        prs,
        "Sensibilidade de Sobol: a definição do alvo muda quem manda",
        os.path.join(R, "ml_sobol_tornado.png"),
        [
            ("Módulo de Young domina", "o recalque e o pico de pressão."),
            ("Permeabilidade domina", "o tempo de consolidação, e não altera o pico de "
             "pressão."),
            ("A advertência.", "Adimensionalizar o tempo redistribui a influência dos "
             "parâmetros — formular um estudo paramétrico sem notar isso leva a conclusões "
             "invertidas."),
        ],
        fonte=FONTE_REPO,
        largura_fig=6.6,
    )

    # ---------------------------------------------------------------- 5
    S.secao(prs, "5", "O que se conclui", "E o que fica em aberto")

    S.marcadores(
        prs,
        "Limitações",
        [
            ("Uma geometria só.", "Coluna lateralmente confinada e uma linha de sondagem; "
             "geometrias arbitrárias exigem novo conjunto de dados — e é nesse regime que "
             "se espera o operador neural recuperar vantagem."),
            ("A grade temporal comum", "colapsou a variedade de campos para baixa dimensão "
             "e transferiu parte da estrutura de sensibilidade para a definição dos alvos."),
            ("MC Dropout não serviu", "como quantificador de incerteza neste problema."),
            ("Tempos medidos em CPU.", "Em GPU a vantagem relativa do operador neural "
             "tende a crescer com o tamanho do lote."),
            ("Procedência.", "O conjunto e os cinco modelos são anteriores à correção de "
             "física de setembro de 2026 e não foram retreinados; as métricas relativas "
             "não mudam, porque referência e predição vêm do mesmo conjunto."),
        ],
        tam=14,
    )

    S.marcadores(
        prs,
        "Conclusões",
        [
            ("Os cinco modelos foram aprovados.", "R² ≥ 0,90 e erro L2 ≤ 10% por variável, "
             "superando a exigência mínima de dois."),
            ("O processo gaussiano dominou a fronteira.", "Erro agregado de 0,21% com "
             "aceleração de 4.559 vezes, incerteza correlacionada à distância da borda e "
             "explicações coerentes com a física de Biot."),
            ("A recomendação de engenharia.", "Em problemas paramétricos de baixa dimensão "
             "efetiva e orçamento de dados limitado, métodos clássicos com incerteza "
             "nativa devem ser a primeira escolha; operadores neurais ficam para famílias "
             "de maior riqueza espectral e conjuntos maiores."),
            ("O pipeline é auditável.", "Dados, treinamentos, métricas e artefatos "
             "versionados e rastreados permitem reproduzir cada resultado reportado."),
        ],
        tam=14,
    )

    S.encerramento(prs)
    _notas(prs)
    S.salvar(prs, os.path.join(S.TCC, "Apresentacao_TCC_Data_Science.pptx"))


# Notas do apresentador, por posicao do slide. Somam cerca de 16 minutos.
NOTAS = {
    1: "Abertura, 30 s. Nome, título e o enquadramento: o trabalho compara cinco "
       "famílias de substitutos no mesmo problema, com dados de um solver validado — "
       "e a comparação, não o modelo, é a contribuição.",
    3: "1 min. O gargalo em números. Doze segundos por amostra parece pouco até "
       "multiplicar por quinhentas amostras, e isso é só o conjunto de treinamento.",
    4: "1 min 30. Deixe claro o que separa este trabalho da literatura: não é propor "
       "um modelo novo, é comparar famílias diferentes sob o mesmo protocolo, com "
       "incerteza e explicação, e não só acurácia.",
    5: "1 min 30. Os quatro critérios de êxito. Eles voltam no fecho, um a um.",
    7: "45 s. O caminho completo do dado, da simulação ao modelo publicado. Aponte "
       "que cada etapa é versionada.",
    8: "1 min 30. Cinco parâmetros de entrada, três campos de saída, partição "
       "70/15/15, amostrados por hipercubo latino. O ponto a fixar é a disciplina: o "
       "conjunto de teste só foi aberto no fim.",
    9: "1 min 30. Este slide vem antes dos modelos de propósito. Sem um gerador "
       "validado, a acurácia dos substitutos mediria apenas a fidelidade a um "
       "gerador desconhecido.",
    10: "1 min 30. Guarde esta figura: o espectro cai várias ordens de grandeza nos "
        "primeiros modos. É a explicação física do resultado que vem a seguir.",
    12: "1 min 30. Apresente as cinco em dois blocos: dois aprendem operadores, três "
        "são métodos de regressão sobre componentes principais.",
    14: "2 min. O slide central. Todos os cinco passaram, mas a distância entre eles é "
        "de uma ordem de grandeza em erro e de duas em tempo. Deixe a banca ler a "
        "coluna de aceleração.",
    15: "1 min 30. O Pareto responde à pergunta prática. Diga por que o operador "
        "neural não compensa aqui e ligue de volta ao espectro de valores singulares.",
    16: "1 min. Traduza o erro para unidade física: 227 pascal sobre uma carga de um "
        "megapascal são dois centésimos de por cento.",
    17: "45 s. As bandas acompanham o perfil em toda a coluna.",
    18: "1 min 30. A incerteza cresce com a distância à borda do domínio de "
        "treinamento, com correlação de Spearman entre 0,62 e 0,82. Um substituto que "
        "não sabe quando não sabe não apoia decisão.",
    19: "1 min 30. Talvez o resultado mais bonito: a importância aprendida bate com a "
        "sensibilidade derivada da fórmula fechada, com diferença abaixo de 0,005 "
        "década. Não é concordância de ordem, é de valor.",
    20: "1 min 30. A advertência metodológica: a permeabilidade não altera o pico de "
        "pressão, mas domina o tempo de consolidação. Adimensionalizar o tempo "
        "redistribui a influência dos parâmetros.",
    22: "1 min 30. Limitações declaradas antes de perguntarem. A primeira é a mais "
        "importante: uma geometria só, e é justamente no regime mais rico que se "
        "espera o operador neural recuperar vantagem.",
    23: "1 min 30. Feche pela recomendação de engenharia, não pela tabela: método "
        "clássico com incerteza nativa primeiro; operador neural quando o problema "
        "tiver riqueza espectral e dados para sustentá-lo.",
    24: "Agradecimento e abertura para perguntas.",
}


def _notas(prs):
    for posicao, texto in NOTAS.items():
        if posicao <= len(prs.slides):
            S.nota(prs.slides[posicao - 1], texto)


if __name__ == "__main__":
    montar()
