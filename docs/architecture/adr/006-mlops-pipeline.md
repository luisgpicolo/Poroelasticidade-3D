# ADR 006: MLflow + DVC + Dagster for ML Lifecycle Management

## Status

**Accepted** - 2026-03-29

## Context

The Poroelasticidade-3D platform trains and deploys machine learning surrogate models (FNO, PINNs) that approximate Biot's poroelasticity equations (ADR-003). Managing the ML lifecycle introduces several challenges:

- **Experiment tracking**: Comparing FNO architectures (number of Fourier modes, layer depth, learning rates) across hundreds of training runs requires structured logging of hyperparameters, metrics, and artifacts.
- **Data versioning**: Training datasets consist of large HDF5 files (hundreds of GB) containing FEniCSx simulation snapshots. These datasets evolve as new simulations are added, and reproducibility demands version control for data alongside code.
- **Pipeline orchestration**: The end-to-end ML pipeline (data generation via FEniCSx, preprocessing, training, evaluation, deployment) involves multiple steps with dependencies, retries, and scheduling requirements.
- **Model registry**: Production surrogate models need versioning, staging/production promotion, and rollback capabilities.
- **Reproducibility**: For an MBA thesis, every result must be reproducible: the exact code, data, hyperparameters, and environment that produced each model must be traceable.

## Decision

We adopt a three-tool MLOps stack:

### 1. MLflow -- Experiment Tracking and Model Registry

- **Experiment tracking**: Log hyperparameters, training metrics (loss curves, validation errors), and artifacts (model checkpoints, plots) for every training run.
- **Model registry**: Version surrogate models with staging/production lifecycle. Each registered model includes metadata (training data version, FEniCSx simulation IDs, benchmark validation results).
- **Deployment**: MLflow Serving for model inference endpoints (complements the `FNOSurrogateAdapter` in the hexagonal architecture).
- **Backend store**: PostgreSQL (shared with the application database, separate schema `mlflow`).
- **Artifact store**: MinIO (S3-compatible, same instance as application storage).

### 2. DVC (Data Version Control) -- Dataset Versioning

- **Data versioning**: Track large HDF5/Zarr training datasets in MinIO with Git-like semantics (`.dvc` files in the repository).
- **Pipeline definition**: `dvc.yaml` defines reproducible data processing pipelines (HDF5 to Zarr conversion, normalization, train/test splits).
- **Remote storage**: MinIO bucket `dvc-storage` for versioned datasets.
- **Integration**: DVC pipelines feed into Dagster for orchestration.

### 3. Dagster -- Pipeline Orchestration

- **DAG orchestration**: Define and execute multi-step ML pipelines as Dagster assets and ops.
- **Scheduling**: Cron-based scheduling for periodic model retraining as new simulation data accumulates.
- **Monitoring**: Dagster UI (Dagit) provides pipeline visualization, run history, and failure alerts.
- **Integration**: Dagster ops invoke DVC for data versioning and MLflow for experiment tracking.

### Pipeline Architecture

```
+-----------+     +-----------+     +-------------+     +-----------+
|  FEniCSx  |     |   DVC     |     |   Dagster   |     |  MLflow   |
|  Solver   |---->|  Dataset  |---->|  Pipeline   |---->| Tracking  |
|  (Celery) |     |  Version  |     |  Orchestr.  |     | + Registry|
+-----------+     +-----------+     +------+------+     +-----------+
                                           |
                                    +------v------+
                                    |  Training   |
                                    |  (PyTorch)  |
                                    +------+------+
                                           |
                                    +------v------+
                                    | Validation  |
                                    | (Terzaghi,  |
                                    |  Mandel)    |
                                    +------+------+
                                           |
                                    +------v------+
                                    |  MLflow     |
                                    |  Model      |
                                    |  Registry   |
                                    +-------------+
```

### Dagster Pipeline Definition

```python
@asset
def simulation_dataset(context) -> pd.DataFrame:
    """Collect completed simulations for training."""
    ...

@asset
def zarr_training_data(simulation_dataset) -> zarr.Array:
    """Convert HDF5 snapshots to Zarr format, version with DVC."""
    ...

@asset
def trained_fno_model(zarr_training_data) -> MLflowModel:
    """Train FNO, log to MLflow, validate against benchmarks."""
    ...

@asset
def validated_surrogate(trained_fno_model) -> RegisteredModel:
    """Run Terzaghi/Mandel benchmarks, promote to staging if passed."""
    ...
```

## Alternatives Considered

### Weights & Biases (W&B)

- **Pros**: Superior experiment tracking UI, built-in hyperparameter sweep (W&B Sweeps), excellent visualization, team collaboration features.
- **Cons**: SaaS-only for full features (data leaves the infrastructure), cost scales with team size and data volume, vendor lock-in.
- **Verdict**: Rejected. For an academic project, data sovereignty and self-hosted infrastructure are preferred. MLflow provides sufficient experiment tracking capabilities.

### Kubeflow Pipelines

- **Pros**: Kubernetes-native, integrates with K8s resource management, supports distributed training.
- **Cons**: Heavy infrastructure requirements (Istio, Argo, MinIO), complex setup, overkill for single-team projects, steep learning curve.
- **Verdict**: Rejected. The complexity overhead is not justified for the current team size and project scope.

### Apache Airflow (instead of Dagster)

- **Pros**: Mature, widely adopted, large community, extensive operator library.
- **Cons**: DAG-centric (not asset-centric), complex XCom for data passing, heavier runtime, no native data lineage.
- **Verdict**: Rejected. Dagster's asset-based model aligns better with ML pipelines where data assets (datasets, models) are the primary abstractions.

### ZenML

- **Pros**: ML-specific pipeline framework, stack abstraction (swap MLflow, cloud storage, etc.), growing community.
- **Cons**: Less mature than Dagster, smaller community, limited production deployments at scale.
- **Verdict**: Rejected. Dagster's maturity and Dagit UI provide more reliability for a thesis project.

## Consequences

### Positive

- **Full reproducibility**: Every trained model can be traced back to the exact dataset version (DVC), code commit (Git), hyperparameters (MLflow), and pipeline run (Dagster).
- **Automated retraining**: As new FEniCSx simulations complete, Dagster pipelines can automatically trigger retraining with expanded datasets.
- **Model governance**: MLflow Model Registry provides clear staging/production lifecycle with human-in-the-loop approval.
- **Self-hosted**: All three tools run on the project's infrastructure (Docker Compose or Kubernetes), with no external SaaS dependencies.
- **Cost-effective**: All tools are open-source with no licensing costs.

### Negative

- **Three-tool complexity**: Operating MLflow + DVC + Dagster requires understanding three distinct tools, their configurations, and their integration points.
- **Infrastructure overhead**: MLflow server, Dagster daemon/webserver, and DVC remote storage add to the infrastructure footprint.
- **Learning curve**: Team members must learn Dagster's asset-based paradigm and DVC's data versioning workflow.
- **Integration maintenance**: Keeping the three tools in sync (e.g., DVC dataset versions referenced in MLflow run metadata) requires custom glue code.

## References

- MLflow documentation: https://mlflow.org/docs/latest/
- DVC documentation: https://dvc.org/doc
- Dagster documentation: https://docs.dagster.io/
- "Machine Learning Engineering" by Andriy Burkov (2020)
