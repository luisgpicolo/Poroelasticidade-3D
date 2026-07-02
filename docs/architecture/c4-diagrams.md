# C4 Architecture Diagrams

## Overview

This document presents the architecture of the Poroelasticidade-3D platform using the C4 model (Context, Containers, Components, Code) by Simon Brown. All diagrams use Mermaid syntax for version-controlled, text-based diagrams.

---

## Level 1: System Context Diagram

The system context diagram shows the Poroelasticidade-3D platform in relation to its users and external systems.

```mermaid
graph TB
    subgraph Users["Users"]
        Researcher["Researcher<br/><i>Configures simulations,<br/>analyzes results,<br/>validates surrogate models</i>"]
        Engineer["Engineer<br/><i>Runs parametric studies,<br/>optimization,<br/>exports reports</i>"]
        Admin["Administrator<br/><i>Manages users,<br/>monitors resources,<br/>configures platform</i>"]
    end

    Platform["Poroelasticidade-3D<br/><b>Computational Platform</b><br/><i>3D poroelasticity simulation<br/>and interactive exploration<br/>using FEM + ML surrogates</i>"]

    subgraph External["External Systems"]
        Gmsh["Gmsh<br/><i>3D mesh generation</i>"]
        ParaView["ParaView<br/><i>Advanced scientific<br/>visualization</i>"]
        ORCID["ORCID / OAuth2<br/><i>Academic identity<br/>provider</i>"]
        S3["AWS S3 / MinIO<br/><i>Object storage for<br/>meshes and results</i>"]
        HPC["HPC Cluster<br/><i>Multi-node MPI<br/>for large simulations</i>"]
    end

    Researcher -->|configures + analyzes| Platform
    Engineer -->|runs + exports| Platform
    Admin -->|manages + monitors| Platform

    Platform -->|imports .msh meshes| Gmsh
    Platform -->|exports VTK/XDMF| ParaView
    Platform -->|authenticates via OAuth2| ORCID
    Platform -->|stores/retrieves data| S3
    Platform -->|submits large jobs| HPC

    classDef platform fill:#1565c0,color:#fff,stroke:#0d47a1
    classDef user fill:#e3f2fd,stroke:#1565c0
    classDef external fill:#f3e5f5,stroke:#7b1fa2

    class Platform platform
    class Researcher,Engineer,Admin user
    class Gmsh,ParaView,ORCID,S3,HPC external
```

---

## Level 2: Container Diagram

The container diagram shows the high-level technical building blocks of the platform.

```mermaid
graph TB
    subgraph Users["Users"]
        Browser["Web Browser<br/><i>React SPA</i>"]
        CLI["CLI Tool<br/><i>Typer Python CLI</i>"]
    end

    subgraph Platform["Poroelasticidade-3D Platform"]

        subgraph Frontend["Frontend Container"]
            React["React SPA<br/><b>TypeScript + Three.js</b><br/><i>Port 3000</i><br/>Interactive 3D visualization,<br/>parameter exploration,<br/>dashboard"]
        end

        subgraph Backend["Backend Containers"]
            API["FastAPI Backend<br/><b>Python 3.11+</b><br/><i>Port 8000</i><br/>REST API + WebSocket,<br/>authentication, routing"]

            SimWorker["Simulation Worker<br/><b>Celery + FEniCSx</b><br/>FEM solver execution,<br/>CPU-intensive,<br/>4 CPU / 8 GB RAM"]

            SurrogateWorker["Surrogate Worker<br/><b>Celery + PyTorch</b><br/>FNO/PINN inference<br/>and training,<br/>GPU-accelerated"]

            Beat["Celery Beat<br/><b>Scheduler</b><br/>Periodic tasks,<br/>cleanup, retraining"]
        end

        subgraph Data["Data Stores"]
            Postgres["PostgreSQL 16<br/><i>Port 5432</i><br/>Simulation metadata,<br/>users, event store,<br/>MLflow backend"]

            Redis["Redis 7<br/><i>Port 6379</i><br/>Cache, sessions,<br/>WebSocket pub/sub,<br/>Celery result backend"]

            Broker["Redis 7 (Celery broker)<br/><i>Port 6379, DB 1</i><br/>Task queues,<br/>domain event fanout"]

            MinIO["MinIO<br/><i>Port 9000</i><br/>S3-compatible storage,<br/>meshes, results,<br/>ML models, DVC data"]
        end

        subgraph Auth["Identity"]
            Keycloak["Keycloak<br/><i>Port 8080</i><br/>OAuth2/OIDC provider,<br/>user management,<br/>identity federation"]
        end

        subgraph Monitoring["Observability"]
            Grafana["Grafana<br/><i>Port 3001</i><br/>Dashboards + alerts"]
            Prometheus["Prometheus<br/>Metrics collection"]
            Loki["Loki<br/>Log aggregation"]
            Tempo["Tempo<br/>Distributed tracing"]
            OTel["OTel Collector<br/>Telemetry pipeline"]
        end

        subgraph MLOps["ML Pipeline"]
            MLflow["MLflow<br/><i>Port 5000</i><br/>Experiment tracking,<br/>model registry"]
            Dagster["Dagster<br/><i>Port 3002</i><br/>Pipeline orchestration"]
        end
    end

    Browser -->|HTTPS| React
    CLI -->|HTTPS| API
    React -->|REST + WebSocket| API
    API -->|Celery tasks| Broker
    API -->|cache + pub/sub| Redis
    API -->|queries| Postgres
    API -->|JWT validation| Keycloak
    API -->|file I/O| MinIO
    Broker -->|consume tasks| SimWorker
    Broker -->|consume tasks| SurrogateWorker
    SimWorker -->|store results| MinIO
    SimWorker -->|update status| Postgres
    SimWorker -->|publish events| Broker
    SurrogateWorker -->|store models| MinIO
    SurrogateWorker -->|log experiments| MLflow
    Beat -->|schedule tasks| Broker
    Dagster -->|orchestrate| Broker
    MLflow -->|store artifacts| MinIO
    MLflow -->|store metadata| Postgres
    OTel -->|metrics| Prometheus
    OTel -->|logs| Loki
    OTel -->|traces| Tempo
    Prometheus --> Grafana
    Loki --> Grafana
    Tempo --> Grafana

    classDef frontend fill:#bbdefb,stroke:#1565c0
    classDef backend fill:#c8e6c9,stroke:#2e7d32
    classDef data fill:#fff9c4,stroke:#f9a825
    classDef auth fill:#f8bbd0,stroke:#c62828
    classDef monitoring fill:#e1bee7,stroke:#7b1fa2
    classDef mlops fill:#ffe0b2,stroke:#e65100

    class React frontend
    class API,SimWorker,SurrogateWorker,Beat backend
    class Postgres,Redis,Broker,MinIO data
    class Keycloak auth
    class Grafana,Prometheus,Loki,Tempo,OTel monitoring
    class MLflow,Dagster mlops
```

---

## Level 3: Component Diagram -- Backend (FastAPI)

The component diagram zooms into the FastAPI backend container, showing the internal components following hexagonal architecture.

```mermaid
graph TB
    subgraph API["FastAPI Backend"]

        subgraph Inbound["Inbound Adapters (Driving)"]
            SimRouter["Simulation Router<br/><i>/api/v1/simulations</i><br/>CRUD + execution endpoints"]
            MeshRouter["Mesh Router<br/><i>/api/v1/meshes</i><br/>Upload + listing"]
            ResultRouter["Result Router<br/><i>/api/v1/results</i><br/>Field data queries"]
            SurrogateRouter["Surrogate Router<br/><i>/api/v1/surrogates</i><br/>Inference + training status"]
            AnalyticsRouter["Analytics Router<br/><i>/api/v1/analytics</i><br/>SA + optimization endpoints"]
            WSHandler["WebSocket Handler<br/><i>/ws/simulations/{id}</i><br/>Real-time progress streaming"]
            HealthRouter["Health Router<br/><i>/api/v1/health</i><br/>Health + readiness"]
        end

        subgraph Application["Application Layer"]
            CreateSimUC["CreateSimulation<br/>Use Case"]
            RunSimUC["RunSimulation<br/>Use Case"]
            QueryResultsUC["QueryResults<br/>Use Case"]
            TrainSurrogateUC["TrainSurrogate<br/>Use Case"]
            RunSensitivityUC["RunSensitivity<br/>Use Case"]
            RunOptimizationUC["RunOptimization<br/>Use Case"]
        end

        subgraph Domain["Domain Layer"]
            SimEntity["Simulation<br/>Entity"]
            MeshEntity["Mesh<br/>Entity"]
            MaterialVO["Material<br/>Value Object"]
            PressureVO["Pressure<br/>Value Object"]
            SolverPort["SolverPort<br/><i>Protocol</i>"]
            SurrogatePort["SurrogatePort<br/><i>Protocol</i>"]
            SimRepoPort["SimulationRepository<br/><i>Protocol</i>"]
            MeshRepoPort["MeshRepository<br/><i>Protocol</i>"]
            BrokerPort["MessageBrokerPort<br/><i>Protocol</i>"]
            EventStorePort["EventStorePort<br/><i>Protocol</i>"]
            ValidationSvc["ValidationService<br/>Domain Service"]
        end

        subgraph Outbound["Outbound Adapters (Driven)"]
            FEniCSxAdapter["FEniCSx<br/>Solver Adapter"]
            FNOAdapter["FNO Surrogate<br/>Adapter"]
            PINNAdapter["PINN Surrogate<br/>Adapter"]
            PostgresAdapter["PostgreSQL<br/>Repository Adapter"]
            MinIOAdapter["MinIO<br/>Storage Adapter"]
            BrokerAdapter["Redis (Celery)<br/>Broker Adapter"]
            RedisAdapter["Redis<br/>Cache Adapter"]
            EventStoreAdapter["PostgreSQL<br/>Event Store Adapter"]
            KeycloakAdapter["Keycloak<br/>Auth Adapter"]
        end
    end

    SimRouter --> CreateSimUC
    SimRouter --> RunSimUC
    ResultRouter --> QueryResultsUC
    SurrogateRouter --> TrainSurrogateUC
    AnalyticsRouter --> RunSensitivityUC
    AnalyticsRouter --> RunOptimizationUC

    CreateSimUC --> SimEntity
    CreateSimUC --> ValidationSvc
    CreateSimUC --> SimRepoPort
    CreateSimUC --> EventStorePort
    RunSimUC --> SolverPort
    RunSimUC --> BrokerPort
    QueryResultsUC --> SimRepoPort
    TrainSurrogateUC --> SurrogatePort
    TrainSurrogateUC --> BrokerPort

    SolverPort -.->|implements| FEniCSxAdapter
    SurrogatePort -.->|implements| FNOAdapter
    SurrogatePort -.->|implements| PINNAdapter
    SimRepoPort -.->|implements| PostgresAdapter
    MeshRepoPort -.->|implements| MinIOAdapter
    BrokerPort -.->|implements| BrokerAdapter
    EventStorePort -.->|implements| EventStoreAdapter

    classDef inbound fill:#bbdefb,stroke:#1565c0
    classDef application fill:#c8e6c9,stroke:#2e7d32
    classDef domain fill:#fff9c4,stroke:#f9a825
    classDef outbound fill:#ffccbc,stroke:#bf360c

    class SimRouter,MeshRouter,ResultRouter,SurrogateRouter,AnalyticsRouter,WSHandler,HealthRouter inbound
    class CreateSimUC,RunSimUC,QueryResultsUC,TrainSurrogateUC,RunSensitivityUC,RunOptimizationUC application
    class SimEntity,MeshEntity,MaterialVO,PressureVO,SolverPort,SurrogatePort,SimRepoPort,MeshRepoPort,BrokerPort,EventStorePort,ValidationSvc domain
    class FEniCSxAdapter,FNOAdapter,PINNAdapter,PostgresAdapter,MinIOAdapter,BrokerAdapter,RedisAdapter,EventStoreAdapter,KeycloakAdapter outbound
```

---

## Level 4: Code Diagram -- Simulation Bounded Context

The code diagram shows the internal class structure of the Simulation bounded context.

```mermaid
classDiagram
    direction TB

    namespace Domain_Entities {
        class Simulation {
            +UUID id
            +str name
            +SimulationStatus status
            +UUID mesh_id
            +Material material
            +list~BoundaryCondition~ boundary_conditions
            +SolverConfig solver_config
            +TimeSteppingConfig time_stepping
            +DateTime created_at
            +DateTime completed_at
            +list~DomainEvent~ pending_events
            +create(config: CreateSimulationDTO) Simulation
            +configure(params: ConfigureDTO) None
            +start() None
            +record_step(step: StepData) None
            +complete(result: ResultSummary) None
            +fail(error: SolverError) None
            +cancel(reason: str) None
        }

        class Mesh {
            +UUID id
            +str name
            +str file_path
            +MeshFormat format
            +int num_elements
            +int num_nodes
            +ElementType element_type
            +BoundingBox bounding_box
            +DateTime uploaded_at
        }
    }

    namespace Domain_ValueObjects {
        class Material {
            +float youngs_modulus_E
            +float poisson_ratio_nu
            +float permeability_k
            +float biot_coefficient_alpha
            +float biot_modulus_M
            +float fluid_viscosity_mu
            +validate() None
            +bulk_modulus() float
            +shear_modulus() float
            +lame_first() float
        }

        class Pressure {
            +float value_pa
            +to_kpa() float
            +to_mpa() float
        }

        class Displacement {
            +float value_m
            +to_mm() float
        }

        class SolverConfig {
            +str solver_type
            +str element_type
            +str linear_solver
            +str preconditioner
            +float tolerance
            +int max_iterations
        }

        class TimeSteppingConfig {
            +float dt
            +float t_start
            +float t_end
            +int num_steps
        }

        class BoundaryCondition {
            +str bc_type
            +str region
            +float value
            +str component
        }

        class SimulationStatus {
            <<enumeration>>
            DRAFT
            CONFIGURED
            QUEUED
            RUNNING
            COMPLETED
            FAILED
            CANCELLED
        }
    }

    namespace Domain_Ports {
        class SolverPort {
            <<Protocol>>
            +solve(config: SimulationConfig) SimulationResult
            +solve_timestep(state: SolverState, dt: float) SolverState
            +get_fields(state: SolverState) dict
        }

        class SurrogatePort {
            <<Protocol>>
            +predict(config: SimulationConfig) SimulationResult
            +uncertainty(config: SimulationConfig) float
        }

        class SimulationRepository {
            <<Protocol>>
            +save(simulation: Simulation) None
            +get_by_id(id: UUID) Simulation
            +list(filters: FilterDTO) list~Simulation~
            +delete(id: UUID) None
        }

        class MeshRepository {
            <<Protocol>>
            +upload(mesh: Mesh, file: bytes) None
            +download(id: UUID) bytes
            +get_metadata(id: UUID) Mesh
        }

        class EventStorePort {
            <<Protocol>>
            +append(event: DomainEvent) None
            +get_events(aggregate_id: UUID) list~DomainEvent~
        }

        class MessageBrokerPort {
            <<Protocol>>
            +publish(event: DomainEvent) None
            +subscribe(event_type: str, handler: Callable) None
        }
    }

    namespace Domain_Services {
        class ValidationService {
            +validate_material(material: Material) None
            +validate_mesh_compatibility(mesh: Mesh, solver: str) None
            +validate_boundary_conditions(bcs: list, mesh: Mesh) None
            +estimate_memory(mesh: Mesh, solver: str) int
        }
    }

    namespace Application_UseCases {
        class CreateSimulationUseCase {
            -SimulationRepository repo
            -ValidationService validator
            -EventStorePort event_store
            +execute(dto: CreateSimulationDTO) SimulationResponseDTO
        }

        class RunSimulationUseCase {
            -SimulationRepository repo
            -MessageBrokerPort broker
            -EventStorePort event_store
            +execute(simulation_id: UUID) None
        }

        class QueryResultsUseCase {
            -SimulationRepository repo
            -MeshRepository mesh_repo
            +execute(simulation_id: UUID, field: str, timestep: int) FieldDataDTO
        }
    }

    namespace Adapters_Outbound {
        class FEniCSxSolverAdapter {
            +solve(config) SimulationResult
            +solve_timestep(state, dt) SolverState
            +get_fields(state) dict
        }

        class FNOSurrogateAdapter {
            -model: FNOModel
            -device: str
            +predict(config) SimulationResult
            +uncertainty(config) float
        }

        class PostgresSimulationRepo {
            -session_factory: SessionFactory
            +save(simulation) None
            +get_by_id(id) Simulation
            +list(filters) list
            +delete(id) None
        }
    }

    Simulation --> Material
    Simulation --> SolverConfig
    Simulation --> TimeSteppingConfig
    Simulation --> BoundaryCondition
    Simulation --> SimulationStatus

    CreateSimulationUseCase --> SimulationRepository
    CreateSimulationUseCase --> ValidationService
    CreateSimulationUseCase --> EventStorePort
    RunSimulationUseCase --> SimulationRepository
    RunSimulationUseCase --> MessageBrokerPort
    QueryResultsUseCase --> SimulationRepository
    QueryResultsUseCase --> MeshRepository

    FEniCSxSolverAdapter ..|> SolverPort
    FNOSurrogateAdapter ..|> SurrogatePort
    PostgresSimulationRepo ..|> SimulationRepository
```

---

## Deployment Diagram

```mermaid
graph TB
    subgraph AWS["AWS Cloud"]
        subgraph VPC["VPC (10.0.0.0/16)"]
            subgraph PublicSubnet["Public Subnets"]
                ALB["Application<br/>Load Balancer"]
                CloudFront["CloudFront<br/>CDN"]
            end

            subgraph PrivateSubnet["Private Subnets"]
                subgraph EKS["EKS Cluster"]
                    subgraph AppNodes["Application Node Group"]
                        APIPod["API Pods (x3)"]
                        FrontPod["Frontend Pods (x2)"]
                    end

                    subgraph WorkerNodes["Worker Node Group (CPU)"]
                        SimPod["Simulation<br/>Worker Pods"]
                    end

                    subgraph GPUNodes["GPU Node Group"]
                        MLPod["Surrogate<br/>Worker Pods"]
                    end

                    subgraph MonitorNodes["Monitoring"]
                        GrafPod["Grafana"]
                        PromPod["Prometheus"]
                        LokiPod["Loki"]
                    end
                end

                RDS["RDS PostgreSQL 16<br/>Multi-AZ"]
                ElastiCache["ElastiCache Redis 7<br/>Cluster Mode"]
                BrokerCache["ElastiCache Redis 7<br/>Celery broker"]
            end

            subgraph StorageSubnet["Storage"]
                S3Bucket["S3 Bucket<br/>Meshes + Results"]
                S3ML["S3 Bucket<br/>ML Models + DVC"]
            end
        end

        Route53["Route 53<br/>DNS"]
        ACM["ACM<br/>SSL Certificates"]
        SecretsManager["Secrets Manager"]
        WAF["WAF"]
    end

    Internet["Internet"] --> Route53
    Route53 --> CloudFront
    CloudFront --> ALB
    WAF --> ALB
    ALB --> APIPod
    ALB --> FrontPod
    APIPod --> RDS
    APIPod --> ElastiCache
    APIPod --> BrokerCache
    APIPod --> S3Bucket
    SimPod --> S3Bucket
    SimPod --> BrokerCache
    MLPod --> S3ML
    MLPod --> BrokerCache

    classDef aws fill:#ff9900,color:#fff
    classDef k8s fill:#326ce5,color:#fff
    classDef storage fill:#3f8624,color:#fff

    class ALB,CloudFront,Route53,ACM,WAF,SecretsManager aws
    class APIPod,FrontPod,SimPod,MLPod,GrafPod,PromPod,LokiPod k8s
    class RDS,ElastiCache,BrokerCache,S3Bucket,S3ML storage
```

---

## References

- Simon Brown, "The C4 Model for Visualising Software Architecture": https://c4model.com/
- ADR-001: Hexagonal Architecture
- ADR-005: Kubernetes Orchestration
- ADR-008: Keycloak Authentication
- ADR-011: Observability Stack
