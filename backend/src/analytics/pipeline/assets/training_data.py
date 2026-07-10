"""Dagster assets for generating FEM training data.

Runs parametric FEM simulations (or Terzaghi analytical solutions) across
a Latin Hypercube sample of material parameters to produce training
datasets for surrogate model training.

Note: no ``from __future__ import annotations`` here — Dagster validates
asset signatures at load time and rejects string (deferred) annotations
on ``context`` and parametrised ``npt.NDArray[...]`` input/output types.
"""

import math
import time

import dagster
import numpy as np
import numpy.typing as npt

from src.analytics.pipeline.resources import MLflowTrackerResource


def _terzaghi_metrics(
    k: float,
    E: float,
    alpha: float,
    phi: float,
    nu: float,
    P0: float = 1e6,
    H: float = 1.0,
    mu_f: float = 1e-3,
    total_time: float = 10.0,
    num_steps: int = 10,
    n_fourier: int = 20,
) -> tuple[float, float, float]:
    """Compute Terzaghi consolidation metrics analytically.

    Returns (max_displacement, max_pressure, consolidation_time_90).
    """
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))

    K_f = 2.2e9
    K_s = 36.0e9
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)

    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e)

    mv = 1.0 / (K_dr + 4.0 * G / 3.0)

    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]
    t_final = total_time
    T_final = cv * t_final / (H * H) if H > 0 else 0.0

    U_final = 1.0 - sum(
        2.0 / (M ** 2) * math.exp(-M ** 2 * T_final) for M in Ms
    )
    max_settlement = mv * P0 * H
    max_disp = max_settlement * U_final

    max_pres = 0.0
    for zN in [i / 20.0 for i in range(21)]:
        p_val = sum(
            (2.0 / M) * math.sin(M * zN) * math.exp(-M ** 2 * T_final)
            for M in Ms
        ) * P0
        if abs(p_val) > abs(max_pres):
            max_pres = abs(p_val)

    t_low, t_high = 0.0, total_time * 100
    t90 = t_high
    for _ in range(80):
        t_mid = 0.5 * (t_low + t_high)
        T_mid = cv * t_mid / (H * H) if H > 0 else 0.0
        U_mid = 1.0 - sum(
            2.0 / (M ** 2) * math.exp(-M ** 2 * T_mid) for M in Ms
        )
        if U_mid < 0.9:
            t_low = t_mid
        else:
            t_high = t_mid
            t90 = t_mid
    if cv < 1e-30:
        t90 = float("inf")

    return float(max_disp), float(max_pres), float(t90)


def _latin_hypercube_sample(
    n_samples: int,
    bounds: list[tuple[float, float, bool]],
    seed: int = 42,
) -> npt.NDArray[np.float64]:
    """Generate Latin Hypercube samples.

    Args:
        n_samples: Number of sample points.
        bounds: List of (low, high, log_scale) per dimension.
        seed: Random seed for reproducibility.

    Returns:
        Array of shape (n_samples, n_dims).
    """
    rng = np.random.default_rng(seed)
    n_dims = len(bounds)
    samples = np.zeros((n_samples, n_dims))

    for j, (lo, hi, log_scale) in enumerate(bounds):
        if log_scale:
            lo, hi = np.log10(lo), np.log10(hi)
        perms = rng.permutation(n_samples)
        for i in range(n_samples):
            u = (perms[i] + rng.random()) / n_samples
            val = lo + u * (hi - lo)
            if log_scale:
                val = 10.0 ** val
            samples[i, j] = val

    return samples


@dagster.asset(
    group_name="training_data",
    description=(
        "Generate feature matrix from Latin Hypercube sampling of "
        "poroelastic material parameters."
    ),
    metadata={
        "parameters": dagster.MetadataValue.text(
            "permeability, young_modulus, biot_coefficient, porosity, poisson_ratio"
        ),
    },
    compute_kind="python",
)
def training_features(
    context: dagster.AssetExecutionContext,
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
) -> dagster.Output[np.ndarray]:
    """Generate LHS parameter samples for FEM training data.

    Produces a feature matrix of shape (n_samples, 5) covering the
    five poroelastic material parameters. Each row is a unique
    combination drawn from a Latin Hypercube design.
    """
    # op_config is None when the run has no run_config; normalise to {}
    op_ctx = getattr(context, "op_execution_context", None)
    config = (op_ctx.op_config if op_ctx is not None else None) or {}
    n_samples = config.get("n_samples", 200)
    seed = config.get("random_seed", 42)

    # Bounds match params.yaml training_data.parameter_ranges
    bounds = [
        (1e-15, 1e-12, True),    # permeability (log scale)
        (1e9, 5e10, True),       # young_modulus (log scale)
        (0.5, 1.0, False),       # biot_coefficient
        (0.05, 0.4, False),      # porosity
        (0.1, 0.4, False),       # poisson_ratio
    ]

    context.log.info("Generating %d LHS samples with seed=%d", n_samples, seed)
    features = _latin_hypercube_sample(n_samples, bounds, seed)

    context.log.info(
        "Generated feature matrix: shape=%s, ranges: k=[%.2e, %.2e], E=[%.2e, %.2e]",
        features.shape,
        features[:, 0].min(),
        features[:, 0].max(),
        features[:, 1].min(),
        features[:, 1].max(),
    )

    return dagster.Output(
        features,
        metadata={
            "n_samples": dagster.MetadataValue.int(n_samples),
            "n_features": dagster.MetadataValue.int(5),
            "feature_names": dagster.MetadataValue.text(
                "permeability, young_modulus, biot_coefficient, porosity, poisson_ratio"
            ),
        },
    )


@dagster.asset(
    group_name="training_data",
    deps=[training_features],
    description=(
        "Run Terzaghi analytical simulations for each parameter sample "
        "to generate target values (displacement, pressure, consolidation time)."
    ),
    compute_kind="python",
)
def training_targets(
    context: dagster.AssetExecutionContext,
    training_features: np.ndarray,
    mlflow_tracker: dagster.ResourceParam[MLflowTrackerResource],
) -> dagster.Output[dict[str, np.ndarray]]:
    """Run FEM/analytical simulations to generate training targets.

    For each row in the feature matrix, computes:
    - max_displacement: Maximum settlement at final time
    - max_pressure: Maximum residual pore pressure at final time
    - consolidation_time: Time to 90% consolidation

    Uses the Terzaghi analytical solution for efficiency. In production,
    this can be swapped with full FEM simulations via the BiotSolver.
    """
    n_samples = training_features.shape[0]
    context.log.info("Running %d Terzaghi simulations", n_samples)

    Y_disp = np.zeros(n_samples)
    Y_pres = np.zeros(n_samples)
    Y_t90 = np.zeros(n_samples)

    t_start = time.perf_counter()

    for i in range(n_samples):
        k, E, alpha, phi, nu = training_features[i]
        d, p, t = _terzaghi_metrics(k, E, alpha, phi, nu)
        Y_disp[i] = d
        Y_pres[i] = p
        Y_t90[i] = t

        if (i + 1) % 50 == 0:
            context.log.info(
                "  Completed %d/%d simulations", i + 1, n_samples
            )

    elapsed = time.perf_counter() - t_start
    context.log.info(
        "All %d simulations completed in %.2f seconds", n_samples, elapsed
    )

    # Filter invalid results
    valid = np.isfinite(Y_disp) & np.isfinite(Y_pres) & np.isfinite(Y_t90)
    n_valid = int(valid.sum())
    context.log.info(
        "Valid samples: %d/%d (%.1f%%)",
        n_valid,
        n_samples,
        100.0 * n_valid / n_samples,
    )

    targets = {
        "displacement": Y_disp,
        "pressure": Y_pres,
        "consolidation_time": Y_t90,
        "valid_mask": valid,
    }

    return dagster.Output(
        targets,
        metadata={
            "n_samples": dagster.MetadataValue.int(n_samples),
            "n_valid": dagster.MetadataValue.int(n_valid),
            "simulation_time_seconds": dagster.MetadataValue.float(elapsed),
            "displacement_range": dagster.MetadataValue.text(
                f"[{Y_disp[valid].min():.6e}, {Y_disp[valid].max():.6e}]"
            ),
            "pressure_range": dagster.MetadataValue.text(
                f"[{Y_pres[valid].min():.6e}, {Y_pres[valid].max():.6e}]"
            ),
        },
    )
