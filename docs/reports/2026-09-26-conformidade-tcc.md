# Relatório de conformidade dos TCCs (verificação final)

Data: 26 set. 2026. Branch `work/revisao-final`. Verificação independente, refeita sobre os
arquivos regenerados, das duas monografias do MBA USP/Esalq (turmas 251/252) de Luís Gustavo Picolo
contra a lista de 84 regras extraída do Manual, do guia de Metodologias, dos guias de áreas e linhas e
dos templates oficiais (lista completa em `D:\Temp\tccfinal\regras\checklist.md`).

- ES: `tcc/TCC_Engenharia_de_Software.docx/.pdf`, gerado por `tcc/build_es.py` (Template_TCC_PT)
- DS: `tcc/TCC_Data_Science.docx/.pdf`, gerado por `tcc/build_ds.py` (Template_TCC_ML)
- Decks: `tcc/Apresentacao_TCC_Engenharia_de_Software.pptx/.pdf` e `tcc/Apresentacao_TCC_Data_Science.pptx/.pdf`
- Cópias de entrega: `tcc/entrega/ES/Luís Gustavo Picolo.docx/.pdf` e `tcc/entrega/DS/Luís Gustavo Picolo.docx/.pdf`

## Números conferidos

| Item | ES | DS |
|---|---|---|
| Páginas (PDF do LibreOffice, pypdf) | 30 (teto 30) | 49 (teto 50) |
| Páginas no MS Word | não conferido (automação COM do Word quebrada nesta máquina) | não conferido |
| Título (palavras) | 9 | 12 |
| Resumo (palavras) | 242 | 248 |
| Palavras-chave | 5, nenhuma palavra do título | 5, nenhuma palavra do título |
| Travessão (—) no .docx/PDF | 0 / 0 | 0 / 0 |
| Meia-risca (–) no .docx/PDF | 0 / 0 | 0 / 0 |
| Hífen duplo (--) no .docx/PDF | 0 / 0 | 5 / 5, todos no Código 6 (dvc.yaml, opções reais de linha de comando) |
| Deck: slides; —/–/-- no .pptx (texto, tabelas, notas) e no PDF | 24; 0/0/0 e 0/0/0 | 24; 0/0/0 e 0/0/0 |
| Figuras / tabelas (sequência e chamada antes da inserção) | 1 a 14 / 1 a 7 + Tabela 1 do apêndice | 1 a 31 / 1 a 15 + Tabela 1 do apêndice |
| Citações x referências | 20 referências, todas citadas e todas as citações referenciadas | 21, idem |
| Fontes no PDF | só ArialMT e Arial-BoldMT | Arial; Consolas (código); Liberation Serif e OpenSymbol dentro das 11 equações OMML (renderização do LibreOffice) |
| Cabeçalho | "... especialista em Engenharia de Software - 2026", 8 pt, logo | "... especialista em Data Science e Analytics - 2026", 8 pt, logo |

## Correções feitas nesta verificação (commit "tcc: verificação final de conformidade")

- DS, C03: "10⁻⁸" (caractere sobrescrito Unicode) caía na fonte Segoe UI no PDF; passou a sobrescrito real ("10^-8^").
- DS, C03: "t90 ∝ H²/cv com cv ∝ k" usava OpenSymbol na prosa; frase reescrita ("proporcional a"), com a vírgula quebrada da remoção do travessão corrigida ("controla quando a consolidação ocorre, e não quanto: seu SHAP é...").
- DS, C09/F: linhas em branco duplicadas entre figuras e tabelas consecutivas e antes de subtítulos; `blank()` passou a reaproveitar a linha em branco anterior (a folha de rosto mantém as duas linhas entre título e autores).
- DS, C04: títulos de tabela e linhas "Fonte:" passaram de esquerda para justificado (Manual Tab. 4: todo o texto justificado).
- DS, H04: "MBA" sem definição trocado por "curso de Data Science e Analytics".
- DS, I06/estilo: metadado `comments` ("Gerado por tcc/build_ds.py...") esvaziado, como no ES.
- DS, estilo: três frases com aposto entre vírgulas, sobra da remoção dos travessões, reescritas ("Sob a convenção alternativa (média dos erros L2 por amostra)", "patamares (as médias de folhas)", "O diagnóstico termina com a relação entre a distância à borda e o próprio erro, em vez da incerteza").
- ES, H03: datas "09 jul. 2026" e "08 set. 2026" passaram a "9 jul. 2026" e "8 set. 2026" (texto e deck), no mesmo padrão do DS e do exemplo do Manual.
- ES, estilo: frase com dois-pontos duplos ("... declaradas no próprio artefato: dez reservatórios, cinco deles ... abertos: Groningen ...") reescrita em duas frases; "validada, e sem ambiente Kubernetes" corrigido; apostos da Introdução e do parágrafo de Cryer passaram a parênteses; "A degradação silenciosa fazia..." ganhou marco temporal ("Antes dessa mudança,").
- ES, C11/A08: o Apêndice A citava "Infraestrutura e integração contínua"; corrigido para o subtítulo exato "Infraestrutura como código e integração contínua".
- Regenerados: os dois .docx/.pdf, o deck ES (.pptx/.pdf) e as cópias de entrega. ES segue com 30 páginas e DS com 49.

## Regra x ES x DS

Legenda: ok; FALHA (não conforme no arquivo entregue); n.a. (não se aplica); AUTOR (depende de ação do autor fora dos scripts).

| Regra | ES | DS | Evidência |
|---|---|---|---|
| A01 Template com todos os elementos | ok | ok | builds partem dos templates oficiais (md5 idêntico) |
| A02 Ordem das seções | ok | ok | ES: rosto, título/Resumo/palavras-chave, Introdução, Metodologia, Resultados e Discussão, Conclusão, Referências, Apêndice A. DS: idem com Considerações Iniciais, Implementação..., Conclusões |
| A03 Títulos da temática ML | n.a. | ok | "Considerações Iniciais"; "Implementação de Algoritmos de Machine Learning"; "Conclusões" |
| A04 "Metodologia" (não Material e Métodos) | ok | n.a. | título "Metodologia" |
| A05 p.1 rosto, p.2 título e resumo | ok | ok | quebra de página após endereços; p.2 abre com o título |
| A06 Sem instruções do template | ok | ok | zero "Atenção:", "opcional", "Sumário Executivo", "Titulação", "....." |
| A07 "Agradecimentos" | n.a. | n.a. | seção opcional não usada |
| A08 Apêndice com letra, numeração reiniciada | ok | ok | "Apêndice A. ..."; "Tabela 1." com "deste apêndice" |
| B01 Máx. 30 páginas | ok (30/30) | n.a. | LibreOffice 30; cerca de 1/3 de página livre na p. 29; Word não conferido |
| B02 Máx. 50 páginas (ML) | n.a. | ok (49/50) | pypdf |
| B03 Título até 15 palavras | ok (9) | ok (12) | contagem |
| B04 Resumo até 250 palavras, parágrafo único | ok (242) | ok (248) | contagem |
| B05 3 a 5 palavras-chave | ok (5) | ok (5) | contagem |
| B06 Introdução até 2 páginas | ok | ok | cerca de 1,5 página em ambos (p. 2 a 3) |
| B07 Agradecimentos até 3 linhas | n.a. | n.a. | sem Agradecimentos |
| B08 Conclusão em até 2 parágrafos | n.a. | ok | 2 parágrafos (ES também tem 2) |
| C01 A4 retrato | ok | ok | pgSz 11906 x 16838 |
| C02 Margens 2,5 cm | ok | ok | pgMar 1418 nos quatro lados |
| C03 Arial 11 preta (9 no endereço e paginação) | ok | FALHA parcial | ES: PDF só Arial. DS: prosa, tabelas e legendas em Arial; listagens em Consolas 9 (código exigido pelo Template ML, decisão registrada); as 11 equações OMML declaram Arial no .docx, mas o LibreOffice as desenha em Liberation Serif/OpenSymbol no PDF |
| C04 Justificado; referências à esquerda | ok | ok | jc=both no corpo, legendas, títulos de tabela e fontes; referências à esquerda |
| C05 Recuo 1,25 cm (exceto Resumo e referências) | ok | ok | firstLine 1,25 cm; Resumo e referências sem recuo |
| C06 Espaçamentos 1,0/1,5 | ok | ok | rosto, resumo, legendas, tabelas e referências 1,0; seções 1,5 |
| C07 Paginação árabe, inferior direita, 9 pt, desde a p.1 | ok | ok | campo PAGE à direita, 9 pt, pgNumType start=1, sem titlePg |
| C08 Cabeçalho com curso, ano e logo | ok | ok | hífen simples (texto do Manual 16.1), 8 pt, logo presente |
| C09 Títulos em negrito, sem numeração, linha em branco antes e depois | ok | ok | varredura; DS sem brancos duplicados após a correção |
| C10 Subtítulos negrito, recuo 1,25 cm, nenhum na Introdução | ok | ok | varredura |
| C11 Subtítulos de R&D iguais aos da Metodologia | ok (7) | ok (8) | listas idênticas e na mesma ordem |
| D01 Título em caixa de sentença, negrito, centralizado | ok | ok | "Arquitetura hexagonal para simulador de poroelasticidade 3D com FEniCSx"; "Modelos neurais para poroelasticidade 3D a partir de simulações geradas no FEniCSx" |
| D02 Título sem "Estudo de/Análise de..." | ok | ok | nenhuma expressão vetada; ambos descritivos (mudar é decisão do autor e do orientador, título fica definitivo e consta do FDE) |
| D03 Título idêntico na rosto e na p.2 | ok | ok | 2 ocorrências idênticas |
| D04 Autores: estudante e orientador, ";", sobrescrito e asterisco | ok | ok | "Luís Gustavo Picolo¹*; Eduardo Mendes²" / "...; Thiago Gentil Ramires²" (confirmar nome completo do orientador ES no MBX) |
| D05 Endereços: titulação, instituição, "E-mail:" | FALHA | FALHA | ES: "² Professor orientador do MBA em Engenharia de Software USP/Esalq", sem titulação e sem e-mail. DS: "² Doutor. Universidade Tecnológica Federal do Paraná", sem e-mail. Dados não existem no repositório e não foram inventados |
| D06 Formatação do Resumo | ok | ok | negrito, esquerda, branco antes e depois, 1,0, sem recuo, justificado |
| D07 Sequência do Resumo | ok | ok | problema, objetivo, método, resultados, conclusão; DS termina na utilidade para decisão |
| D08 Resumo no pretérito, sem citações e sem frases vetadas | ok | ok | nenhuma chamada autor-ano; frases vetadas ausentes |
| D09 Palavras-chave | ok | ok | negrito, ";" e ponto final; nenhuma palavra do título |
| D10 Abstract | n.a. | n.a. | não incluído (opcional) |
| E01 Objetivo no último parágrafo da Introdução | ok | ok | último parágrafo inicia "O objetivo deste trabalho foi..." |
| E02 Introdução sem listas, figuras, tabelas | ok | ok | varredura |
| E03 Considerações Iniciais (finalidade do algoritmo, limitações) | n.a. | ok | "análise supervisionada de regressão... aprendizado profundo"; limitação declarada |
| E04 Metodologia no pretérito e impessoal | ok | ok | sem 1ª pessoa (o único "nós" do DS é "33 nós" da malha) |
| E05 Estudo de caso declarado e caracterizado | ok | n.a. | "delineada como estudo de caso único (Gil, 2002)" |
| E06 Dataset e código comentado | n.a. | ok | Códigos 1 a 6 com comentários |
| E07 Dados simulados descritos em detalhe | n.a. | ok | Tabela 1 (faixas e distribuições), LHS semente 42, 500 simulações, malha, passos, partição 70/15/15 |
| E08 R&D com literatura e limitações | ok | ok | comparação com Vernon, Evans, Logg; Li, Raissi, Gal e Ghahramani, Rasmussen e Williams |
| E09 Sem "Verificou-se" etc. | ok | ok | busca textual: zero |
| E10 Sem quadros; Conclusão sem figuras | ok | ok | zero "Quadro" |
| E11 Conclusão sucinta, com limitações e trabalhos futuros | ok | ok | 2 parágrafos, sem citações, figuras ou tabelas |
| E12 Agradecimentos sem nomes não autorizados | n.a. | n.a. | sem Agradecimentos |
| F01 Figura citada no parágrafo anterior | ok | ok | script: todas citadas antes da inserção |
| F02 Legenda e "Fonte:" sem ponto final e coerentes com a seção | ok | ok | Metodologia "Dados originais", R&D "Resultados originais" |
| F03 Painéis com letras sem parênteses | ok | ok | DS: A a F nos painéis; legendas citam por letra |
| F04 Gráficos sem grade, título interno | ok | ok | renders em Arial; ressalva DS: Figura 4 (espectro SVD) ainda em DejaVu Sans, pois o HDF5 de origem não está no host |
| F05 Tabelas nativas, logo após a chamada | ok | ok | todas w:tbl |
| F06 Título acima, fonte abaixo, sem negrito e sem cores | ok | ok | varredura |
| F07 Alinhamentos e bordas | ok | ok | 1ª coluna à esquerda, cabeçalhos centralizados, números à direita, só bordas horizontais |
| F08 Tabelas que quebram página | ok | ok | cantSplit e keep_together; nenhuma tabela quebra |
| F09 Equações no editor, numeradas, "eq. (N)", "em que:" | n.a. | ok com ressalva | 11 equações OMML, chamada "eq. (N)" e "em que:" em minúscula; fonte no PDF ver C03 |
| G01 Formato autor-data | ok | ok | "e" entre dois autores, "et al." sem itálico, [CNS] na 1ª citação (ES) |
| G02 Várias obras em ordem alfabética | ok | ok | ex.: "(Cryer, 1963; Mandel, 1953; Terzaghi, 1943)" |
| G03 Sem citação direta e sem "apud" | ok | ok | zero "apud" |
| G04 Citações x referências 1:1 | ok (20/20) | ok (21/21) | cruzamento por script e conferência manual |
| G05 Fontes científicas | ok com ressalva | ok com ressalva | Baratta et al. (2023) é registro Zenodo (citação oficial do DOLFINx); conjuntos de dados online (Equinor, Osinga e Leeuwenburgh) são fonte dos dados, não de argumentação |
| G06 Formatação da lista | ok | ok | ordem alfabética, linha em branco entre entradas, 1,0, esquerda, sem negrito |
| G07 Modelos de referência | ok | ok | artigos "v(n): p-p" com hífen; anais "In: ... Anais..."; legislação modelo 19.5 |
| H01 3ª pessoa, pretérito, norma culta | ok | ok | leitura de todos os parágrafos |
| H02 Estrangeirismos entre aspas, itálico só no latim | ok | ok | aspas curvas; único itálico: "a priori" (DS) |
| H03 SI, vírgula decimal, 0 a 10 por extenso, datas | ok | ok | datas "9 jul. 2026", "24 maio 2016"; "req s-1" com sobrescrito; único ponto decimal é "python:3.12-slim" (identificador) |
| H04 Siglas por extenso com [SIGLA] na 1ª ocorrência | ok | ok | varredura; DS sem "MBA" indefinido |
| H05 Português | ok | ok | |
| H06 Nome de empresa com dados públicos | ok | ok | operadoras citadas com a fonte pública referenciada |
| H07 Sem —, – e -- (exigência do autor) | ok (0/0/0) | ok (0/0/5 em código) | contagem em parágrafos, células, OMML, cabeçalho, metadados, PDF e decks |
| I01 FDE em PDF | AUTOR | AUTOR | anexar o PDF do FDE de cada TCC |
| I02 Fundamentação ética | ok | ok | CNS 510/2016, art. 1º, par. único, incisos II e III (ES) / III (DS) |
| I03 Integridade e Turnitin | AUTOR | AUTOR | similaridade não medida aqui |
| I04 Ineditismo ES x DS | ok | ok | figuras idênticas removidas; cada TCC tem pergunta, delineamento e resultados próprios; texto comum (Biot, FEniCSx, Terzaghi) reescrito; medir similaridade ES x DS antes de entregar |
| I05 Sem coorientador | ok | ok | |
| I06 IA generativa | n.a. | n.a. | nenhum documento oficial trata do tema |
| J01 Delineamento aceito e declarado | ok | ok | estudo de caso único / implementação de ML com dados simulados |
| J02 Linha de pesquisa ES | ok | n.a. | Back-end (padrões de projeto, DDD, arquitetura limpa, injeção de dependência); Infraestrutura e DevOps |
| J03 Linha de pesquisa DSA | n.a. | ok | aprendizado supervisionado, redes neurais e modelos de simulação |
| K01 Arquivo com o nome completo | ok | ok | `tcc/entrega/{ES,DS}/Luís Gustavo Picolo.docx/.pdf`, atualizados nesta verificação |
| K02 Slides no Template da Apresentação | AUTOR | AUTOR | template oficial não está na pasta de documentos; decks só com conteúdo do TCC, Arial, 24 slides |
| K03 Defesa (20 min) | AUTOR | AUTOR | ensaio cronometrado |

Totais (84 regras): ES com 66 ok, 1 FALHA (D05), 13 n.a. e 4 AUTOR. DS com 69 ok, 2 FALHA (D05; C03 nas equações do PDF), 9 n.a. e 4 AUTOR.

## Termo de Anuência e fluxo de caixa

- Termo de Anuência: não se aplica a nenhum dos dois. Não há dados internos, questionário, entrevista nem banco restrito, e os datasets de reservatório são públicos e referenciados (Manual p. 16-17).
- Planilha de fluxo de caixa: não se aplica, porque nenhum dos TCCs é de viabilidade econômica (Manual p. 26-27).

## Entregáveis (um conjunto por MBX)

1. TCC em .docx e .pdf com o nome completo: `tcc/entrega/ES/Luís Gustavo Picolo.*` (MBX de Engenharia de Software) e `tcc/entrega/DS/Luís Gustavo Picolo.*` (MBX de Data Science e Analytics).
2. PDF do resultado do FDE de cada TCC (não houve CEP).
3. Apresentação em PDF no Template da Apresentação: `tcc/Apresentacao_TCC_*.pdf`.
4. Não se aplicam: Termo de Anuência, Termo de Compromisso de Utilização de Dados e planilha de fluxo de caixa.

## O que o autor precisa fazer à mão

1. Bloqueante (D05): preencher em `tcc/build_es.py` a titulação e o e-mail do orientador Eduardo Mendes (ORIENTADOR_TITULACAO e ORIENTADOR_EMAIL) e em `tcc/build_ds.py` o e-mail do orientador Thiago Gentil Ramires (ORIENTADOR_EMAIL), confirmando também "Doutor" e "Universidade Tecnológica Federal do Paraná". Depois rodar `python tcc/build_es.py`, `python tcc/build_ds.py`, `python tcc/export_pdf.py es ds` e copiar de novo os quatro arquivos para `tcc/entrega/`. Confirmar no MBX o nome completo do orientador do ES.
2. Abrir os dois .docx no MS Word antes do upload e conferir a contagem de páginas (ES tem 30 de 30 no LibreOffice, com cerca de 1/3 de página de folga na p. 29). A automação do Word falhou nesta máquina (TYPE_E_CANTLOADLIBRARY e Documents.Open), então a paginação do Word não foi verificada.
3. No Word, conferir a aparência das 11 equações do DS. No PDF gerado pelo LibreOffice elas saem em Liberation Serif. Se a banca exigir Arial também nas equações, exportar o PDF pelo Word ou ajustar a fonte das equações no próprio Word.
4. Obter a revisão do orientador de cada curso antes do prazo (Manual p. 6 e 26). Não há assinatura exigida no TCC.
5. Gerar/atualizar o PDF do FDE de cada TCC; decidir com o orientador se a mudança só de caixa do título e a menção aos dados públicos obrigam a refazer o FDE.
6. Rodar a verificação de similaridade (Turnitin ou equivalente), inclusive ES contra DS, antes da entrega.
7. Conferir os decks contra o Template da Apresentação oficial do MBX (não está em `D:\Downloads\TCC Final MBAs`) e ensaiar a defesa em 20 min.
8. Fazer o upload no MBX de cada curso (TCC .docx + .pdf + FDE; slides em PDF no prazo). Depois do envio não é possível substituir arquivos.

## Pendências registradas, sem ação possível no script

- Capturas de interface (ex.: Figura 12 do ES) ainda exibem "—" e "--" dentro da imagem da UI. É imagem, não texto da monografia.
- DS Figura 4 em DejaVu Sans (sem o HDF5 de origem no host para re-renderizar).
- Baratta et al. (2023) continua como registro Zenodo, que é a citação oficial do DOLFINx.
- Títulos continuam descritivos (D02). Qualquer mudança precisa do orientador, porque o título entregue é definitivo.
