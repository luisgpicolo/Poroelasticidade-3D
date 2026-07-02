"""Dagster resources for the poroelasticity ML pipeline.

Provides configurable resources for MLflow tracking, FEM solver access,
and database connectivity that are injected into assets at runtime.
"""

from __future__ import annotations

import os
from typing import Any

import dagster


class MLflowTrackerResource(dagster.ConfigurableResource):
    """Dagster resource wrapping the MLflow tracking client.

    Provides a configured MLflowTracker instance to all assets that need
    experiment tracking, metric logging, or model registry access.

    Attributes:
        tracking_uri: MLflow tracking server URL.
        experiment_name: MLflow experiment name.
        s3_endpoint_url: MinIO/S3 endpoint for artifact storage.
        aws_access_key_id: S3 access key (MinIO default: minioadmin).
        aws_secret_access_key: S3 secret key (MinIO default: minioadmin).
    """

    tracking_uri: str = os.environ.get(
        "MLFLOW_TRACKING_URI", "http://localhost:5000"
    )
    experiment_name: str = os.environ.get(
        "MLFLOW_EXPERIMENT_NAME", "poroelasticidade-surrogates"
    )
    s3_endpoint_url: str = os.environ.get(
        "MLFLOW_S3_ENDPOINT_URL", "http://minio:9000"
    )
    aws_access_key_id: str = os.environ.get("AWS_ACCESS_KEY_ID", "minioadmin")
    aws_secret_access_key: str = os.environ.get(
        "AWS_SECRET_ACCESS_KEY", "minioadmin"
    )

    def get_tracker(self) -> Any:
        """Create and return a configured MLflowTracker instance.

        Sets the necessary environment variables for S3/MinIO artifact
        storage before creating the tracker.

        Returns:
            An MLflowTracker instance ready for use.
        """
        os.environ["MLFLOW_TRACKING_URI"] = self.tracking_uri
        os.environ["MLFLOW_S3_ENDPOINT_URL"] = self.s3_endpoint_url
        os.environ["AWS_ACCESS_KEY_ID"] = self.aws_access_key_id
        os.environ["AWS_SECRET_ACCESS_KEY"] = self.aws_secret_access_key

        from ..adapters.mlflow_tracking import MLflowTracker

        return MLflowTracker(
            tracking_uri=self.tracking_uri,
            experiment_name=self.experiment_name,
        )


class FEMSolverResource(dagster.ConfigurableResource):
    """Dagster resource for running FEM simulations.

    Wraps the BiotSolver for use within the Dagster pipeline. Provides
    configuration for mesh resolution, time stepping, and material
    parameter ranges.

    Attributes:
        solver_type: Solver backend ('terzaghi' for analytical, 'fenicsx' for FEM).
        mesh_resolution: Number of elements per dimension.
        time_steps: Number of time steps for transient simulations.
        loading_pressure: Applied load in Pascals.
        domain_height: Domain height in metres.
    """

    solver_type: str = "terzaghi"
    mesh_resolution: int = 10
    time_steps: int = 10
    loading_pressure: float = 1e6
    domain_height: float = 1.0

    def run_simulation(
        self,
        params: dict[str, float],
    ) -> dict[str, float]:
        """Run a single simulation with the given material parameters.

        Args:
            params: Dictionary with keys 'permeability', 'young_modulus',
                'biot_coefficient', 'porosity', 'poisson_ratio'.

        Returns:
            Dictionary with 'max_displacement', 'max_pressure',
            'consolidation_time'.
        """
        import math

        k = params["permeability"]
        E = params["young_modulus"]
        alpha = params["biot_coefficient"]
        phi = params["porosity"]
        nu = params["poisson_ratio"]

        P0 = self.loading_pressure
        H = self.domain_height
        mu_f = 1e-3
        total_time = 10.0
        n_fourier = 20

        G = E / (2.0 * (1.0 + nu))
        K_dr = E / (3.0 * (1.0 - 2.0 * nu))
        K_f, K_s = 2.2e9, 36.0e9
        M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)
        S_e = alpha**2 / K_dr + 1.0 / M_biot
        cv = k / (mu_f * S_e)
        mv = 1.0 / (K_dr + 4.0 * G / 3.0)

        Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]
        T_final = cv * total_time / (H * H) if H > 0 else 0.0
        U_final = 1.0 - sum(
            2.0 / (M**2) * math.exp(-(M**2) * T_final) for M in Ms
        )
        max_disp = mv * P0 * H * U_final

        max_pres = 0.0
        for zN in [i / 20.0 for i in range(21)]:
            p_val = (
                sum(
                    (2.0 / M) * math.sin(M * zN) * math.exp(-(M**2) * T_final)
                    for M in Ms
                )
                * P0
            )
            if abs(p_val) > abs(max_pres):
                max_pres = abs(p_val)

        t_low, t_high = 0.0, total_time * 100
        t90 = t_high
        for _ in range(80):
            t_mid = 0.5 * (t_low + t_high)
            T_mid = cv * t_mid / (H * H) if H > 0 else 0.0
            U_mid = 1.0 - sum(
                2.0 / (M**2) * math.exp(-(M**2) * T_mid) for M in Ms
            )
            if U_mid < 0.9:
                t_low = t_mid
            else:
                t_high = t_mid
                t90 = t_mid
        if cv < 1e-30:
            t90 = float("inf")

        return {
            "max_displacement": float(max_disp),
            "max_pressure": float(max_pres),
            "consolidation_time": float(t90),
        }


class DatabaseResource(dagster.ConfigurableResource):
    """Dagster resource for database connectivity.

    Provides connection management to the PostgreSQL database for
    reading/writing simulation results and experiment metadata.

    Attributes:
        host: Database host.
        port: Database port.
        database: Database name.
        user: Database user.
        password: Database password.
    """

    host: str = os.environ.get("POSTGRES_HOST", "localhost")
    port: int = int(os.environ.get("POSTGRES_PORT", "5432"))
    database: str = os.environ.get("POSTGRES_DB", "poroelastic3d")
    user: str = os.environ.get("POSTGRES_USER", "poroelastic")
    password: str = os.environ.get("POSTGRES_PASSWORD", "changeme")

    @property
    def connection_string(self) -> str:
        """Build a PostgreSQL connection string.

        Returns:
            SQLAlchemy-compatible connection URL.
        """
        return (
            f"postgresql://{self.user}:{self.password}"
            f"@{self.host}:{self.port}/{self.database}"
        )

    def get_connection(self) -> Any:
        """Create a new database connection.

        Returns:
            A psycopg2 or asyncpg connection object.
        """
        try:
            import psycopg2

            return psycopg2.connect(
                host=self.host,
                port=self.port,
                dbname=self.database,
                user=self.user,
                password=self.password,
            )
        except ImportError:
            raise RuntimeError(
                "psycopg2 not installed. Install with: pip install psycopg2-binary"
            ) from None
