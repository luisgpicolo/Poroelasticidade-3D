# Arquitetura do Poroelasticidade-3D

## Visao Geral

O Poroelasticidade-3D e uma plataforma computacional para simulacao de problemas de poroelasticidade tridimensional baseada nas equacoes de Biot, combinando solvers de elementos finitos (FEM) de alta fidelidade com modelos substitutos (surrogates) de aprendizado de maquina para exploracao interativa em tempo real.

---

## Diagrama de Contexto (C4 - Nivel 1)

### Usuarios

| Ator | Descricao |
|------|-----------|
| **Pesquisador** | Configura simulacoes, analisa resultados, valida modelos |
| **Engenheiro** | Executa simulacoes parametricas, exporta resultados para relatorios |
| **Administrador** | Gerencia usuarios, monitora recursos computacionais |

### Sistemas Externos

| Sistema | Interacao |
|---------|-----------|
| **Gmsh** | Geracao de malhas 3D (importacao) |
| **ParaView** | Visualizacao avancada de resultados (exportacao VTK/XDMF) |
| **ORCID / OAuth** | Autenticacao de usuarios |
| **Object Storage (S3/MinIO)** | Armazenamento de malhas e resultados de simulacao |

---

## Diagrama de Containers (C4 - Nivel 2)

```
+-----------------+       +-------------------+
|   Frontend      |       |   API Gateway     |
|   (React/TS)    |<----->|   (FastAPI)       |
|   Port 3000     |       |   Port 8000       |
+-----------------+       +--------+----------+
                                   |
                    +--------------+--------------+
                    |              |               |
            +-------+----+ +------+------+ +------+------+
            | Simulation | | Visualization| | Analytics   |
            | Service    | | Service      | | Service     |
            | (Python)   | | (Python)     | | (Python)    |
            +-------+----+ +------+------+ +------+------+
                    |              |               |
                    +--------------+--------------+
                                   |
                    +--------------+--------------+
                    |              |               |
            +-------+----+ +------+------+ +------+------+
            | PostgreSQL | | Redis       | | Redis       |
            | (metadata) | | (cache)     | | (broker)    |
            +------------+ +-------------+ +-------------+
```

### Descricao dos Containers

| Container | Tecnologia | Responsabilidade |
|-----------|-----------|------------------|
| **Frontend** | React 18 + TypeScript + Three.js | Interface do usuario, visualizacao 3D interativa |
| **API Gateway** | FastAPI (Python 3.11+) | Roteamento, autenticacao, validacao de requests |
| **Simulation Worker** | Celery + FEniCSx | Execucao assincrona de simulacoes FEM |
| **ML Surrogate Worker** | PyTorch + DeepXDE | Treinamento e inferencia de modelos substitutos |
| **PostgreSQL 16** | Banco relacional | Metadados de simulacoes, usuarios, configuracoes |
| **Redis 7** | Cache in-memory | Cache de resultados, sessoes, pub/sub |
| **Redis 7 (broker)** | Message broker (Celery) | Fila de simulacoes, comunicacao entre servicos |
| **MinIO** | Object storage S3-compativel | Armazenamento de malhas, resultados, checkpoints |

---

## Mapa de Contextos Delimitados (Bounded Contexts)

```
+------------------------------------------------------------------+
|                      Poroelasticidade-3D                         |
|                                                                  |
|  +------------------+    +--------------------+                  |
|  |   Simulation     |    |   Visualization    |                  |
|  |                  |    |                    |                  |
|  |  - Mesh          |    |  - Rendering 3D    |                  |
|  |  - Solver FEM    |--->|  - Cortes/Slices   |                  |
|  |  - Surrogates ML |    |  - Export VTK      |                  |
|  |  - Parametros    |    |  - Animacoes       |                  |
|  +------------------+    +--------------------+                  |
|          |                        ^                              |
|          v                        |                              |
|  +------------------+    +--------------------+                  |
|  |   Analytics      |    |  User Management   |                  |
|  |                  |    |                    |                  |
|  |  - Pos-proc.     |    |  - Autenticacao    |                  |
|  |  - Estatisticas  |--->|  - Autorizacao     |                  |
|  |  - Comparacao    |    |  - Perfis          |                  |
|  |  - Validacao     |    |  - Audit log       |                  |
|  +------------------+    +--------------------+                  |
+------------------------------------------------------------------+
```

### Relacoes entre Contextos

| Relacao | Tipo | Descricao |
|---------|------|-----------|
| Simulation -> Visualization | Published Language | Resultados em formato padrao (XDMF/HDF5) |
| Simulation -> Analytics | Conformist | Analytics consome dados no formato do Simulation |
| Analytics -> User Management | ACL (Anti-Corruption Layer) | Isolamento de dominio via camada de traducao |
| User Management -> todos | Open Host Service | API padronizada de autenticacao/autorizacao |

---

## Escolhas Tecnologicas

| Categoria | Tecnologia | Justificativa |
|-----------|-----------|---------------|
| Solver FEM | FEniCSx / DOLFINx | Referencia em FEM para Python, suporte nativo a poroelasticidade |
| Elementos | Taylor-Hood P2-P1 | Estabilidade inf-sup para Stokes/Biot, sem necessidade de estabilizacao |
| Surrogate ML | FNO (Fourier Neural Operator) | Speedup de 1000x para exploracao parametrica |
| Physics-Informed | PINNs via DeepXDE | Incorporacao de equacoes de Biot como restricoes |
| Backend | FastAPI + Celery | Async nativo, tipagem forte, workers distribuidos |
| Frontend | React + TypeScript + Three.js | Renderizacao 3D no browser, tipagem forte |
| Banco de Dados | PostgreSQL 16 | JSONB para parametros, extensoes espaciais |
| Cache | Redis 7 | Cache de resultados, pub/sub para atualizacoes em tempo real |
| Mensageria | Redis (Celery broker) | Filas de simulacao com prioridade |
| Storage | MinIO (S3) | Armazenamento de malhas e resultados volumetricos |
| Containerizacao | Docker + Docker Compose | Reproducibilidade, isolamento de dependencias FEniCSx |

---

## Arquitetura Hexagonal (Ports & Adapters)

A arquitetura hexagonal (tambem chamada de Ports & Adapters) e o padrao arquitetural central do projeto. Cada contexto delimitado segue este padrao para garantir testabilidade, desacoplamento e facilidade de troca de implementacoes.

### Principio

O dominio (regras de negocio) fica no centro, completamente isolado de detalhes de infraestrutura. A comunicacao com o mundo externo acontece exclusivamente atraves de **portas** (interfaces) e **adaptadores** (implementacoes concretas).

### Diagrama

```
                    +--- Adaptadores de Entrada ---+
                    |                               |
                    |  REST API (FastAPI)           |
                    |  CLI                          |
                    |  gRPC (futuro)                |
                    |                               |
                    +-------+-------+-------+------+
                            |       |       |
                    +-------v-------v-------v------+
                    |                               |
                    |     Portas de Entrada          |
                    |     (interfaces/protocolos)    |
                    |                               |
                    +-------------------------------+
                    |                               |
                    |         DOMINIO               |
                    |                               |
                    |   Entidades:                  |
                    |     Mesh, Simulation,         |
                    |     Material, BoundaryCondition|
                    |                               |
                    |   Servicos de Dominio:        |
                    |     SolverService,            |
                    |     SurrogateService,         |
                    |     ValidationService         |
                    |                               |
                    |   Value Objects:              |
                    |     Pressure, Displacement,   |
                    |     Permeability, YoungModulus |
                    |                               |
                    +-------------------------------+
                    |                               |
                    |     Portas de Saida            |
                    |     (interfaces/protocolos)    |
                    |                               |
                    +-------+-------+-------+------+
                            |       |       |
                    +-------v-------v-------v------+
                    |                               |
                    |  FEniCSx Adapter              |
                    |  DeepXDE/PyTorch Adapter      |
                    |  PostgreSQL Adapter           |
                    |  MinIO Adapter                |
                    |  Redis Broker Adapter         |
                    |                               |
                    +--- Adaptadores de Saida ------+
```

### Portas Principais

| Porta | Tipo | Descricao |
|-------|------|-----------|
| `SolverPort` | Saida | Interface para execucao de simulacoes FEM |
| `SurrogatePort` | Saida | Interface para inferencia de modelos ML |
| `SimulationRepository` | Saida | Persistencia de simulacoes e resultados |
| `MeshRepository` | Saida | Armazenamento e recuperacao de malhas |
| `MessageBrokerPort` | Saida | Publicacao de eventos e filas de trabalho |
| `CreateSimulationUseCase` | Entrada | Criacao e configuracao de nova simulacao |
| `RunSimulationUseCase` | Entrada | Execucao de simulacao com parametros |
| `QueryResultsUseCase` | Entrada | Consulta de resultados pos-processados |

### Beneficios neste Projeto

1. **Troca de solver**: substituir FEniCSx por deal.II sem alterar o dominio
2. **Testabilidade**: testes unitarios do dominio sem FEniCSx instalado
3. **Surrogate transparente**: alternar entre FEM e ML sem mudar a API
4. **Multiplos frontends**: REST, CLI e gRPC usando as mesmas portas de entrada
