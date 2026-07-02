"""
Data Wrangling Utilities for simulation post-processing.

Provides Pandas/NumPy utilities to convert raw FEM results into
tabular form, compute statistics, extract probe lines, and perform
temporal/spatial interpolation.

Features
--------
- Pandas DataFrame creation from HDF5 results
- Per-timestep field statistics (min, max, mean, std)
- Probe line extraction from 3D field data
- Temporal interpolation between stored time steps
- Spatial interpolation / mesh transfer (nearest-neighbour + linear)
- CSV / Parquet export
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)


# ------------------------------------------------------------------
# DataFrame creation
# ------------------------------------------------------------------


def results_to_dataframe(
    hdf5_path: str | Path,
    fields: list[str] | None = None,
    timestep: int | None = None,
) -> pd.DataFrame:
    """Create a Pandas DataFrame from HDF5 simulation results.

    If ``timestep`` is ``None`` a *long-format* DataFrame is returned
    with columns ``[time, node_id, x, y, z, <field_columns>]``.

    If ``timestep`` is given, a single snapshot is returned.

    Parameters
    ----------
    hdf5_path : str | Path
        Path to HDF5 file from :class:`HDF5Manager`.
    fields : list[str], optional
        Field names to include.  Defaults to all.
    timestep : int, optional
        Specific time step index (0-based).

    Returns
    -------
    pd.DataFrame
    """
    from solver.hdf5_manager import HDF5Manager

    mgr = HDF5Manager(hdf5_path)
    mesh_data = mgr.read_mesh()
    vertices = mesh_data["vertices"]
    n_nodes = len(vertices)

    if fields is None:
        fields = ["displacement", "pressure", "von_mises"]

    field_data = mgr.read_fields(fields=fields)
    times = field_data.get("time", np.array([]))

    if timestep is not None:
        # Single snapshot
        ti = timestep
        rows: dict[str, Any] = {
            "node_id": np.arange(n_nodes),
            "x": vertices[:, 0],
            "y": vertices[:, 1],
            "z": vertices[:, 2],
            "time": times[ti] if ti < len(times) else 0.0,
        }
        if "displacement" in field_data:
            disp = field_data["displacement"][ti]
            rows["ux"] = disp[:, 0]
            rows["uy"] = disp[:, 1]
            rows["uz"] = disp[:, 2]
            rows["u_mag"] = np.linalg.norm(disp, axis=1)
        if "pressure" in field_data:
            rows["pressure"] = field_data["pressure"][ti]
        if "von_mises" in field_data:
            rows["von_mises"] = field_data["von_mises"][ti]

        return pd.DataFrame(rows)

    # Long format: all timesteps
    all_rows = []
    n_steps = len(times)
    for ti in range(n_steps):
        row: dict[str, Any] = {
            "time": np.full(n_nodes, times[ti]),
            "node_id": np.arange(n_nodes),
            "x": vertices[:, 0],
            "y": vertices[:, 1],
            "z": vertices[:, 2],
        }
        if "displacement" in field_data:
            disp = field_data["displacement"][ti]
            row["ux"] = disp[:, 0]
            row["uy"] = disp[:, 1]
            row["uz"] = disp[:, 2]
            row["u_mag"] = np.linalg.norm(disp, axis=1)
        if "pressure" in field_data:
            row["pressure"] = field_data["pressure"][ti]
        if "von_mises" in field_data:
            row["von_mises"] = field_data["von_mises"][ti]

        all_rows.append(pd.DataFrame(row))

    if not all_rows:
        return pd.DataFrame()

    return pd.concat(all_rows, ignore_index=True)


# ------------------------------------------------------------------
# Field statistics
# ------------------------------------------------------------------


def field_statistics(
    hdf5_path: str | Path,
    fields: list[str] | None = None,
) -> pd.DataFrame:
    """Compute per-timestep statistics for each scalar field.

    Returns a DataFrame with columns:
    ``[time, field, min, max, mean, std]``

    Parameters
    ----------
    hdf5_path : str | Path
        HDF5 results file.
    fields : list[str], optional
        Fields to summarise.  Defaults to ``["pressure", "von_mises"]``.

    Returns
    -------
    pd.DataFrame
    """
    from solver.hdf5_manager import HDF5Manager

    if fields is None:
        fields = ["pressure", "von_mises"]

    mgr = HDF5Manager(hdf5_path)
    data = mgr.read_fields(fields=fields)
    times = data.get("time", np.array([]))

    records: list[dict[str, Any]] = []
    for name in fields:
        if name not in data:
            continue
        arr = data[name]  # (n_steps, n_nodes) or (n_steps, n_nodes, 3)
        for ti in range(len(times)):
            vals = arr[ti]
            if vals.ndim > 1:
                # Vector field → compute magnitude
                vals = np.linalg.norm(vals, axis=-1)
            records.append({
                "time": times[ti],
                "field": name,
                "min": float(np.nanmin(vals)),
                "max": float(np.nanmax(vals)),
                "mean": float(np.nanmean(vals)),
                "std": float(np.nanstd(vals)),
            })

    return pd.DataFrame(records)


# ------------------------------------------------------------------
# Probe line extraction
# ------------------------------------------------------------------


def extract_probe_line(
    hdf5_path: str | Path,
    start: tuple[float, float, float],
    end: tuple[float, float, float],
    n_points: int = 100,
    timestep: int = -1,
    fields: list[str] | None = None,
) -> pd.DataFrame:
    """Extract field values along a line through the 3D domain.

    Uses nearest-node interpolation from the mesh vertices.

    Parameters
    ----------
    hdf5_path : str | Path
        HDF5 results file.
    start, end : tuple[float, float, float]
        Line endpoints in physical coordinates.
    n_points : int
        Number of sample points along the line.
    timestep : int
        Time step index (``-1`` = last).
    fields : list[str], optional
        Fields to sample.  Defaults to all.

    Returns
    -------
    pd.DataFrame
        Columns: ``[s, x, y, z, <field columns>]`` where ``s`` is
        the arc-length parameter [0, 1].
    """
    from scipy.spatial import cKDTree

    from solver.hdf5_manager import HDF5Manager

    mgr = HDF5Manager(hdf5_path)
    mesh_data = mgr.read_mesh()
    vertices = mesh_data["vertices"]

    if fields is None:
        fields = ["displacement", "pressure", "von_mises"]
    field_data = mgr.read_fields(fields=fields)
    times = field_data.get("time", np.array([]))
    ti = timestep if timestep >= 0 else max(len(times) - 1, 0)

    # Sample points along the line
    t_params = np.linspace(0.0, 1.0, n_points)
    start_arr = np.array(start)
    end_arr = np.array(end)
    sample_pts = start_arr[None, :] + t_params[:, None] * (end_arr - start_arr)[None, :]

    # Nearest-node lookup
    tree = cKDTree(vertices)
    _, indices = tree.query(sample_pts)

    result: dict[str, Any] = {
        "s": t_params,
        "x": sample_pts[:, 0],
        "y": sample_pts[:, 1],
        "z": sample_pts[:, 2],
    }

    if "displacement" in field_data:
        disp = field_data["displacement"][ti]  # (n_nodes, 3)
        result["ux"] = disp[indices, 0]
        result["uy"] = disp[indices, 1]
        result["uz"] = disp[indices, 2]

    if "pressure" in field_data:
        result["pressure"] = field_data["pressure"][ti][indices]

    if "von_mises" in field_data:
        result["von_mises"] = field_data["von_mises"][ti][indices]

    return pd.DataFrame(result)


# ------------------------------------------------------------------
# Temporal interpolation
# ------------------------------------------------------------------


def interpolate_temporal(
    hdf5_path: str | Path,
    target_time: float,
    field: str = "pressure",
) -> np.ndarray:
    """Linearly interpolate a field at an arbitrary time value.

    Finds the two bracketing stored time steps and performs linear
    interpolation.

    Parameters
    ----------
    hdf5_path : str | Path
        HDF5 results file.
    target_time : float
        Desired physical time.
    field : str
        Field name.

    Returns
    -------
    np.ndarray
        Interpolated field array at ``target_time``.
    """
    from solver.hdf5_manager import HDF5Manager

    mgr = HDF5Manager(hdf5_path)
    data = mgr.read_fields(fields=[field])
    times = data["time"]
    arr = data[field]  # (n_steps, ...)

    if target_time <= times[0]:
        return arr[0]
    if target_time >= times[-1]:
        return arr[-1]

    # Find bracketing indices
    idx_right = np.searchsorted(times, target_time)
    idx_left = idx_right - 1

    t0, t1 = times[idx_left], times[idx_right]
    alpha = (target_time - t0) / (t1 - t0)

    return (1.0 - alpha) * arr[idx_left] + alpha * arr[idx_right]


# ------------------------------------------------------------------
# Spatial interpolation (mesh transfer)
# ------------------------------------------------------------------


def interpolate_spatial(
    source_vertices: np.ndarray,
    source_field: np.ndarray,
    target_vertices: np.ndarray,
    method: str = "nearest",
) -> np.ndarray:
    """Interpolate a field from one mesh to another.

    Parameters
    ----------
    source_vertices : ndarray, shape (N, 3)
        Source mesh node coordinates.
    source_field : ndarray, shape (N,) or (N, D)
        Field values on the source mesh.
    target_vertices : ndarray, shape (M, 3)
        Target mesh node coordinates.
    method : str
        ``"nearest"`` or ``"linear"``.

    Returns
    -------
    np.ndarray, shape (M,) or (M, D)
    """
    if method == "nearest":
        from scipy.spatial import cKDTree

        tree = cKDTree(source_vertices)
        _, idx = tree.query(target_vertices)
        return source_field[idx]

    elif method == "linear":
        from scipy.interpolate import LinearNDInterpolator

        if source_field.ndim == 1:
            interp = LinearNDInterpolator(source_vertices, source_field)
            result = interp(target_vertices)
            # Fill NaN (extrapolation) with nearest
            mask = np.isnan(result)
            if mask.any():
                from scipy.spatial import cKDTree
                tree = cKDTree(source_vertices)
                _, idx = tree.query(target_vertices[mask])
                result[mask] = source_field[idx]
            return result
        else:
            # Per-component
            results = []
            for d in range(source_field.shape[1]):
                results.append(
                    interpolate_spatial(
                        source_vertices, source_field[:, d],
                        target_vertices, method="linear",
                    )
                )
            return np.column_stack(results)

    else:
        raise ValueError(f"Unknown method '{method}'. Use 'nearest' or 'linear'.")


# ------------------------------------------------------------------
# Export
# ------------------------------------------------------------------


def export_csv(
    df: pd.DataFrame,
    output_path: str | Path,
) -> Path:
    """Export a DataFrame to CSV."""
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(output_path, index=False)
    logger.info("Exported CSV: %s (%d rows)", output_path, len(df))
    return output_path


def export_parquet(
    df: pd.DataFrame,
    output_path: str | Path,
) -> Path:
    """Export a DataFrame to Parquet (columnar, compressed)."""
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(output_path, index=False, compression="snappy")
    logger.info("Exported Parquet: %s (%d rows)", output_path, len(df))
    return output_path
