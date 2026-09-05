# Auditoria científica e de apresentação — Poro3D
Data: 5 de setembro de 2026.

## Conclusão
Foram encontrados e corrigidos defeitos reais de cálculo, identificação do método e apresentação. A comparação com FEniCSx/DOLFINx real passou para a consolidação confinada com Tet10/P1 e Hex27/Q1. Isso não constitui garantia de 100% para quaisquer geometrias, materiais, condições de contorno ou módulos do projeto.

O hero agora inclui Utsira, Skade, Gassum e Statfjord, além dos cinco mapas anteriores. São formações regionais do atlas de armazenamento de CO₂; não equivalem a modelos completos de campos produtores. O rodapé identifica Luís Gustavo Picolo, Petroleum Engineer · University of São Paulo, e os MBAs em andamento já descritos no projeto (Software Engineering e Data Science & Analytics · USP/ESALQ).

## Defeitos corrigidos
| Problema encontrado | Correção |
|---|---|
| Pressão inicial confundida com a carga aplicada, armazenamento calculado com módulo volumétrico drenado em caminhos alternativos | Pressão inicial γP₀ e armazenamento confinado, com compressibilidade do fluido e dos grãos |
| Série de Fourier curta, oscilação inicial e corte artificial de pressão | Condição inicial exata, solução por função erro em tempos pequenos e série com cauda limitada nos demais tempos |
| Arredondamento dos campos e tempos eliminava valores pequenos | Valores calculados mantidos em precisão de ponto flutuante |
| Espessura mínima artificial; espessuras positivas do atlas arredondadas a zero | Remoção do piso artificial dos mapas reais e regeneração dos quatro mapas com precisão da fonte |
| Von Mises aproximado por gradiente de pressão e parcelas sem fundamento físico no executável alternativo | Remoção desse executável duplicado; CLI e worker usam o mesmo BiotSolver e o tensor de tensões |
| Tração no fundo tinha sentido de tração mecânica, embora fosse anunciada como compressão | Tração +P₀ e_z em z=0, compatível com σzz=-P₀ e normal exterior -e_z |
| Validações invertiam o sinal FEM para coincidir com a referência | Comparação preserva os valores assinados, sem ajuste de sinal |
| Exportação FEM reduzia nós quadráticos a lineares e perdia o sinal de deslocamento | Exportação dos graus de liberdade P2/Q2; u_z assinado; pressão P1/Q1 avaliada nesses nós |
| Falhas no cálculo/exportação de tensão podiam virar zeros | Falhas explícitas; verificação de finitude e de convergência |
| Troca do elemento mudava a posição da sonda de referência | Ponto escolhido pela máscara original, independente da malha de visualização |
| Criação de configuração marcada como concluída; quantidade de elementos e duração prefixadas | Estado pendente; conclusão após cálculo; contagem pela conectividade produzida |
| Falha de FEM convertida automaticamente em resultado analítico | FEM indisponível retorna erro; método analítico exige seleção explícita |
| Mandel e Cryer anunciados como exemplos concluídos embora a rota calculasse Terzaghi | Retirados do catálogo de resultados prontos; não há substituição por outro problema |
| Página de séries temporais usava outra fórmula e outros instantes | Séries extraídas da mesma história da sonda, incluindo pressão, u_z e von Mises |
| “Resíduo” analítico era a fração ainda não consolidada | Resíduo ausente para solução sem sistema algébrico; FEM usa ||Ax-b||/||b|| |
| Intervalo de confiança Sobol era dispersão entre saídas diferentes | Bootstrap pareado com 128 reamostragens para a média dos índices; S1/ST não truncados a [0,1] |
| Média de intervalos independentes do backend anunciada como intervalo da média | Intervalo ausente quando não há informação de covariância entre saídas |
| Resultados antigos do navegador podiam prevalecer sobre equações corrigidas | Versão do cache analítico atualizada; sondas antigas invalidadas e recalculáveis |
| Texto do hero sobreposto à geometria em janelas menores | Áreas distintas para texto, cena, seletor e procedência |

## Modelo analítico empregado
Unidades SI; compressão P₀ ≥ 0; base z=0 drenada; topo z=H fixo e impermeável; confinamento lateral. Cada coluna é independente no modelo do navegador.

- G = E/[2(1+ν)].
- K_v = E(1−ν)/[(1+ν)(1−2ν)].
- 1/M = φ/K_f + (α−φ)/K_s.
- S = 1/M + α²/K_v; c_v = k/(μ_f S).
- γ = α/[K_v/M + α²]; p(z,0⁺)=γP₀ no interior.
- p(z,t)=γP₀ F(z/H,c_v t/H²).
- u_z(z,t)=H/K_v [P₀(1−z/H) − αγP₀ ∫(z/H..1) F(s,T) ds].
- σ_VM = (2G/K_v)|P₀−αp|.

O fluido contribui isotropicamente para a tensão total; por isso essa contribuição não altera o desviador usado em von Mises. No FEM, von Mises vem diretamente de grad(u), e não de um gradiente de pressão.

A referência física pode ser conferida no [benchmark oficial de consolidação 1D da Itasca](https://docs.itascacg.com/itasca900/flac3d/zone/test3d/Fluid/1DConsolidation/1dconsolidation.html). A implementação FEM e a avaliação de funções seguem a [API DOLFINx 0.9](https://docs.fenicsproject.org/dolfinx/v0.9.0/python/generated/dolfinx.fem.html).

## Verificação FEM executada
Ambiente: imagem dolfinx/dolfinx:v0.9.0, SciPy 1.14.1, solver PETSc LU. Não foram usados mocks ou substitutos analíticos para gerar o resultado FEM. Referência independente com 300 termos, sem importar o núcleo analítico da aplicação.

Caso: bloco 1×1×1 m, E=1 GPa, ν=0,25, k=10⁻¹⁴ m², α=1, φ=0,2, μ=10⁻³ Pa·s, K_f=2,2 GPa, K_s=36 GPa, P₀=1 MPa. Comparação em T_v=0,2, com 50 posições na linha central.

| Elemento | Divisões em z / passos | Erro relativo pressão | Erro relativo u_z | Erro relativo von Mises | Maior resíduo relativo |
|---|---:|---:|---:|---:|---:|
| Tet10/P1 | 12 / 100 | 0,08480% | 0,08039% | 0,07010% | 1,65×10⁻¹⁴ |
| Tet10/P1 | 24 / 400 | 0,02018% | 0,02015% | 0,01832% | 4,78×10⁻¹⁴ |
| Hex27/Q1 | 12 / 100 | 0,08702% | 0,05786% | 0,06971% | 1,89×10⁻¹⁴ |
| Hex27/Q1 | 24 / 400 | 0,02081% | 0,01452% | 0,01667% | 5,27×10⁻¹⁴ |

Erros: norma euclidiana relativa sobre os 50 pontos da sonda, em um instante final. Resíduo: máximo dos passos. Refinamento espacial e temporal foram feitos juntos; não se deve interpretar essa tabela como medição isolada da ordem espacial.

Também foram conferidos: sinais físicos; pressão nula na base; deslocamento nulo no topo; todos os passos; ausência de valores não finitos; 10/27 nós por elemento; 225/441 nós de deslocamento; integridade das séries exportadas. Os critérios do script continuam ativos mesmo sob python -O.

Execução inicial verificável: [Scientific verification](https://github.com/luisgpicolo/Poroelasticidade-3D/actions/runs/33991518580). O arquivo outputs/fem-verification.json preserva valores e identificação da execução. O workflow volta a executar essa verificação a cada PR e publicação em main.

## Outros testes e revisão
- Frontend: 557 testes passaram na suíte completa durante esta revisão.
- Backend: 91 testes locais passaram; 8 dependentes de ambiente/serviços foram omitidos localmente. O teste FEM dedicado exige FEniCSx e falha se o ambiente estiver ausente.
- TypeScript: sem erros na verificação efetuada.
- Ruff: sem erros. Mypy: 121 arquivos sem erros.
- Núcleo analítico comparado com uma discretização independente de difusão por diferenças finitas: 160 intervalos, 2.000 passos; erro RMS normalizado exigido abaixo de 10⁻⁴.
- Condição inicial, equilíbrio mecânico, limites drenado/impermeável, função erro, compressibilidade, carga zero, valores pequenos e cancelamento.
- Todos os nove mapas reais produziram campos finitos; a mesma sonda e história foram preservadas nas quatro conectividades de visualização.
- API: criação pendente, execução aguardada, recusa de métodos/condições incompatíveis, ausência de substituição de FEM, séries temporais iguais à sonda.
- Inspeção visual do hero atualizado, formação Gassum e rodapé, em janela estreita.

## Limitações que permanecem explícitas
1. **Geometria real não significa propriedades calibradas.** Os mapas são publicados, reduzidos e interpolados. Materiais e fluidos dos exemplos continuam valores representativos/padrões. K_f e K_s não devem ser interpretados como medições de cada formação; K_f é editável na interface.
2. **Navegador: solução 1D por colunas.** A forma 3D do reservatório é uma visualização do mapa; não inclui comunicação lateral entre colunas, falhas, produção por poços, multifásico ou acoplamento geomecânico 3D completo.
3. **FEM disponível: bloco confinado com Tet10/P1 ou Hex27/Q1.** Pedidos de FEM estrutural real ou Tet4/Hex8 são recusados. A seleção dos quatro tipos no modo analítico altera a conectividade de exibição; não muda a equação para uma solução FEM.
4. **Tensão FEM nos nós é recuperada.** Média entre células incidentes para cor do modelo; sonda avaliada diretamente no elemento que contém o ponto. Não é uma nova medição.
5. **Instante inicial:** analítico representa 0⁺ após aplicação instantânea da carga; histórico FEM inclui o estado descarregado em t=0 e aplica a carga no primeiro passo. Não é correto comparar esses dois primeiros quadros como se fossem o mesmo estado.
6. **Amostragem da animação:** a memória limita o número de quadros 3D. As sondas mantêm a sequência temporal completa; a interface informa quantos quadros existem.
7. **Histórico:** saídas FEM e modelos de aprendizado treinados antes destas correções não foram revalidados ou retreinados. Resultados históricos, Mandel/Cryer e módulos estatísticos/ML avançados não recebem uma certificação por esta auditoria.
8. **Publicação:** a Vercel hospeda o frontend e suas rotas. O worker FEM exige infraestrutura própria; o teste em CI não comprova que um worker externo esteja implantado ou disponível em produção.
9. **Alcance dos testes:** estes resultados demonstram os casos exercitados e detectam as regressões descritas. A validade de um estudo de reservatório exige dados calibrados, condições adequadas e estudos de convergência para o caso específico.

