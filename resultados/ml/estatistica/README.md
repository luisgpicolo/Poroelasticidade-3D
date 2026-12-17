# Análises estatísticas da versão revisada do TCC de Data Science

Duas análises acrescentadas na revisão de dez. 2026. Nenhuma altera os modelos
nem os resultados publicados em `resultados/ml/comparacao`: elas medem a
incerteza desses resultados.

| Arquivo | O que mede | Tempo |
|---|---|---|
| `analise_teste.py` → `analise_teste.json` | Variação devida à escolha dos 75 cenários de teste | menos de 1 min |
| `repeticoes_treino.py` → `repeticoes_treino.json` | Variação devida ao treinamento de GP, MLP e RF | cerca de 25 min |

## `analise_teste.py`

Usa só as previsões já guardadas (`tcc-assets/renders/_data/ml_render_data.npz`)
e os resumos dos modelos. Nenhum modelo é treinado.

- Intervalos de confiança de 95% por reamostragem pareada dos 75 cenários
  (10.000 reamostras, semente 42), para o erro L2 global de cada variável e o
  agregado.
- Testes de Friedman e de Wilcoxon pareado, com correção de Holm, sobre os erros
  por cenário.
- Correlações de Spearman entre a incerteza do GP e do FNO e a proximidade da
  borda do domínio, e métricas complementares usadas no texto.

```bash
pip install numpy scipy
python resultados/ml/estatistica/analise_teste.py
```

## `repeticoes_treino.py`

Repete dez vezes o treinamento final dos modelos de campo de
`backend/solver/hpo_classical.py`, com os hiperparâmetros já selecionados.

- **A:** muda só a semente do modelo (0 a 9), com os mesmos 350 cenários de treino.
- **B:** sorteia 350 cenários entre os 425 de treino e validação, com a semente 42 no modelo.
- **C:** diagnóstico, não é o procedimento publicado. Só a MLP, nas repetições
  de A e de B, com paciência de 100 épocas na parada antecipada em vez de 30.

A avaliação é sempre contra os campos MEF dos 75 cenários de teste. O HDF5 com
os 500 campos MEF não está no repositório, por isso os campos de treino são
recalculados pela série de Terzaghi com os mesmos 50 passos de Euler implícito.
A diferença contra o MEF, de até 0,02%, é gravada no JSON, e o script para se as
entradas ou os campos não conferirem.

```bash
pip install numpy scipy scikit-learn==1.9.0 threadpoolctl
python resultados/ml/estatistica/repeticoes_treino.py --repo . \
    --saida resultados/ml/estatistica/repeticoes_treino.json
```

### Principais resultados

- O GP teve o menor erro nas 20 repetições, em todas as variáveis.
- GP e RF variaram pouco: agregado do GP entre 0,17% e 0,21%; da RF, entre 5,46% e 6,59%.
- A MLP falhou no deslocamento em 4 das 20 repetições (sementes 0 e 2 em A, 5 e 9
  em B). A parada antecipada encerrou o treino entre as épocas 78 e 110, contra
  875 ou mais nas demais, e o erro passou de cerca de 2% para mais de 30%.
  A validação acusa a falha. No diagnóstico C, nenhuma das 20 repetições falhou.

### Limites

- Hiperparâmetros fixos: a variação da busca não foi medida.
- Em B, dois treinos compartilham em média 289 dos 350 cenários, então as
  repetições não são independentes e os valores-p são descritivos.
- PINN e FNO não foram repetidos (exigem DeepXDE/PyTorch e horas de treino).
- Os tempos dependem da máquina.
