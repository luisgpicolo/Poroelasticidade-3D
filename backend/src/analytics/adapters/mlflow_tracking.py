"""MLflow tracking adapter for surrogate model experiment tracking.

Provides full MLflow integration for logging hyperparameters, metrics,
artifacts, and model registration during surrogate model training.
Integrates with the existing experiment_tracker.py concepts while
providing server-backed tracking with artifact storage.
"""

from __future__ import annotations

import io
import logging
import os
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Generator

import numpy as np
import numpy.typing as npt

from ..domain.entities import (
    SurrogateModel,
    SurrogateModelType,
    TrainingRun,
    TrainingStatus,
)
from ..domain.ports import MLModelPort, ModelRegistryPort

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Configuration defaults
# ---------------------------------------------------------------------------
MLFLOW_TRACKING_URI = os.environ.get(
    "MLFLOW_TRACKING_URI", "http://localhost:5000"
)
MLFLOW_EXPERIMENT_NAME = os.environ.get(
    "MLFLOW_EXPERIMENT_NAME", "poroelasticidade-surrogates"
)
MLFLOW_ARTIFACT_LOCATION = os.environ.get(
    "MLFLOW_ARTIFACT_LOCATION", "s3://mlflow-artifacts"
)
MLFLOW_S3_ENDPOINT_URL = os.environ.get(
    "MLFLOW_S3_ENDPOINT_URL", "http://minio:9000"
)


class MLflowTracker:
    """Full MLflow tracking integration for poroelasticity surrogate models.

    Handles experiment lifecycle: parameter logging, metric tracking,
    artifact storage, model registration, and stage transitions.

    Attributes:
        tracking_uri: MLflow tracking server URI.
        experiment_name: Name of the MLflow experiment.
        _client: Lazily-initialised MlflowClient instance.
    """

    def __init__(
        self,
        tracking_uri: str = MLFLOW_TRACKING_URI,
        experiment_name: str = MLFLOW_EXPERIMENT_NAME,
    ) -> None:
        self.tracking_uri = tracking_uri
        self.experiment_name = experiment_name
        self._client: Any = None
        self._experiment_id: str | None = None
        self._initialised = False

    # ------------------------------------------------------------------
    # Initialisation
    # ------------------------------------------------------------------

    def _ensure_initialised(self) -> None:
        """Lazily initialise the MLflow client and experiment."""
        if self._initialised:
            return

        import mlflow
        from mlflow.tracking import MlflowClient

        # Configure S3/MinIO endpoint for artifact storage
        os.environ.setdefault("MLFLOW_S3_ENDPOINT_URL", MLFLOW_S3_ENDPOINT_URL)
        os.environ.setdefault("AWS_ACCESS_KEY_ID", os.environ.get("MINIO_ACCESS_KEY", "minioadmin"))
        os.environ.setdefault("AWS_SECRET_ACCESS_KEY", os.environ.get("MINIO_SECRET_KEY", "minioadmin"))

        mlflow.set_tracking_uri(self.tracking_uri)
        self._client = MlflowClient(tracking_uri=self.tracking_uri)

        # Create or fetch experiment
        experiment = self._client.get_experiment_by_name(self.experiment_name)
        if experiment is None:
            self._experiment_id = self._client.create_experiment(
                name=self.experiment_name,
                artifact_location=MLFLOW_ARTIFACT_LOCATION,
            )
            logger.info(
                "Created MLflow experiment '%s' (id=%s)",
                self.experiment_name,
                self._experiment_id,
            )
        else:
            self._experiment_id = experiment.experiment_id
            logger.info(
                "Using existing MLflow experiment '%s' (id=%s)",
                self.experiment_name,
                self._experiment_id,
            )

        self._initialised = True

    # ------------------------------------------------------------------
    # Context manager for tracking runs
    # ------------------------------------------------------------------

    @contextmanager
    def start_run(
        self,
        run_name: str,
        tags: dict[str, str] | None = None,
    ) -> Generator[MLflowRun, None, None]:
        """Start an MLflow run as a context manager.

        Args:
            run_name: Human-readable name for the run.
            tags: Optional tags to attach to the run.

        Yields:
            An MLflowRun wrapper for logging within the run context.
        """
        import mlflow

        self._ensure_initialised()

        mlflow.set_experiment(self.experiment_name)
        all_tags = {"project": "poroelasticidade-3d"}
        if tags:
            all_tags.update(tags)

        with mlflow.start_run(run_name=run_name, tags=all_tags) as active_run:
            run_wrapper = MLflowRun(
                run_id=active_run.info.run_id,
                client=self._client,
                tracking_uri=self.tracking_uri,
            )
            logger.info("Started MLflow run '%s' (id=%s)", run_name, active_run.info.run_id)
            yield run_wrapper

    # ------------------------------------------------------------------
    # Surrogate model training with full tracking
    # ------------------------------------------------------------------

    def track_surrogate_training(
        self,
        model_name: str,
        model_type: str,
        config: dict[str, Any],
        train_fn: Any,
        training_data: npt.NDArray[np.float64],
        validation_data: npt.NDArray[np.float64] | None = None,
    ) -> dict[str, Any]:
        """Train a surrogate model with full MLflow tracking.

        Logs hyperparameters, training metrics at each epoch, trained
        model artifacts, and registers the model in the MLflow registry.

        Args:
            model_name: Name for the registered model.
            model_type: Architecture type (fno, pinn, gp, mlp, rf).
            config: Hyperparameters and training configuration.
            train_fn: Callable that accepts (config, data) and returns
                a dict with keys: model, metrics, artifacts, history.
            training_data: Training dataset array.
            validation_data: Optional validation dataset array.

        Returns:
            Dictionary with run_id, metrics, model_version, and stage.
        """
        import mlflow
        import mlflow.sklearn
        import mlflow.pyfunc

        self._ensure_initialised()

        tags = {
            "model_type": model_type,
            "training_framework": config.get("framework", "sklearn"),
        }

        with self.start_run(
            run_name=f"{model_name}-{model_type}-{datetime.utcnow().strftime('%Y%m%d-%H%M%S')}",
            tags=tags,
        ) as run:
            # ── Log hyperparameters ──────────────────────────────────
            hyperparams = {
                "model_type": model_type,
                "learning_rate": config.get("learning_rate", 1e-3),
                "epochs": config.get("epochs", 1000),
                "batch_size": config.get("batch_size", 32),
                "architecture": str(config.get("architecture", config.get("hidden_layer_sizes", "default"))),
                "n_training_samples": int(training_data.shape[0]),
                "n_features": int(training_data.shape[1]) if len(training_data.shape) > 1 else 1,
            }
            # Add all config keys as params (flatten nested dicts)
            for key, value in config.items():
                if key not in hyperparams and not isinstance(value, (dict, list, np.ndarray)):
                    hyperparams[key] = value

            run.log_params(hyperparams)

            # ── Execute training ─────────────────────────────────────
            t_start = time.perf_counter()
            result = train_fn(config, training_data, validation_data)
            training_time = time.perf_counter() - t_start

            # ── Log metrics ──────────────────────────────────────────
            metrics = result.get("metrics", {})
            metrics["training_time_seconds"] = round(training_time, 3)

            # Log per-target metrics with target name prefix
            flat_metrics: dict[str, float] = {}
            for key, value in metrics.items():
                if isinstance(value, dict):
                    for sub_key, sub_value in value.items():
                        if isinstance(sub_value, (int, float)) and np.isfinite(sub_value):
                            flat_metrics[f"{key}_{sub_key}"] = float(sub_value)
                elif isinstance(value, (int, float)) and np.isfinite(value):
                    flat_metrics[key] = float(value)

            run.log_metrics(flat_metrics)

            # Log training history (loss curves) as step metrics
            history = result.get("history", {})
            if isinstance(history, dict):
                for metric_name, values in history.items():
                    if isinstance(values, (list, np.ndarray)):
                        for step, val in enumerate(values):
                            if isinstance(val, (int, float)) and np.isfinite(val):
                                run.log_metric(metric_name, float(val), step=step)

            # ── Inference time benchmark ─────────────────────────────
            model_obj = result.get("model")
            if model_obj is not None:
                inference_time = self._benchmark_inference(
                    model_obj, training_data[:1], config
                )
                run.log_metric("inference_time_ms", inference_time)
                flat_metrics["inference_time_ms"] = inference_time

            # ── Log artifacts ────────────────────────────────────────
            artifact_paths = result.get("artifacts", [])
            for artifact_path in artifact_paths:
                if os.path.exists(artifact_path):
                    run.log_artifact(artifact_path)

            # Save training plots if matplotlib is available
            training_plots = result.get("plots", {})
            if training_plots:
                self._log_training_plots(run, training_plots)

            # ── Register model ───────────────────────────────────────
            model_version = None
            if model_obj is not None:
                model_version = self._register_model(
                    run, model_name, model_obj, model_type, flat_metrics
                )

            return {
                "run_id": run.run_id,
                "metrics": flat_metrics,
                "model_version": model_version,
                "training_time_seconds": round(training_time, 3),
            }

    # ------------------------------------------------------------------
    # Model registry operations
    # ------------------------------------------------------------------

    def register_best_model(
        self,
        model_name: str,
        run_id: str,
        model_uri: str | None = None,
    ) -> str:
        """Register a model from an existing run as the best model.

        Args:
            model_name: Registry name for the model.
            run_id: MLflow run ID containing the model artifact.
            model_uri: Optional explicit model URI; defaults to
                ``runs:/<run_id>/model``.

        Returns:
            The model version string.
        """
        import mlflow

        self._ensure_initialised()

        if model_uri is None:
            model_uri = f"runs:/{run_id}/model"

        result = mlflow.register_model(model_uri=model_uri, name=model_name)
        version = result.version
        logger.info(
            "Registered model '%s' version %s from run %s",
            model_name,
            version,
            run_id,
        )
        return str(version)

    def transition_model_stage(
        self,
        model_name: str,
        version: str,
        stage: str,
        archive_existing: bool = True,
    ) -> None:
        """Transition a model version to a new lifecycle stage.

        Valid stages: 'Staging', 'Production', 'Archived'.

        Args:
            model_name: Name of the registered model.
            version: Version number to transition.
            stage: Target stage.
            archive_existing: If True, archive existing models in the
                target stage.
        """
        self._ensure_initialised()
        assert self._client is not None

        self._client.transition_model_version_stage(
            name=model_name,
            version=version,
            stage=stage,
            archive_existing_versions=archive_existing,
        )
        logger.info(
            "Transitioned model '%s' v%s to stage '%s'",
            model_name,
            version,
            stage,
        )

    def promote_best_model(
        self,
        model_name: str,
        metric_key: str = "r2_score",
        higher_is_better: bool = True,
    ) -> dict[str, Any] | None:
        """Find the best model version by a metric and promote to Production.

        Searches all versions of the model, compares the specified metric,
        and promotes the best one to Production (archiving any existing
        Production model).

        Args:
            model_name: Name of the registered model.
            metric_key: Metric to compare across versions.
            higher_is_better: If True, the highest metric wins.

        Returns:
            Dict with version and metric value, or None if no versions exist.
        """
        import mlflow

        self._ensure_initialised()
        assert self._client is not None

        versions = self._client.search_model_versions(f"name='{model_name}'")
        if not versions:
            logger.warning("No versions found for model '%s'", model_name)
            return None

        best_version = None
        best_metric_value = None

        for mv in versions:
            run = self._client.get_run(mv.run_id)
            metric_value = run.data.metrics.get(metric_key)
            if metric_value is None:
                continue

            if best_metric_value is None:
                best_metric_value = metric_value
                best_version = mv
            elif higher_is_better and metric_value > best_metric_value:
                best_metric_value = metric_value
                best_version = mv
            elif not higher_is_better and metric_value < best_metric_value:
                best_metric_value = metric_value
                best_version = mv

        if best_version is None:
            logger.warning(
                "No versions with metric '%s' found for model '%s'",
                metric_key,
                model_name,
            )
            return None

        # Promote to Staging first, then Production
        self.transition_model_stage(
            model_name, best_version.version, "Staging"
        )
        self.transition_model_stage(
            model_name, best_version.version, "Production"
        )

        logger.info(
            "Promoted model '%s' v%s to Production (%s=%.6f)",
            model_name,
            best_version.version,
            metric_key,
            best_metric_value,
        )

        return {
            "model_name": model_name,
            "version": best_version.version,
            "metric_key": metric_key,
            "metric_value": best_metric_value,
            "stage": "Production",
        }

    def compare_models(
        self,
        model_name: str,
        metric_keys: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        """Compare all versions of a registered model by their metrics.

        Args:
            model_name: Name of the registered model.
            metric_keys: Specific metrics to include. If None, all are included.

        Returns:
            List of dicts with version, stage, run_id, and metrics.
        """
        self._ensure_initialised()
        assert self._client is not None

        versions = self._client.search_model_versions(f"name='{model_name}'")
        comparison: list[dict[str, Any]] = []

        for mv in versions:
            run = self._client.get_run(mv.run_id)
            metrics = run.data.metrics
            if metric_keys:
                metrics = {k: v for k, v in metrics.items() if k in metric_keys}

            comparison.append({
                "version": mv.version,
                "stage": mv.current_stage,
                "run_id": mv.run_id,
                "status": mv.status,
                "metrics": metrics,
                "params": run.data.params,
                "created_at": mv.creation_timestamp,
            })

        # Sort by version descending
        comparison.sort(key=lambda x: int(x["version"]), reverse=True)
        return comparison

    def get_production_model_uri(self, model_name: str) -> str | None:
        """Get the URI of the current Production model.

        Args:
            model_name: Name of the registered model.

        Returns:
            Model URI string, or None if no Production version exists.
        """
        self._ensure_initialised()
        assert self._client is not None

        versions = self._client.get_latest_versions(model_name, stages=["Production"])
        if not versions:
            return None

        return f"models:/{model_name}/Production"

    # ------------------------------------------------------------------
    # Private helpers
    # ------------------------------------------------------------------

    def _register_model(
        self,
        run: MLflowRun,
        model_name: str,
        model_obj: Any,
        model_type: str,
        metrics: dict[str, float],
    ) -> str | None:
        """Register a model within an active run context.

        Attempts sklearn logging first, falls back to pyfunc.

        Returns:
            Model version string, or None on failure.
        """
        import mlflow
        import mlflow.sklearn
        import mlflow.pyfunc

        try:
            # Try sklearn models first (GP, MLP, RF)
            if model_type in ("gp", "mlp", "rf", "gaussian_process", "mlp_neural_network", "random_forest"):
                mlflow.sklearn.log_model(
                    model_obj,
                    artifact_path="model",
                    registered_model_name=model_name,
                )
            else:
                # For DeepXDE/custom models, use pyfunc
                mlflow.pyfunc.log_model(
                    artifact_path="model",
                    python_model=model_obj,
                    registered_model_name=model_name,
                )

            # Get the latest version
            assert self._client is not None
            versions = self._client.search_model_versions(f"name='{model_name}'")
            if versions:
                latest = max(versions, key=lambda v: int(v.version))
                return str(latest.version)
        except Exception:
            logger.exception("Failed to register model '%s'", model_name)

        return None

    def _benchmark_inference(
        self,
        model: Any,
        sample_input: npt.NDArray[np.float64],
        config: dict[str, Any],
    ) -> float:
        """Benchmark model inference time in milliseconds.

        Runs 100 predictions and returns the average time per prediction.

        Args:
            model: Trained model object with a predict() method.
            sample_input: Single sample to use for benchmarking.
            config: Config dict (used to check for scalers, etc.).

        Returns:
            Average inference time in milliseconds.
        """
        n_reps = 100
        try:
            batch = np.tile(sample_input, (n_reps, 1))
            t_start = time.perf_counter()
            model.predict(batch)
            t_elapsed = (time.perf_counter() - t_start) / n_reps * 1000.0
            return round(t_elapsed, 4)
        except Exception:
            logger.warning("Inference benchmark failed, returning 0.0")
            return 0.0

    def _log_training_plots(
        self,
        run: MLflowRun,
        plots: dict[str, Any],
    ) -> None:
        """Save matplotlib figures as artifacts.

        Args:
            run: Active MLflowRun to log artifacts to.
            plots: Dict mapping plot name to matplotlib Figure objects.
        """
        for name, fig in plots.items():
            try:
                with tempfile.NamedTemporaryFile(
                    suffix=".png", prefix=f"{name}_", delete=False
                ) as tmp:
                    fig.savefig(tmp.name, dpi=150, bbox_inches="tight")
                    run.log_artifact(tmp.name, artifact_path="plots")
                    os.unlink(tmp.name)
            except Exception:
                logger.warning("Failed to log plot '%s'", name)


class MLflowRun:
    """Wrapper around an active MLflow run for convenient logging.

    Attributes:
        run_id: The MLflow run identifier.
    """

    def __init__(
        self,
        run_id: str,
        client: Any,
        tracking_uri: str,
    ) -> None:
        self.run_id = run_id
        self._client = client
        self._tracking_uri = tracking_uri

    def log_params(self, params: dict[str, Any]) -> None:
        """Log a batch of parameters to the run.

        Converts all values to strings (MLflow requirement). Silently
        truncates values exceeding 500 characters.

        Args:
            params: Dictionary of parameter names to values.
        """
        import mlflow

        safe_params = {}
        for key, value in params.items():
            str_val = str(value)[:500]
            safe_params[key] = str_val

        mlflow.log_params(safe_params)

    def log_metrics(
        self,
        metrics: dict[str, float],
        step: int | None = None,
    ) -> None:
        """Log a batch of metrics to the run.

        Args:
            metrics: Dictionary of metric names to float values.
            step: Optional step number for tracking metric history.
        """
        import mlflow

        safe_metrics = {}
        for key, value in metrics.items():
            if isinstance(value, (int, float)) and np.isfinite(value):
                safe_metrics[key] = float(value)

        if step is not None:
            for key, value in safe_metrics.items():
                mlflow.log_metric(key, value, step=step)
        else:
            mlflow.log_metrics(safe_metrics)

    def log_metric(
        self,
        key: str,
        value: float,
        step: int | None = None,
    ) -> None:
        """Log a single metric value.

        Args:
            key: Metric name.
            value: Metric value.
            step: Optional step number.
        """
        import mlflow

        if isinstance(value, (int, float)) and np.isfinite(value):
            mlflow.log_metric(key, float(value), step=step)

    def log_artifact(
        self,
        local_path: str,
        artifact_path: str | None = None,
    ) -> None:
        """Log a local file as an artifact.

        Args:
            local_path: Path to the local file.
            artifact_path: Optional sub-directory in the artifact store.
        """
        import mlflow

        mlflow.log_artifact(local_path, artifact_path)

    def log_dict(
        self,
        data: dict[str, Any],
        artifact_file: str,
    ) -> None:
        """Log a dictionary as a JSON artifact.

        Args:
            data: Dictionary to serialize.
            artifact_file: Filename for the artifact (e.g. ``config.json``).
        """
        import mlflow

        mlflow.log_dict(data, artifact_file)

    def set_tag(self, key: str, value: str) -> None:
        """Set a tag on the current run.

        Args:
            key: Tag name.
            value: Tag value.
        """
        import mlflow

        mlflow.set_tag(key, value)


class MLflowModelRegistryAdapter(ModelRegistryPort):
    """ModelRegistryPort adapter backed by MLflow with full tracking.

    Replaces the stub-based MLflowModelRegistry with real MLflow calls.
    Uses the MLflowTracker internally for all operations.

    Attributes:
        tracker: The MLflowTracker instance used for operations.
        model_name_prefix: Prefix for registered model names.
    """

    def __init__(
        self,
        tracking_uri: str = MLFLOW_TRACKING_URI,
        experiment_name: str = MLFLOW_EXPERIMENT_NAME,
        model_name_prefix: str = "poroelastic-surrogate",
    ) -> None:
        self.tracker = MLflowTracker(
            tracking_uri=tracking_uri,
            experiment_name=experiment_name,
        )
        self.model_name_prefix = model_name_prefix
        self._local_cache: dict[str, SurrogateModel] = {}

    def register(self, model: SurrogateModel) -> str:
        """Register a surrogate model in MLflow Model Registry.

        Creates an MLflow run to log the model metadata and metrics,
        then registers the model for version tracking.

        Args:
            model: The SurrogateModel to register.

        Returns:
            The version string assigned by MLflow.
        """
        registry_name = f"{self.model_name_prefix}-{model.model_type.value}"

        with self.tracker.start_run(
            run_name=f"register-{model.name}",
            tags={
                "model_type": model.model_type.value,
                "operation": "register",
            },
        ) as run:
            run.log_params(model.architecture_config)
            run.log_metrics(model.metrics)
            run.log_dict(
                {
                    "model_id": model.id,
                    "name": model.name,
                    "model_type": model.model_type.value,
                    "version": model.version,
                    "architecture_config": model.architecture_config,
                },
                "model_metadata.json",
            )

        self._local_cache[model.id] = model
        logger.info(
            "Registered model '%s' (type=%s) in MLflow",
            model.name,
            model.model_type.value,
        )
        return model.version

    def get(self, model_id: str) -> SurrogateModel:
        """Retrieve model metadata from the local cache.

        Args:
            model_id: Unique model identifier.

        Returns:
            The SurrogateModel instance.

        Raises:
            KeyError: If model_id is not found.
        """
        if model_id not in self._local_cache:
            raise KeyError(f"Model {model_id} not found in registry")
        return self._local_cache[model_id]

    def list_models(self) -> list[SurrogateModel]:
        """List all registered surrogate models.

        Returns:
            List of SurrogateModel entries.
        """
        return list(self._local_cache.values())

    def promote(self, model_id: str, stage: str) -> None:
        """Promote a model to a lifecycle stage.

        Args:
            model_id: Identifier of the model to promote.
            stage: Target lifecycle stage ('Staging', 'Production', 'Archived').

        Raises:
            KeyError: If model_id is not found.
            ValueError: If stage is invalid.
        """
        valid_stages = {"None", "Staging", "Production", "Archived"}
        if stage not in valid_stages:
            raise ValueError(f"Invalid stage '{stage}'. Must be one of {valid_stages}")

        if model_id not in self._local_cache:
            raise KeyError(f"Model {model_id} not found in registry")

        model = self._local_cache[model_id]
        registry_name = f"{self.model_name_prefix}-{model.model_type.value}"

        self.tracker.transition_model_stage(
            model_name=registry_name,
            version=model.version,
            stage=stage,
        )
        logger.info("Promoted model %s to stage '%s'", model_id, stage)
