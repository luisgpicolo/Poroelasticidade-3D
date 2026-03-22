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
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import h5py
import numpy as np
import zarr
from zarr.storage import DirectoryStore

logger = logging.getLogger(__name__)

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
    ) -> Path:
        """Convert HDF5 to a local Zarr directory store.

        Parameters
        ----------
        zarr_path : str | Path, optional
            Output Zarr directory.  Defaults to HDF5 stem + ``.zarr``.
        chunks : dict, optional
            Override default per-dataset chunk sizes.

        Returns
        -------
        Path
            Path to the created Zarr store.
        """
        if zarr_path is None:
            zarr_path = self.hdf5_path.with_suffix(".zarr")
        zarr_path = Path(zarr_path)

        effective_chunks = dict(_DEFAULT_CHUNKS)
        if chunks:
            effective_chunks.update(chunks)

        store = DirectoryStore(str(zarr_path))
        root = zarr.group(store, overwrite=True)

        with h5py.File(self.hdf5_path, "r") as f:
            self._copy_group(f, root, effective_chunks)

            # Copy metadata attributes
            if "metadata" in f:
                meta_grp = root.require_group("metadata")
                for key, value in f["metadata"].attrs.items():
                    meta_grp.attrs[key] = value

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
        root = zarr.group(store, overwrite=True)

        effective_chunks = dict(_DEFAULT_CHUNKS)
        if chunks:
            effective_chunks.update(chunks)

        with h5py.File(self.hdf5_path, "r") as f:
            self._copy_group(f, root, effective_chunks)

            if "metadata" in f:
                meta_grp = root.require_group("metadata")
                for key, value in f["metadata"].attrs.items():
                    meta_grp.attrs[key] = value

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

                zarr_group.create_dataset(
                    name,
                    data=data,
                    chunks=final_chunks,
                    dtype=data.dtype,
                    overwrite=True,
                )


# ------------------------------------------------------------------
# Convenience
# ------------------------------------------------------------------


def hdf5_to_zarr(hdf5_path: str | Path, zarr_path: str | Path | None = None) -> Path:
    """One-call wrapper: convert HDF5 to local Zarr."""
    converter = ZarrConverter(hdf5_path)
    return converter.convert(zarr_path)
