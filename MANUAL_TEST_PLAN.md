# Poro3D — Plano de Testes Manuais Completo

> **Instrucoes**: Execute cada teste na ordem. Na coluna "Resultado" marque:
> - **OK** — Funcionou conforme esperado
> - **FALHA** — Nao funcionou (descreva o erro observado)
> - **PARCIAL** — Funcionou parcialmente (descreva o que faltou)
>
> Retorne este documento preenchido para correcao dos itens com FALHA.

---

## PRE-REQUISITOS

Antes de iniciar os testes, execute:

```bash
cd /d/Poroelasticidade-3D
docker-compose up -d
```

Aguarde todos os servicos ficarem healthy (~2 min).

---

## SECAO 1 — INFRAESTRUTURA E SERVICOS DOCKER

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 1.1 | Docker Compose Up | `docker-compose up -d` | Todos os servicos iniciam sem erro | Logs de cada container; nenhum `Exited (1)` | |
| 1.2 | Backend Health | `curl http://localhost:8000/api/v1/health` | HTTP 200 com `{"status":"ok","uptime":...}` | Campo `uptime` deve ser > 0; campo `version` presente | |
| 1.3 | Backend Readiness | `curl http://localhost:8000/api/v1/ready` | HTTP 200 com status de cada dependencia | Campos: `database`, `redis`, `minio` — todos devem ser `"connected"` ou `true` | |
| 1.4 | PostgreSQL | `docker exec postgres pg_isready -U poroelastic` | Output: "accepting connections" | Host, porta 5432, usuario `poroelastic` | |
| 1.5 | Redis | `docker exec redis redis-cli ping` | Output: `PONG` | Porta 6379 respondendo | |
| 1.6 | MinIO Console | Abrir `http://localhost:9001` no navegador | Pagina de login do MinIO Console | Login com `minioadmin`/`minioadmin`; verificar bucket `poroelasticidade` existe | |
| 1.7 | Keycloak Admin | Abrir `http://localhost:8080` no navegador | Pagina de login do Keycloak | Verificar realm `poroelasticidade` existe em Administration Console | |
| 1.8 | Frontend Next.js | Abrir `http://localhost:3000` no navegador | Pagina inicial carrega sem tela branca | Sidebar visivel, cards de metricas renderizados, sem erros no console do browser (F12) | |
| 1.9 | Grafana | Abrir `http://localhost:3001` no navegador | Pagina de login do Grafana | Login com `admin`/`admin`; verificar datasources Prometheus/Loki/Tempo provisionados | |
| 1.10 | Prometheus | Abrir `http://localhost:9090/targets` | Lista de targets de scrape | Targets `backend:8000`, `node-exporter:9100`, `cadvisor:8080` devem estar UP | |
| 1.11 | MLflow | Abrir `http://localhost:5000` no navegador | MLflow UI carrega | Verificar se experiments sao listados | |
| 1.12 | Dagster | Abrir `http://localhost:3002` no navegador | Dagster UI carrega | Assets `trained_surrogate_models`, `sensitivity_analysis` visiveis | |
| 1.13 | Streamlit Dashboard | Abrir `http://localhost:8501` no navegador | Streamlit app carrega | 8 paginas no menu lateral: Simulation Overview, Scenario Comparison, etc. | |
| 1.14 | OpenAPI Docs | Abrir `http://localhost:8000/api/docs` | Swagger UI carrega | Todos os endpoints listados com schemas; testar "Try it out" no /health | |

---

## SECAO 2 — AUTENTICACAO E AUTORIZACAO (Keycloak)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 2.1 | Keycloak Realm | Em `http://localhost:8080/admin`, verificar realm `poroelasticidade` | Realm existe com clients configurados | Client `backend-api` presente; client `frontend` presente | |
| 2.2 | Login via API | `POST /api/v1/auth/login` com `{"email":"admin@test.com","password":"admin"}` | HTTP 200 com JWT token | Campo `access_token` presente; campo `token_type` = `"bearer"` | |
| 2.3 | Rota Protegida SEM Token | `GET /api/v1/simulations/` sem header Authorization | HTTP 401 ou 403 | Mensagem de erro clara sobre autenticacao | |
| 2.4 | Rota Protegida COM Token | `GET /api/v1/simulations/` com header `Authorization: Bearer <token>` | HTTP 200 com lista de simulacoes | Array retornado (pode estar vazio); sem erro de auth | |
| 2.5 | Dev Mode (Keycloak desabilitado) | Definir `KEYCLOAK_ENABLED=false` no .env e reiniciar backend | Rotas funcionam sem autenticacao | Backend nao crasha; `GET /api/v1/users/me` retorna usuario sintetico (dev user) | |
| 2.6 | Role ADMIN | Com token de Admin, `GET /api/v1/users/users` | HTTP 200 com lista de usuarios | Paginacao funciona; campo `role` presente em cada usuario | |
| 2.7 | Role ENGINEER | Com token de Engineer (sem ADMIN), `GET /api/v1/users/users` | HTTP 403 Forbidden | Mensagem clara sobre permissao insuficiente | |
| 2.8 | Rota Publica Health | `GET /api/v1/health` sem qualquer header de auth | HTTP 200 | Nao requer autenticacao; retorna status normalmente | |
| 2.9 | Frontend Auth Flow | Na pagina do frontend, clicar em Login | Redireciona para Keycloak login page | URL muda para `http://localhost:8080/realms/poroelasticidade/...` | |

---

## SECAO 3 — SIMULACAO (Ciclo de Vida Completo)

### 3A — Criacao de Simulacao

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 3.1 | Criar Simulacao via API | `POST /api/v1/simulations/` com payload valido (ver abaixo) | HTTP 201 com simulacao criada | `id` (UUID), `name`, `status` = `"PENDING"`, `created_at` (ISO timestamp), `config` contendo material/geometry/BCs | |
| 3.2 | Validacao de Material | POST com `nu` = 0.5 (invalido, deve ser < 0.5) | HTTP 422 Validation Error | Mensagem identifica campo `nu` como invalido; nao cria simulacao | |
| 3.3 | Validacao de Tempo | POST com `dt` > `t_end` | HTTP 422 Validation Error | Mensagem sobre `dt must be <= t_end` | |
| 3.4 | Nome Vazio | POST com `name` = `""` | HTTP 422 Validation Error | Mensagem sobre nome nao pode ser vazio | |
| 3.5 | Listar Simulacoes | `GET /api/v1/simulations/` | HTTP 200 com array de simulacoes | Simulacao criada em 3.1 aparece na lista; campos `id`, `name`, `status`, `created_at` presentes | |
| 3.6 | Buscar por ID | `GET /api/v1/simulations/{id}` com o ID de 3.1 | HTTP 200 com detalhes completos | `config.material.E`, `config.geometry.length`, `config.boundary_conditions` todos presentes | |
| 3.7 | ID Inexistente | `GET /api/v1/simulations/00000000-0000-0000-0000-000000000000` | HTTP 404 Not Found | Mensagem clara sobre simulacao nao encontrada | |
| 3.8 | Filtrar por Status | `GET /api/v1/simulations/?status=PENDING` | HTTP 200 com apenas simulacoes PENDING | Nenhuma simulacao com status diferente de PENDING no resultado | |
| 3.9 | Paginacao | `GET /api/v1/simulations/?offset=0&limit=5` | HTTP 200 com no maximo 5 resultados | Proximo request com `offset=5` retorna proxima pagina | |

**Payload de exemplo para POST /api/v1/simulations/**:
```json
{
  "name": "Teste Manual Terzaghi",
  "config": {
    "geometry": {
      "length": 1.0,
      "width": 1.0,
      "height": 1.0,
      "wells": []
    },
    "material": {
      "name": "sandstone",
      "E": 14400000000,
      "nu": 0.2,
      "k_perm": 1.9e-13,
      "porosity": 0.21,
      "biot_coefficient": 0.79,
      "biot_modulus": 12000000000
    },
    "boundary_conditions": [
      {"bc_type": "DIRICHLET", "field": "PRESSURE", "region": "top", "value": 0.0},
      {"bc_type": "NEUMANN", "field": "DISPLACEMENT", "region": "top", "value": -1000000}
    ],
    "dt": 0.1,
    "t_end": 10.0,
    "mesh_refinement": 1
  }
}
```

### 3B — Execucao de Simulacao

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 3.10 | Executar Simulacao | `POST /api/v1/simulations/{id}/run` | HTTP 200/202 com status atualizado | `status` muda para `"RUNNING"` ou `"MESHING"` | |
| 3.11 | Status Durante Execucao | `GET /api/v1/simulations/{id}` durante execucao | HTTP 200 com progresso | `status` = `"RUNNING"`, `progress` > 0.0 e <= 1.0, `current_step` incrementando | |
| 3.12 | Executar Simulacao Ja Rodando | `POST /api/v1/simulations/{id}/run` novamente | HTTP 400/409 | Mensagem sobre simulacao ja em execucao | |
| 3.13 | Cancelar Simulacao | `POST /api/v1/simulations/{id}/cancel` durante execucao | HTTP 200 | `status` muda para `"CANCELLED"` eventualmente | |
| 3.14 | Deletar Simulacao | `DELETE /api/v1/simulations/{id}` | HTTP 200/204 | Simulacao nao aparece mais na listagem | |

### 3C — Resultados de Simulacao

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 3.15 | Resultados Completos | `GET /api/v1/simulations/{id}/results` (apos conclusao) | HTTP 200 com lista de resultados por timestep | Array com entries contendo `step_index`, `time`, `displacement`, `pressure` | |
| 3.16 | Resultado por Step | `GET /api/v1/simulations/{id}/results/0` | HTTP 200 com resultado do step 0 | Campos `displacement`, `pressure` presentes; valores numericos nao-nulos | |
| 3.17 | Step Inexistente | `GET /api/v1/simulations/{id}/results/9999` | HTTP 404 ou KeyError | Mensagem clara sobre step nao encontrado | |

---

## SECAO 4 — SOLVER DIRETO (Endpoint /solver)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 4.1 | Solver Run (Terzaghi) | `POST /api/v1/solver/run` com payload de material/geometria | HTTP 200 com `simulation_id` e `status` | `solver_type`: `"analytical_terzaghi"` (se FEniCSx nao disponivel) ou `"fenicsx_biot"` | |
| 4.2 | Solver Status Polling | `GET /api/v1/solver/status/{sim_id}` | HTTP 200 com progresso | `progress` (0-100), `step`, `total_steps`, `elapsed_seconds`, `solver_type` | |
| 4.3 | Solver Results | `GET /api/v1/solver/results/{sim_id}` apos conclusao | HTTP 200 com mesh + fields | **Mesh**: `vertices` (array Nx3), `cells` (array); **Fields**: `displacement` (array por timestep), `pressure` (array por timestep), `von_mises` (array por timestep); **time_steps** (array de floats) | |
| 4.4 | Validacao Displacement | Nos resultados de 4.3, verificar campo displacement | Valores de deslocamento fisicamente plausiveis | `max(abs(displacement))` < 0.01m para material rigido (E=14.4 GPa); deslocamento aumenta com o tempo; valores nao sao NaN/Inf | |
| 4.5 | Validacao Pressure | Nos resultados de 4.3, verificar campo pressure | Pressao dissipa com o tempo (consolidacao) | `pressure` no primeiro timestep ~ carga aplicada (1 MPa); `pressure` no ultimo timestep ~ 0; decay monotônico no centro | |
| 4.6 | Validacao Von Mises | Nos resultados de 4.3, verificar campo von_mises | Valores de tensao efetiva razoaveis | `von_mises` > 0 em todos os pontos; ordem de grandeza consistente com carga aplicada | |
| 4.7 | Solver Stop | `POST /api/v1/solver/stop` durante execucao | HTTP 200 | Execucao para; status eventual = `"cancelled"` ou `"stopped"` | |
| 4.8 | Parametros Variados | Repetir 4.1 com `permeability` = 1e-16 (muito baixo) | Resultado valido com consolidacao lenta | `consolidation_time` muito maior; pressure decai mais lentamente | |
| 4.9 | Parametros Variados 2 | Repetir 4.1 com `permeability` = 1e-12 (muito alto) | Resultado valido com consolidacao rapida | Pressao cai muito rapidamente; quase totalmente dissipada no 2o timestep | |

**Payload de exemplo para POST /api/v1/solver/run:**
```json
{
  "geometry": {"length": 1.0, "width": 1.0, "height": 1.0},
  "material": {
    "young_modulus": 14400000000,
    "poisson_ratio": 0.2,
    "permeability": 1.9e-13,
    "biot_coefficient": 0.79,
    "porosity": 0.21,
    "fluid_viscosity": 0.001
  },
  "solver": {"total_time": 10.0, "time_steps": 50},
  "load_magnitude": 1000000,
  "element_type": "tet4"
}
```

---

## SECAO 5 — FRONTEND (Paginas e Componentes)

### 5A — Dashboard (Home)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.1 | Pagina Carrega | Abrir `http://localhost:3000` | Dashboard carrega sem tela branca | Sidebar com menu de navegacao; cards de metricas visiveis; sem erros no console (F12) | |
| 5.2 | Cards de Metricas | Verificar cards na dashboard | Cards mostram contadores de simulacoes | Total de simulacoes, simulacoes completadas, simulacoes rodando, simulacoes falhadas | |
| 5.3 | Simulacoes Recentes | Lista de simulacoes recentes | Simulacoes aparecem com status correto | Nome, status badge (cor correta), data relativa ("2 min ago") | |
| 5.4 | Atalho de Teclado | Pressionar tecla `N` na dashboard | Redireciona para pagina de nova simulacao | URL muda para `/simulations/new` ou modal de criacao abre | |
| 5.5 | System Status | Widget de status do sistema | Mostra conectividade com backend/WebSocket | Indicador verde se conectado; vermelho se desconectado | |
| 5.6 | Deployment Mode | Seletor de modo (Local Docker vs Cloud) | Mostra modo atual na sidebar | Mudar modo altera comportamento das requisicoes ao backend | |

### 5B — Pagina de Simulacoes

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.7 | Listagem | Abrir `http://localhost:3000/simulations` | Tabela com todas as simulacoes | Colunas: Nome, Status, Geometria, Data de Criacao; ordenacao funciona | |
| 5.8 | Filtro por Status | Usar filtro de status na pagina | Tabela filtra corretamente | Selecionar "COMPLETED" mostra apenas completadas; selecionar "ALL" mostra todas | |
| 5.9 | Filtro por Nome | Digitar no campo de busca | Filtra simulacoes por nome | Busca case-insensitive; resultado atualiza em tempo real | |
| 5.10 | Criar Nova Simulacao | Clicar no botao "New Simulation" | Abre formulario/pagina de criacao | Campos de geometria, material, BCs, parametros temporais editaveis | |
| 5.11 | Status Badges | Verificar cores dos badges de status | Cada status tem cor distinta | PENDING=cinza/azul, RUNNING=amarelo/animado, COMPLETED=verde, FAILED=vermelho, CANCELLED=laranja | |
| 5.12 | Deletar Simulacao | Clicar em botao de delete numa simulacao | Confirmacao aparece; simulacao removida apos confirmar | Simulacao desaparece da lista sem reload da pagina | |

### 5C — Pagina do Solver (3D Interativo)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.13 | Pagina Carrega | Abrir `http://localhost:3000/solver` | Pagina do solver carrega com viewer 3D | Viewport 3D renderiza (Three.js/VTK); paineis laterais de configuracao visiveis | |
| 5.14 | Configurar Material | Preencher campos de material | Valores aceitos e validados | E (Young's modulus), nu (Poisson), k (permeability), alpha (Biot coeff), phi (porosity); validacao em tempo real | |
| 5.15 | Seletor de Rocha | Usar componente RockSelector | Preenche material com preset da rocha | Selecionar "Sandstone" preenche E, nu, k, alpha, phi automaticamente; valores fisicamente corretos | |
| 5.16 | Seletor de Fluido | Usar componente FluidSelector | Preenche viscosidade do fluido | Selecionar "Water" preenche mu_f = 0.001 Pa.s; "Oil" preenche valor diferente | |
| 5.17 | Executar Solver | Clicar "Run Simulation" apos configurar | Solver inicia com barra de progresso | Progress bar atualiza em tempo real; logs aparecem no LogPanel; status muda de PENDING -> RUNNING -> COMPLETED | |
| 5.18 | Visualizacao 3D | Apos solver completar, viewer 3D renderiza resultado | Mesh 3D colorido por campo selecionado | Rotacao (mouse drag), zoom (scroll), pan (middle click) funcionam; mesh visivel com cores | |
| 5.19 | Selecao de Campo | Mudar campo no seletor (Pressure, Displacement, Von Mises) | Viewer atualiza coloracao | Escala de cores muda; legenda atualiza com min/max do campo selecionado; transicao suave | |
| 5.20 | Timeline Scrubber | Arrastar o scrubber de timestep | Viewer atualiza para o timestep selecionado | Pressao diminui nos timesteps posteriores; displacement aumenta; scrubber mostra tempo em segundos | |
| 5.21 | Probe Line Chart | Verificar grafico de probe | Grafico de linha mostra valores ao longo do tempo | Eixo X = tempo; Eixo Y = valor do campo; multiplas curvas para diferentes pontos de probe | |
| 5.22 | Geometry Configuration | Alterar dimensoes (length, width, height) | Valores aceitos; mesh atualiza | Valores > 0 apenas; preview da geometria atualiza no viewer | |

### 5D — Pagina de Analytics

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.23 | Pagina Carrega | Abrir `http://localhost:3000/analytics` | Pagina carrega com secoes de surrogate, sensitivity, optimization | Sem tela branca; sem erros no console | |
| 5.24 | Tabela de Surrogates | Verificar tabela de modelos treinados | Lista modelos com metricas | Colunas: Modelo (GP/MLP/RF), R2 por target, MAE, RMSE, Training Time, Inference Time, Speedup | |
| 5.25 | Performance Chart | Verificar grafico de comparacao | Bar chart comparando modelos | R2 por target para cada modelo; modelo com melhor R2 destacado | |

### 5E — Pagina de Sensitivity

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.26 | Pagina Carrega | Abrir `http://localhost:3000/sensitivity` | Pagina carrega com graficos de Sobol | Sem tela branca; graficos de barras S1/ST visiveis | |
| 5.27 | Sobol Indices | Verificar graficos de S1 e ST | Barras para cada parametro por QoI | 5 barras (k, E, alpha, phi, nu) para cada output (displacement, pressure, consolidation_time); erro bars de confianca visiveis | |
| 5.28 | Output Influence | Grafico de influencia por output | Mostra quais parametros mais influenciam cada output | Permeability deve ter maior influencia em consolidation_time; E deve influenciar displacement | |
| 5.29 | Scatter Plots | Graficos de dispersao parametro vs output | Pontos mostram relacao | Tendencia visivel entre parametro e output; sem pontos NaN/outliers extremos | |
| 5.30 | Run New Analysis | Clicar botao para rodar nova analise | Analise inicia com progresso | Barra de progresso aparece; status muda; resultados atualizam apos conclusao | |

### 5F — Pagina de Optimization

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.31 | Pagina Carrega | Abrir `http://localhost:3000/optimization` | Pagina carrega com graficos de otimizacao | Sem tela branca | |
| 5.32 | Convergence Plot | Grafico de convergencia | Linha mostrando evolucao do objetivo ao longo das trials | Valor objetivo tende a diminuir; platô no final indica convergencia | |
| 5.33 | Pareto Front | Grafico de Pareto (se multi-objetivo) | Pontos nao-dominados formam fronteira | Frente de Pareto visivel; pontos dominados atras da fronteira | |
| 5.34 | Parameter Importance | Grafico de importancia de parametros | Barras mostrando contribuicao de cada parametro | Somas das importancias ~ 1.0; parametros mais influentes destacados | |
| 5.35 | Run Optimization | Iniciar nova otimizacao | Otimizacao roda com progresso | n_trials configurable; status atualiza; resultados aparecem apos conclusao | |

### 5G — Pagina de Surrogate

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.36 | Pagina Carrega | Abrir `http://localhost:3000/surrogate` | Pagina carrega com metricas de modelos | Tabela de metricas por modelo | |
| 5.37 | Model Metrics | Verificar R2, MAE, RMSE por modelo | Valores numericos razoaveis | R2 entre 0.8 e 1.0 para bons modelos; MAE e RMSE > 0; inference_time_ms < 1ms para speedup significativo | |
| 5.38 | Prediction Scatter | Grafico actual vs predicted | Pontos ao longo da diagonal | Pontos proximos da linha y=x; sem outliers extremos; diferentes cores por modelo | |
| 5.39 | Speedup Comparison | Comparacao de speedup vs FEM | Speedup > 1000x para ML models | GP > 10,000x; MLP > 100,000x; RF > 10,000x | |
| 5.40 | Train Models | Clicar botao para treinar modelos | Treinamento inicia com progresso | Status muda; metricas atualizam apos conclusao; progress bar visivel | |

### 5H — Pagina de Experiments (MLflow)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.41 | Pagina Carrega | Abrir `http://localhost:3000/experiments` | Tabela de experimentos carrega | Lista de runs com params e metricas | |
| 5.42 | Experiment Details | Clicar em um experimento para expandir | Detalhes aparecem com hyperparams e metricas | Hyperparams: learning_rate, epochs, batch_size; Metrics: R2, MAE, RMSE, training_time | |
| 5.43 | Comparison View | Selecionar 2+ experiments para comparar | Tabela comparativa aparece | Metricas lado a lado; destaque para melhor valor em cada metrica | |

### 5I — Pagina de Timeseries

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 5.44 | Pagina Carrega | Abrir `http://localhost:3000/timeseries` | Graficos de series temporais | Charts com eixo X = tempo e Y = campo selecionado | |
| 5.45 | Selecao de Probe | Selecionar ponto de probe diferente | Grafico atualiza com dados do novo probe | Valores mudam conforme posicao do probe; curvas suaves | |
| 5.46 | Selecao de Campo | Mudar entre pressure, displacement, von_mises | Grafico atualiza | Escala Y muda; unidades corretas (Pa, m, Pa) | |

---

## SECAO 6 — WEBSOCKET E TEMPO REAL

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 6.1 | WS Progress Connection | Conectar a `ws://localhost:8000/ws/simulations/{id}/progress` | Conexao estabelecida | Handshake HTTP 101 Upgrade; sem erros de conexao | |
| 6.2 | Progress Updates | Iniciar simulacao e observar WS | Mensagens de progresso recebidas | Campos: `status`, `step`, `total_steps`, `progress` (0.0-1.0); mensagens a cada step completado | |
| 6.3 | Heartbeat | Manter conexao WS aberta por > 30s | Heartbeat recebido | Mensagem de heartbeat a cada ~30s; conexao nao cai | |
| 6.4 | WS Fields Stream | Conectar a `ws://localhost:8000/ws/simulations/{id}/fields` | Snapshots de campo recebidos | Campos `displacement`, `pressure`, `von_mises` com arrays numericos | |
| 6.5 | WS Notifications | Conectar a `ws://localhost:8000/ws/notifications` | Notificacoes do sistema recebidas | Notificacao de `simulation_complete` quando simulacao termina; `simulation_error` quando falha | |
| 6.6 | Frontend Real-time | No frontend, observar atualizacao em tempo real | Progress bar e viewer atualizam sem refresh | Barra de progresso preenche gradualmente; sem necessidade de F5 | |
| 6.7 | Connection Status | Verificar indicador de conexao no frontend | Indicador verde quando WS conectado | Mostra "Connected" ou icone verde; ao desconectar backend mostra "Disconnected" vermelho | |

---

## SECAO 7 — ANALYTICS API (Backend)

### 7A — Sensitivity Analysis (Sobol)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 7.1 | Run Sobol Analysis | `POST /api/v1/analytics/sensitivity/run?n_samples=64` | HTTP 202 Accepted | Response contem `status: "running"` | |
| 7.2 | Check Status | `GET /api/v1/analytics/sensitivity/status` durante execucao | HTTP 200 com status de progresso | `status`: `"running"`, `progress` incrementando | |
| 7.3 | Get Results | `GET /api/v1/analytics/sensitivity/results` apos conclusao | HTTP 200 com indices Sobol | **S1** (first-order): array de 5 valores por QoI; **ST** (total-order): array de 5 valores por QoI; **S1_conf** e **ST_conf**: intervalos de confianca; **parameters**: ["permeability","young_modulus","biot_coefficient","porosity","poisson_ratio"] | |
| 7.4 | Validar S1 | Verificar valores de S1 nos resultados | Indices entre -0.1 e 1.0 | Soma dos S1 <= 1.0 (aproximadamente); valores negativos < -0.05 indicam erro | |
| 7.5 | Validar ST | Verificar valores de ST nos resultados | ST >= S1 para cada parametro | Total-order sempre >= first-order; ST proximo a 0 significa parametro irrelevante | |
| 7.6 | Permeability Dominance | Verificar k nos indices de consolidation_time | k deve ter maior ST para consolidation_time | `ST[permeability]` > 0.5 para consolidation_time (fisicamente esperado) | |
| 7.7 | Concurrent Run Guard | `POST /api/v1/analytics/sensitivity/run` enquanto ja rodando | HTTP 409 Conflict | Mensagem sobre analise ja em andamento | |

### 7B — Bayesian Optimization (Optuna)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 7.8 | Run Optimization | `POST /api/v1/analytics/optimization/run?n_trials=50&n_objectives=2` | HTTP 202 Accepted | `status: "running"` | |
| 7.9 | Check Status | `GET /api/v1/analytics/optimization/status` | HTTP 200 com progresso | `status`, `progress`, `current_trial`, `total_trials` | |
| 7.10 | Get Results | `GET /api/v1/analytics/optimization/results` apos conclusao | HTTP 200 com resultados completos | **pareto_front**: array de solucoes nao-dominadas; **best_params**: melhores parametros; **convergence_history**: evolucao do objetivo por trial; **parameter_importance**: dict com importancia de cada param | |
| 7.11 | Pareto Front | Verificar solucoes do Pareto | Solucoes sao nao-dominadas | Nenhuma solucao no Pareto é dominada por outra (para ambos objetivos) | |
| 7.12 | Single Objective | `POST /api/v1/analytics/optimization/run?n_trials=30&n_objectives=1` | Resultado com melhor solucao unica | `best_params` contem uma unica solucao otima; sem Pareto front | |
| 7.13 | Tri-Objective | `POST /api/v1/analytics/optimization/run?n_trials=30&n_objectives=3` | Resultado com Pareto 3D | Pareto front com 3 valores por solucao | |

### 7C — Explainability (SHAP/LIME)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 7.14 | SHAP Analysis | `POST /api/v1/analytics/explainability/shap` com parametros | HTTP 200 com SHAP values | **feature_importance**: dict com 5 features por target; **shap_values**: array (n_samples, 5) por target; valores positivos/negativos indicam direcao da contribuicao | |
| 7.15 | SHAP Sem Modelos | POST /shap quando nao ha modelos treinados | HTTP 404 com mensagem | "No trained models found" ou similar | |
| 7.16 | LIME Explanation | `POST /api/v1/analytics/explainability/lime` com um vetor | HTTP 200 com explicacao local | **feature_weights**: lista de (feature, weight) pares; **local_prediction**: valor predito; **intercept**: intercepto do modelo linear local | |
| 7.17 | LIME Targets | Testar LIME com `target_idx=0`, `1`, `2` | Explicacao diferente por target | Pesos das features mudam entre displacement, pressure, consolidation_time | |

**Payload de exemplo para SHAP:**
```json
{
  "model_dir": "backend/solver/results/surrogate_models",
  "parameter_vectors": [
    [1.9e-13, 14.4e9, 0.79, 0.21, 0.2],
    [1e-14, 1e9, 0.5, 0.3, 0.25]
  ],
  "n_samples": 50
}
```

### 7D — Uncertainty Quantification

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 7.18 | GP Uncertainty | `POST /api/v1/analytics/uncertainty/gp` com parametros | HTTP 200 com predicoes + incerteza | **predictions**: dict com valores por target; **uncertainty**: dict com std por target; std > 0 para todas as predicoes | |
| 7.19 | GP Std Magnitude | Verificar magnitude da incerteza GP | Std razoavel em relacao a predicao | std / prediction < 0.5 (incerteza razoavel); std menor dentro do dominio de treinamento; std maior fora | |
| 7.20 | FNO Uncertainty | `POST /api/v1/analytics/uncertainty/fno` com parametros | HTTP 200 ou 404 (se modelo nao treinado) | Se 200: **mean** e **std** por campo; Se 404: mensagem sobre modelo nao encontrado | |
| 7.21 | Modelo Invalido | `POST /api/v1/analytics/uncertainty/invalid_model` | HTTP 400 ou 422 | Mensagem sobre model_type invalido; apenas `gp` e `fno` aceitos | |

**Payload de exemplo:**
```json
{
  "model_dir": "backend/solver/results/surrogate_models",
  "parameter_vectors": [[1.9e-13, 14.4e9, 0.79, 0.21, 0.2]]
}
```

---

## SECAO 8 — VISUALIZACAO 3D E EXPORTACAO

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 8.1 | Export VTU | `GET /api/v1/visualizations/simulations/{id}/export/vtu` | HTTP 200 com arquivo .vtu | Content-Type: `application/xml`; arquivo abre no ParaView; contem campos displacement/pressure | |
| 8.2 | Export glTF | `GET /api/v1/visualizations/simulations/{id}/export/gltf` | HTTP 200 com arquivo .gltf | Content-Type: `model/gltf+json`; arquivo abre em viewer 3D web | |
| 8.3 | Thumbnail | `GET /api/v1/visualizations/simulations/{id}/thumbnail` | HTTP 200 com imagem | Content-Type: `image/png`; imagem renderizada do resultado | |
| 8.4 | List Fields | `GET /api/v1/visualizations/simulations/{id}/fields` | HTTP 200 com lista de campos | Array com entries: `displacement` (vector), `pressure` (scalar), `von_mises` (scalar); tipo e range de cada campo | |
| 8.5 | Viewer 3D Interacao | No frontend, interagir com viewer 3D | Controles funcionam | Rotacao (left click + drag), Zoom (scroll), Pan (right click + drag); mesh visivel sem artefatos | |
| 8.6 | Color Scale | No viewer, verificar escala de cores | Legenda de cores correta | Min/max do campo selecionado; cores de azul (min) a vermelho (max); escala continua | |
| 8.7 | Cut Planes | Se disponivel, ativar plano de corte | Corte revela interior do mesh | Interior do mesh visivel; valores internos do campo renderizados | |
| 8.8 | Animacao Temporal | No viewer, clicar play para animacao | Campos evoluem no tempo | Pressao diminui frame a frame; displacement aumenta; animacao suave sem flickering | |

---

## SECAO 9 — PIPELINE DE DADOS E ML

### 9A — Dataset LHS

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 9.1 | Gerar Dataset | `python backend/solver/generate_lhs_dataset.py --n-samples 50` | Script completa sem erro | Progresso impresso; arquivos gerados em `data/training/` | |
| 9.2 | HDF5 Output | Verificar `data/training/training_data.h5` | Arquivo HDF5 com datasets corretos | Datasets: `parameters` (50x5), `pressure_fields` (50x50x21), `displacement_fields` (50x50x21), `stress_fields` (50x50x21), `z_coords` (21,), `t_coords` (50,) | |
| 9.3 | Numpy Outputs | Verificar `.npy` files | Arrays numpy com shapes corretos | `features.npy` (50x5), `targets_displacement.npy` (50,), `targets_pressure.npy` (50,), `targets_consolidation.npy` (50,) | |
| 9.4 | Metadata JSON | Verificar `data/training/metadata.json` | JSON com metadados do dataset | `n_samples`, `parameter_names`, `parameter_ranges`, `train_indices` (70%), `val_indices` (15%), `test_indices` (15%), `generation_time_seconds` | |
| 9.5 | Valores Fisicos | Verificar ranges dos parametros gerados | Dentro dos limites definidos | k: [1e-15, 1e-12]; E: [1e9, 50e9]; nu: [0.1, 0.4]; alpha: [0.5, 1.0]; phi: [0.05, 0.4] | |
| 9.6 | Sem NaN/Inf | Verificar arrays de targets | Nenhum NaN ou Inf | `np.all(np.isfinite(targets))` = True para todos os targets | |

### 9B — Surrogate Model Training

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 9.7 | Train GP/MLP/RF | `python backend/solver/surrogate_model.py` | Script completa, 3 modelos treinados | R2 impresso por modelo por target; arquivos .joblib salvos em `backend/solver/results/surrogate_models/` | |
| 9.8 | GP R2 | Verificar R2 do Gaussian Process | R2 > 0.90 para todos os targets | `max_displacement`: R2 > 0.9; `max_pressure`: R2 > 0.9; `consolidation_time`: R2 > 0.85 | |
| 9.9 | MLP R2 | Verificar R2 do MLP | R2 > 0.85 para todos os targets | Training converge (loss diminui); early stopping nao dispara antes de 200 epochs | |
| 9.10 | RF R2 | Verificar R2 do Random Forest | R2 > 0.90 para todos os targets | Feature importance disponivel; `n_estimators` = 200 | |
| 9.11 | Inference Speed | Verificar tempo de inferencia | < 1ms por sample para todos os modelos | `inference_time_ms` << 10000ms (FEM time); speedup > 1000x | |
| 9.12 | Results JSON | Verificar `backend/solver/results/surrogate_results.json` | JSON com metricas completas | Campos: `training_samples`, `test_samples`, `models` (3 entries), `best_model`, `predictions_test` | |
| 9.13 | Scalers Saved | Verificar scalers | Arquivos scaler salvos | `scaler_X.joblib`, `scaler_Y.joblib` em `surrogate_models/` | |

### 9C — Sensitivity Analysis Script

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 9.14 | Run Sensitivity | `python backend/solver/sensitivity_analysis.py` | Script completa com indices Sobol impressos | Tabela com S1 e ST por parametro por QoI impressa no terminal | |
| 9.15 | Results File | Verificar `backend/solver/results/sensitivity_results.json` | JSON com resultados completos | `method: "sobol"`, `n_samples`, `n_evaluations`, `parameters` (5), `outputs` (3 QoIs com S1, ST, S1_conf, ST_conf), `raw_data` | |
| 9.16 | Physical Consistency | Verificar consistencia fisica dos indices | Parametros fisicamente relevantes tem altos indices | Permeability `k`: alto ST para `consolidation_time`; Young's modulus `E`: alto ST para `max_displacement` | |

### 9D — DVC

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 9.17 | DVC Config | `cat .dvc/config` | Config com remote MinIO | `remote = minio`; `url = s3://poroelasticidade`; `endpointurl = http://localhost:9000` | |
| 9.18 | DVC Pipeline | `dvc dag` | Mostra DAG do pipeline | Stages: generate-training-data -> train-surrogate -> evaluate; sensitivity-analysis; optimize | |
| 9.19 | DVC Repro | `dvc repro generate-training-data` (com MinIO rodando) | Stage executa e dados sao versionados | Dados salvos em MinIO; `dvc.lock` atualizado com hashes | |

---

## SECAO 10 — OBSERVABILIDADE (Grafana LGTM)

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 10.1 | Prometheus Targets | Abrir `http://localhost:9090/targets` | Targets listados e UP | `backend:8000/metrics` = UP; `node-exporter:9100` = UP; `cadvisor:8080` = UP | |
| 10.2 | Prometheus Metrics | Query `http_requests_total` no Prometheus | Resultados de metricas HTTP | Metricas incrementam com cada request ao backend; labels `method`, `status`, `endpoint` presentes | |
| 10.3 | Backend /metrics | `curl http://localhost:8000/metrics` | Metricas Prometheus em formato text | Linhas com `http_request_duration_seconds`, `http_requests_total`, `websocket_connections_active`, etc. | |
| 10.4 | Grafana Datasources | Em Grafana > Configuration > Data Sources | 3 datasources provisionados | Prometheus (http://prometheus:9090), Loki (http://loki:3100), Tempo (http://tempo:3200); todos com status "Data source is working" | |
| 10.5 | Grafana Dashboards | Em Grafana > Dashboards | Dashboards pre-provisionados | Dashboards: api-performance, infrastructure, simulation-overview, simulation-performance, solver-convergence, ml-models | |
| 10.6 | Loki Logs | Em Grafana > Explore > Loki | Logs do backend consultaveis | Query `{service="poroelasticidade-3d"}` retorna logs; structured JSON com campos `level`, `message`, `trace_id` | |
| 10.7 | Tempo Traces | Em Grafana > Explore > Tempo | Traces consultaveis | Traces com spans para requisicoes HTTP; duracao por span; trace_id linkavel com logs no Loki | |
| 10.8 | Alert Rules | Verificar em Prometheus ou Grafana | Regras de alerta configuradas | Alertas para: simulation failure rate, high API latency, queue backlog, memory usage | |

---

## SECAO 11 — EVENT SOURCING E CQRS

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 11.1 | Domain Events Table | `SELECT * FROM domain_events ORDER BY id DESC LIMIT 10;` (no PostgreSQL) | Eventos de dominio persistidos | Colunas: `aggregate_id`, `aggregate_type` = "Simulation", `event_type` (SimulationCreated, SimulationStarted, etc.), `event_data` (JSON), `version`, `created_at` | |
| 11.2 | Event Sequence | Criar e executar uma simulacao, depois consultar eventos | Sequencia correta de eventos | Ordem: SimulationCreated -> SimulationStarted -> SimulationProgressUpdated (multiplos) -> SimulationCompleted; `version` incrementando 1,2,3,... | |
| 11.3 | Simulations Table | `SELECT * FROM simulations WHERE id = '{uuid}';` | Registro persistido com estado atual | `status` = `"COMPLETED"`, `progress` = 1.0, `config` (JSONB com material/geometry), `name`, `created_at`, `updated_at` | |
| 11.4 | Optimistic Concurrency | Verificar constraint unique em domain_events | Sem duplicatas de (aggregate_id, version) | Index `uq_aggregate_version` garante unicidade; tentar inserir mesmo version falha | |
| 11.5 | CQRS Read Model | Verificar que app.state.read_model existe no backend | Read model atualizado por event handlers | Handlers de SimulationCreated, SimulationCompleted, SimulationFailed registrados no EventBus | |

---

## SECAO 12 — BOUNDED CONTEXTS E DOMAIN EVENTS

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 12.1 | Simulation -> Analytics | Quando SimulationCompleted dispara | Analytics context recebe evento | Handler `on_simulation_completed_trigger_analytics` logado; surrogate training/sensitivity triggered | |
| 12.2 | Simulation -> Visualization | Quando SimulationCompleted dispara | Visualization context recebe evento | Handler `on_simulation_completed_trigger_visualization` logado; thumbnail/streaming data generated | |
| 12.3 | Simulation -> User Mgmt | Quando SimulationFailed dispara | Notificacao enviada ao usuario | Handler `on_simulation_failed_notify_user` logado; notification message contains sim ID and error | |
| 12.4 | Analytics -> Simulation | Quando SurrogateTrainingCompleted dispara | Simulation metadata atualizada | Handler `on_surrogate_trained_update_simulation` logado | |
| 12.5 | Anti-Corruption Layer | Verificar contratos em `shared/contracts.py` | DTOs de comunicacao entre contextos | SimulationCompletedContract, AnalyticsResultContract, VisualizationReadyContract com `to_dict()` | |

---

## SECAO 13 — EDGE CASES E ROBUSTEZ

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 13.1 | Backend sem Redis | Parar container Redis; fazer request ao backend | Backend nao crasha; retorna erro graceful | Response 503 ou similar; mensagem sobre servico indisponivel; backend recupera quando Redis volta | |
| 13.2 | Backend sem PostgreSQL | Parar container PostgreSQL; fazer request | Backend nao crasha; retorna erro graceful | Response 503; /health ainda responde; reconecta quando PostgreSQL volta | |
| 13.3 | Frontend sem Backend | Parar container backend; abrir frontend | Frontend mostra indicador de desconexao | Connection status = "Disconnected"; mensagens de erro amigaveis; sem tela branca | |
| 13.4 | Material Extremo - E alto | Solver com E = 500e9 (muito rigido) | Resultado valido com deslocamentos muito pequenos | displacement magnitude << 1e-6m; sem NaN/Inf; pressao ainda dissipa | |
| 13.5 | Material Extremo - E baixo | Solver com E = 1e6 (muito maleavel) | Resultado valido com deslocamentos grandes | displacement > 0.01m; valores fisicamente plausiveis mas grandes | |
| 13.6 | Poisson Limite | Solver com nu = 0.499 (quase incompressivel) | Resultado valido sem divergencia numerica | Sem NaN/Inf; convergencia mais lenta possivel | |
| 13.7 | Geometria Grande | Solver com length/width/height = 100.0 | Resultado valido | Mesh gerado; tempos podem ser maiores; valores escalados corretamente | |
| 13.8 | Muitos Timesteps | Solver com time_steps = 1000 | Resultado valido mas mais lento | Progresso atualiza corretamente; sem memory leak; resultados consistentes | |
| 13.9 | Request Malformado | POST body com JSON invalido ao backend | HTTP 422 com mensagem de validacao | Nao crasha; mensagem identifica campo invalido | |
| 13.10 | CORS | Request do frontend (localhost:3000) ao backend (localhost:8000) | Sem erro de CORS | Header `Access-Control-Allow-Origin` presente; preflight OPTIONS retorna 200 | |

---

## SECAO 14 — ALEMBIC MIGRATIONS

| # | Teste | O que testar | Resultado Esperado | Variaveis a Observar | Resultado |
|---|-------|-------------|-------------------|---------------------|-----------|
| 14.1 | Migration History | `alembic history` (dentro do container backend) | Lista de migrations | 001_domain_events, 002_create_simulations_table, 20260322_001_create_api_keys_table, 20260322_002_create_audit_log_table | |
| 14.2 | Current Head | `alembic current` | Mostra revision atual | Deve estar na revision mais recente | |
| 14.3 | Upgrade | `alembic upgrade head` | Todas as tables criadas | domain_events, simulations, api_keys, audit_log tables existem; indexes criados | |
| 14.4 | Downgrade | `alembic downgrade -1` e depois `alembic upgrade head` | Downgrade e upgrade sem erros | Tabelas removidas no downgrade; recriadas no upgrade; dados nao persistem | |

---

## RESUMO DE CONTAGEM

| Secao | Numero de Testes |
|-------|-----------------|
| 1. Infraestrutura Docker | 14 |
| 2. Autenticacao Keycloak | 9 |
| 3. Simulacao (CRUD + Execucao) | 17 |
| 4. Solver Direto | 9 |
| 5. Frontend (Paginas) | 46 |
| 6. WebSocket Tempo Real | 7 |
| 7. Analytics API | 21 |
| 8. Visualizacao 3D | 8 |
| 9. Pipeline de Dados/ML | 19 |
| 10. Observabilidade LGTM | 8 |
| 11. Event Sourcing/CQRS | 5 |
| 12. Bounded Contexts | 5 |
| 13. Edge Cases | 10 |
| 14. Alembic Migrations | 4 |
| **TOTAL** | **182 testes** |
