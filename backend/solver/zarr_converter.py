"""
Zarr Converter for cloud-optimised simulation data.

Converts HDF5 simulation results into Zarr format for efficient
cloud/remote access patterns, and provides Dask-based lazy loading
for out-of-core analysis of large datasets.

Features
--------
- HDF5 → Zarr conversion with rechunking for cloud-optimal reads
- Consolidated metadata for single-request dataset discovery
- S3 / MinIO storage backend via ``s3fs``
- Dask array lazy loading for memory-efficient large-data analysis
- CLI for the DVC ``convert-zarr`` stage (FEM training dataset preset)

CLI usage (inside the poro3d-train container, repo mounted at /repo)
--------------------------------------------------------------------
    python -m backend.solver.zarr_converter \
        --hdf5 data/training/fem/training_data.h5 \
        --out data/training/fem/training_data.zarr \
        --preset fem-training --verify

Compatible with both zarr-python 2.x (DirectoryStore) and 3.x (LocalStore).
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import h5py
import zarr

logger = logging.getLogger(__name__)

_ZARR_MAJOR = int(zarr.__version__.split(".")[0])

# Default chunk sizes tuned for typical network fetch sizes (~1–4 MB)
_DEFAULT_CHUNKS: dict[str, tuple[int, ...]] = {
    "displacement": (1, 4096, 3),
    "pressure": (1, 8192),
    "von_mises": (1, 8192),
    "vertices": (4096, 3),
    "cells": (4096, -1),  # -1 = keep original last dim
    "cell_types": (8192,),
    "time": (-1,),  # keep all in one chunk
}

# Chunking for the FEM training dataset (generate_fem_dataset.py layout):
# one chunk per sample on the leading axis so ML data loaders can fetch a
# single LHS sample with one object read; small coordinate/target arrays
# stay in a single chunk (-1 = full extent).
_FEM_TRAINING_CHUNKS: dict[str, tuple[int, ...]] = {
    "pressure_fields": (1, -1, -1),
    "displacement_fields": (1, -1, -1),
    "stress_fields": (1, -1, -1),
    "von_mises_fields": (1, -1, -1),
    "sample_times": (1, -1),
    "parameters": (-1, -1),
    "z_coords": (-1,),
    "t_coords": (-1,),
    "t_normalized": (-1,),
    "sample_t_end": (-1,),
    "sample_cv": (-1,),
    "sample_wall_time_s": (-1,),
    "targets_settlement": (-1,),
    "targets_max_pressure": (-1,),
    "targets_t90": (-1,),
    "completed": (-1,),
    "failed": (-1,),
}

_PRESETS: dict[str, dict[str, tuple[int, ...]]] = {
    "simulation": _DEFAULT_CHUNKS,
    "fem-training": _FEM_TRAINING_CHUNKS,
}


def _open_local_store(zarr_path: Path) -> Any:
    """Return a writable local store for zarr 2.x or 3.x."""
    if _ZARR_MAJOR >= 3:
        from zarr.storage import LocalStore

        return LocalStore(str(zarr_path))
    from zarr.storage import DirectoryStore

    return DirectoryStore(str(zarr_path))


def _create_array(
    zarr_group: zarr.Group,
    name: str,
    data: Any,
    chunks: tuple[int, ...] | bool,
) -> None:
    """Create a Zarr array from an in-memory numpy array (zarr 2/3 compat)."""
    if _ZARR_MAJOR >= 3:
        kwargs: dict[str, Any] = {}
        if chunks is not True:
            kwargs["chunks"] = chunks
        arr = zarr_group.create_array(
            name, shape=data.shape, dtype=data.dtype, overwrite=True, **kwargs
        )
        arr[...] = data
    else:
        zarr_group.create_dataset(
            name, data=data, chunks=chunks, dtype=data.dtype, overwrite=True
        )


def _json_safe_attr(value: Any) -> Any:
    """Convert HDF5 attribute values to JSON-serialisable Python types."""
    import numpy as np

    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, np.ndarray):
        return value.tolist()
    return value


class ZarrConverter:
    """Convert HDF5 simulation results to Zarr format.

    Parameters
    ----------
    hdf5_path : str | Path
        Source HDF5 file.
    """

    def __init__(self, hdf5_path: str | Path) -> None:
        self.hdf5_path = Path(hdf5_path)

    # ------------------------------------------------------------------
    # Local conversion
    # ------------------------------------------------------------------

    def convert(
        self,
        zarr_path: str | Path | None = None,
        chunks: dict[str, tuple[int, ...]] | None = None,
        preset: str = "simulation",
    ) -> Path:
        """Convert HDF5 to a local Zarr directory store.

        Parameters
        ----------
        zarr_path : str | Path, optional
            Output Zarr directory.  Defaults to HDF5 stem + ``.zarr``.
        chunks : dict, optional
            Override default per-dataset chunk sizes.
        preset : str
            Chunking preset: ``"simulation"`` (visualisation results) or
            ``"fem-training"`` (training dataset, one chunk per LHS sample).

        Returns
        -------
        Path
            Path to the created Zarr store.
        """
        if zarr_path is None:
            zarr_path = self.hdf5_path.with_suffix(".zarr")
        zarr_path = Path(zarr_path)

        effective_chunks = dict(_PRESETS[preset])
        if chunks:
            effective_chunks.update(chunks)

        store = _open_local_store(zarr_path)
        root = zarr.group(store=store, overwrite=True)

        with h5py.File(self.hdf5_path, "r") as f:
            self._copy_group(f, root, effective_chunks)

            # Copy root attributes (FEM training dataset convention)
            for key, value in f.attrs.items():
                root.attrs[key] = _json_safe_attr(value)

            # Copy metadata-group attributes (simulation results convention)
            if "metadata" in f:
                meta_grp = root.require_group("metadata")
                for key, value in f["metadata"].attrs.items():
                    meta_grp.attrs[key] = _json_safe_attr(value)

        # Consolidate metadata for efficient remote listing
        zarr.consolidate_metadata(store)

        logger.info("Converted HDF5 → Zarr: %s", zarr_path)
        return zarr_path

    # ------------------------------------------------------------------
    # S3 / MinIO conversion
    # ------------------------------------------------------------------

    def convert_to_s3(
        self,
        s3_path: str,
        *,
        endpoint_url: str = "http://localhost:9000",
        access_key: str = "minioadmin",
        secret_key: str = "minioadmin",
        chunks: dict[str, tuple[int, ...]] | None = None,
    ) -> str:
        """Convert HDF5 and write directly to an S3/MinIO Zarr store.

        Parameters
        ----------
        s3_path : str
            S3 URI, e.g. ``"s3://simulations/run-001/results.zarr"``.
        endpoint_url : str
            S3-compatible endpoint.
        access_key, secret_key : str
            Credentials.
        chunks : dict, optional
            Override per-dataset chunk sizes.

        Returns
        -------
        str
            The S3 path written to.
        """
        import s3fs

        fs = s3fs.S3FileSystem(
            key=access_key,
            secret=secret_key,
            client_kwargs={"endpoint_url": endpoint_url},
        )
        store = s3fs.S3Map(root=s3_path, s3=fs, check=False)
        root = zarr.group(store=store, overwrite=True)

        effective_chunks = dict(_DEFAULT_CHUNKS)
        if chunks:
            effective_chunks.update(chunks)

        with h5py.File(self.hdf5_path, "r") as f:
            self._copy_group(f, root, effective_chunks)

            if "metadata" in f:
                meta_grp = root.require_group("metadata")
                for key, value in f["metadata"].attrs.items():
                    meta_grp.attrs[key] = _json_safe_attr(value)

        zarr.consolidate_metadata(store)

        logger.info("Converted HDF5 → S3 Zarr: %s", s3_path)
        return s3_path

    # ------------------------------------------------------------------
    # Dask lazy loading
    # ------------------------------------------------------------------

    @staticmethod
    def open_dask(
        zarr_path: str | Path,
        field: str = "fields/displacement",
    ) -> Any:
        """Open a Zarr dataset as a Dask array for lazy computation.

        Parameters
        ----------
        zarr_path : str | Path
            Path to local Zarr directory or S3 URI.
        field : str
            Dataset path within the Zarr hierarchy.

        Returns
        -------
        dask.array.Array
            Lazy Dask array backed by the Zarr store.
        """
        import dask.array as da

        z = zarr.open(str(zarr_path), mode="r")
        dataset = z[field]
        return da.from_zarr(dataset)

    @staticmethod
    def open_dask_s3(
        s3_path: str,
        field: str = "fields/displacement",
        *,
        endpoint_url: str = "http://localhost:9000",
        access_key: str = "minioadmin",
        secret_key: str = "minioadmin",
    ) -> Any:
        """Open an S3-backed Zarr dataset as a Dask array.

        Parameters
        ----------
        s3_path : str
            S3 URI to the Zarr store root.
        field : str
            Dataset path within the Zarr hierarchy.
        endpoint_url, access_key, secret_key : str
            S3/MinIO credentials.

        Returns
        -------
        dask.array.Array
        """
        import dask.array as da
        import s3fs

        fs = s3fs.S3FileSystem(
            key=access_key,
            secret=secret_key,
            client_kwargs={"endpoint_url": endpoint_url},
        )
        store = s3fs.S3Map(root=s3_path, s3=fs, check=False)
        z = zarr.open(store, mode="r")
        dataset = z[field]
        return da.from_zarr(dataset)

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _copy_group(
        self,
        h5_group: h5py.Group,
        zarr_group: zarr.Group,
        chunks_map: dict[str, tuple[int, ...]],
    ) -> None:
        """Recursively copy HDF5 groups/datasets into Zarr."""
        for name, item in h5_group.items():
            if name == "metadata":
                # Handled separately via attrs
                continue

            if isinstance(item, h5py.Group):
                sub = zarr_group.require_group(name)
                self._copy_group(item, sub, chunks_map)
            elif isinstance(item, h5py.Dataset):
                data = item[:]
                chunk_spec = chunks_map.get(name)
                if chunk_spec is not None:
                    # Resolve -1 as "full extent"
                    resolved = []
                    for ci, dim_size in enumerate(data.shape):
                        if ci < len(chunk_spec):
                            c = chunk_spec[ci]
                            resolved.append(dim_size if c == -1 else min(c, dim_size))
                        else:
                            resolved.append(dim_size)
                    final_chunks: tuple[int, ...] | bool = tuple(resolved)
                else:
                    final_chunks = True  # auto-chunk

                _create_array(zarr_group, name, data, final_chunks)


# ------------------------------------------------------------------
# Convenience
# ------------------------------------------------------------------


def hdf5_to_zarr(hdf5_path: str | Path, zarr_path: str | Path | None = None) -> Path:
    """One-call wrapper: convert HDF5 to local Zarr."""
    converter = ZarrConverter(hdf5_path)
    return converter.convert(zarr_path)


def verify_conversion(hdf5_path: str | Path, zarr_path: str | Path) -> dict[str, Any]:
    """Verify a conversion by comparing every dataset element-wise.

    Returns a report dict; raises ``AssertionError`` on any mismatch.
    """
    import numpy as np

    report: dict[str, Any] = {"datasets": {}, "n_datasets": 0}
    root = zarr.open_group(str(zarr_path), mode="r")

    with h5py.File(hdf5_path, "r") as f:

        def _check(name: str, obj: Any) -> None:
            if not isinstance(obj, h5py.Dataset):
                return
            z = root[name]
            h = obj[:]
            if not np.array_equal(np.asarray(z[:]), h):
                raise AssertionError(f"dataset mismatch: {name}")
            report["datasets"][name] = {
                "shape": list(h.shape),
                "dtype": str(h.dtype),
                "chunks": list(z.chunks) if z.chunks else None,
            }

        f.visititems(_check)

    report["n_datasets"] = len(report["datasets"])
    return report


def main() -> int:
    """CLI entry point for the DVC ``convert-zarr`` stage."""
    import argparse
    import json

    parser = argparse.ArgumentParser(
        description="Convert an HDF5 dataset to a chunked Zarr directory store")
    parser.add_argument("--hdf5", required=True, help="Source HDF5 file")
    parser.add_argument("--out", default=None,
                        help="Output .zarr directory (default: HDF5 stem + .zarr)")
    parser.add_argument("--preset", choices=sorted(_PRESETS), default="fem-training",
                        help="Chunking preset (default: fem-training, "
                             "one chunk per LHS sample)")
    parser.add_argument("--verify", action="store_true",
                        help="Re-open both stores and compare every dataset "
                             "element-wise after converting")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    converter = ZarrConverter(args.hdf5)
    out = converter.convert(args.out, preset=args.preset)
    print(f"[zarr] converted {args.hdf5} -> {out} (preset={args.preset}, "
          f"zarr {zarr.__version__})")

    if args.verify:
        report = verify_conversion(args.hdf5, out)
        print(f"[zarr] verification OK: {report['n_datasets']} datasets identical")
        print(json.dumps(report["datasets"], indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
