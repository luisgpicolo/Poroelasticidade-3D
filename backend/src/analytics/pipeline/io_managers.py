"""Custom Dagster IO managers for HDF5 and MinIO storage.

Provides specialised serialisation for numpy arrays (HDF5 format)
and general object storage via MinIO/S3 for pipeline artefacts.
"""

from __future__ import annotations

import io
import json
import os
import pickle
from pathlib import Path
from typing import TYPE_CHECKING, Any

import dagster
import numpy as np
import numpy.typing as npt

if TYPE_CHECKING:
    from minio import Minio


class HDF5IOManager(dagster.IOManager):
    """IO manager that persists numpy arrays in HDF5 format.

    Stores arrays to the local filesystem under a configurable base
    directory, with subdirectories per asset key. Uses h5py for
    efficient binary serialisation of large numerical datasets.

    Attributes:
        base_dir: Root directory for HDF5 files.
    """

    def __init__(self, base_dir: str = "data/pipeline") -> None:
        self.base_dir = Path(base_dir)
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _get_path(self, context: dagster.OutputContext | dagster.InputContext) -> Path:
        """Build the file path from the asset key.

        Args:
            context: Dagster IO context (input or output).

        Returns:
            Path to the HDF5 file.
        """
        key_parts = context.asset_key.path if hasattr(context, "asset_key") and context.asset_key else ["default"]
        subdir = self.base_dir / "/".join(key_parts[:-1]) if len(key_parts) > 1 else self.base_dir
        subdir.mkdir(parents=True, exist_ok=True)
        return subdir / f"{key_parts[-1]}.h5"

    def handle_output(
        self,
        context: dagster.OutputContext,
        obj: Any,
    ) -> None:
        """Serialise an output object to HDF5 or JSON.

        Handles numpy arrays directly via h5py. For dicts containing
        numpy arrays, stores each array as a separate HDF5 dataset.
        Other objects fall back to pickle serialisation.

        Args:
            context: Dagster output context.
            obj: The object to persist.
        """
        path = self._get_path(context)

        if isinstance(obj, np.ndarray):
            self._write_array(path, {"data": obj})
            context.log.info("Wrote numpy array to %s (shape=%s)", path, obj.shape)

        elif isinstance(obj, dict):
            # Check if dict contains numpy arrays
            has_arrays = any(isinstance(v, np.ndarray) for v in obj.values())
            if has_arrays:
                arrays = {k: v for k, v in obj.items() if isinstance(v, np.ndarray)}
                metadata = {k: v for k, v in obj.items() if not isinstance(v, np.ndarray)}
                self._write_array(path, arrays)
                # Save metadata alongside
                meta_path = path.with_suffix(".json")
                meta_path.write_text(
                    json.dumps(metadata, default=str, indent=2),
                    encoding="utf-8",
                )
                context.log.info("Wrote %d arrays to %s", len(arrays), path)
            else:
                # Pure dict -> JSON
                json_path = path.with_suffix(".json")
                json_path.write_text(
                    json.dumps(obj, default=str, indent=2),
                    encoding="utf-8",
                )
                context.log.info("Wrote JSON to %s", json_path)
        else:
            # Fallback: pickle
            pkl_path = path.with_suffix(".pkl")
            with open(pkl_path, "wb") as f:
                pickle.dump(obj, f)
            context.log.info("Wrote pickle to %s", pkl_path)

    def load_input(self, context: dagster.InputContext) -> Any:
        """Deserialise an input from HDF5, JSON, or pickle.

        Tries HDF5 first, then JSON, then pickle.

        Args:
            context: Dagster input context.

        Returns:
            The deserialised object.
        """
        path = self._get_path(context)

        # Try HDF5
        if path.exists():
            arrays = self._read_array(path)
            # Check for companion metadata
            meta_path = path.with_suffix(".json")
            if meta_path.exists():
                metadata = json.loads(meta_path.read_text(encoding="utf-8"))
                arrays.update(metadata)
            if len(arrays) == 1 and "data" in arrays:
                return arrays["data"]
            return arrays

        # Try JSON
        json_path = path.with_suffix(".json")
        if json_path.exists():
            return json.loads(json_path.read_text(encoding="utf-8"))

        # Try pickle
        pkl_path = path.with_suffix(".pkl")
        if pkl_path.exists():
            with open(pkl_path, "rb") as f:
                return pickle.load(f)  # noqa: S301

        raise FileNotFoundError(f"No data found at {path} (.h5, .json, or .pkl)")

    def _write_array(
        self,
        path: Path,
        arrays: dict[str, npt.NDArray[np.float64]],
    ) -> None:
        """Write numpy arrays to an HDF5 file.

        Args:
            path: Output file path.
            arrays: Mapping of dataset names to numpy arrays.
        """
        import h5py

        with h5py.File(path, "w") as f:
            for name, arr in arrays.items():
                f.create_dataset(
                    name,
                    data=arr,
                    compression="gzip",
                    compression_opts=4,
                )

    def _read_array(
        self,
        path: Path,
    ) -> dict[str, npt.NDArray[np.float64]]:
        """Read numpy arrays from an HDF5 file.

        Args:
            path: Input file path.

        Returns:
            Mapping of dataset names to numpy arrays.
        """
        import h5py

        arrays: dict[str, npt.NDArray[np.float64]] = {}
        with h5py.File(path, "r") as f:
            for key in f.keys():
                arrays[key] = np.array(f[key])
        return arrays


class MinIOIOManager(dagster.IOManager):
    """IO manager that persists objects in MinIO/S3.

    Stores pipeline artefacts (models, data, reports) in a MinIO
    bucket with a structured key hierarchy based on asset keys.

    Attributes:
        bucket_name: MinIO bucket for pipeline artefacts.
        endpoint_url: MinIO server endpoint.
        access_key: MinIO access key.
        secret_key: MinIO secret key.
    """

    def __init__(
        self,
        bucket_name: str = "dagster-pipeline",
        endpoint_url: str | None = None,
        access_key: str | None = None,
        secret_key: str | None = None,
    ) -> None:
        self.bucket_name = bucket_name
        self.endpoint_url = endpoint_url or os.environ.get(
            "MINIO_ENDPOINT", "http://localhost:9000"
        )
        self.access_key = access_key or os.environ.get(
            "MINIO_ACCESS_KEY", "minioadmin"
        )
        self.secret_key = secret_key or os.environ.get(
            "MINIO_SECRET_KEY", "minioadmin"
        )
        self._client: Minio | None = None

    def _get_client(self) -> Any:
        """Lazily create a MinIO client.

        Returns:
            A minio.Minio client instance.
        """
        if self._client is None:
            from minio import Minio

            # Parse endpoint URL to get host
            endpoint = self.endpoint_url.replace("http://", "").replace("https://", "")
            secure = self.endpoint_url.startswith("https://")

            self._client = Minio(
                endpoint,
                access_key=self.access_key,
                secret_key=self.secret_key,
                secure=secure,
            )

            # Ensure bucket exists
            if not self._client.bucket_exists(self.bucket_name):
                self._client.make_bucket(self.bucket_name)

        return self._client

    def _get_key(self, context: dagster.OutputContext | dagster.InputContext) -> str:
        """Build the S3 object key from the asset key.

        Args:
            context: Dagster IO context.

        Returns:
            S3 object key string.
        """
        key_parts = context.asset_key.path if hasattr(context, "asset_key") and context.asset_key else ["default"]
        return "/".join(key_parts)

    def handle_output(
        self,
        context: dagster.OutputContext,
        obj: Any,
    ) -> None:
        """Serialise and upload an object to MinIO.

        Args:
            context: Dagster output context.
            obj: The object to persist.
        """
        key = self._get_key(context)
        client = self._get_client()

        if isinstance(obj, np.ndarray):
            buf = io.BytesIO()
            np.save(buf, obj)
            buf.seek(0)
            client.put_object(
                self.bucket_name,
                f"{key}.npy",
                buf,
                length=buf.getbuffer().nbytes,
                content_type="application/octet-stream",
            )
            context.log.info("Uploaded array to s3://%s/%s.npy", self.bucket_name, key)

        elif isinstance(obj, dict):
            data = json.dumps(obj, default=str, indent=2).encode("utf-8")
            buf = io.BytesIO(data)
            client.put_object(
                self.bucket_name,
                f"{key}.json",
                buf,
                length=len(data),
                content_type="application/json",
            )
            context.log.info("Uploaded JSON to s3://%s/%s.json", self.bucket_name, key)

        else:
            buf = io.BytesIO()
            pickle.dump(obj, buf)
            buf.seek(0)
            client.put_object(
                self.bucket_name,
                f"{key}.pkl",
                buf,
                length=buf.getbuffer().nbytes,
                content_type="application/octet-stream",
            )
            context.log.info("Uploaded pickle to s3://%s/%s.pkl", self.bucket_name, key)

    def load_input(self, context: dagster.InputContext) -> Any:
        """Download and deserialise an object from MinIO.

        Args:
            context: Dagster input context.

        Returns:
            The deserialised object.
        """
        key = self._get_key(context)
        client = self._get_client()

        # Try each format
        for ext, loader in [
            (".npy", lambda d: np.load(io.BytesIO(d))),
            (".json", lambda d: json.loads(d.decode("utf-8"))),
            (".pkl", lambda d: pickle.loads(d)),  # noqa: S301
        ]:
            try:
                response = client.get_object(self.bucket_name, f"{key}{ext}")
                data = response.read()
                response.close()
                response.release_conn()
                return loader(data)
            except Exception:
                continue

        raise FileNotFoundError(
            f"No data found at s3://{self.bucket_name}/{key} (.npy, .json, or .pkl)"
        )


@dagster.io_manager(
    description="HDF5-based IO manager for numerical data",
)
def hdf5_io_manager(context: dagster.InitResourceContext) -> HDF5IOManager:
    """Factory for HDF5IOManager.

    Args:
        context: Dagster resource init context.

    Returns:
        Configured HDF5IOManager instance.
    """
    base_dir = os.environ.get("DAGSTER_DATA_DIR", "data/pipeline")
    return HDF5IOManager(base_dir=base_dir)


@dagster.io_manager(
    description="MinIO/S3-based IO manager for pipeline artefacts",
)
def minio_io_manager(context: dagster.InitResourceContext) -> MinIOIOManager:
    """Factory for MinIOIOManager.

    Args:
        context: Dagster resource init context.

    Returns:
        Configured MinIOIOManager instance.
    """
    return MinIOIOManager(
        bucket_name=os.environ.get("DAGSTER_BUCKET", "dagster-pipeline"),
        endpoint_url=os.environ.get("MINIO_ENDPOINT", "http://localhost:9000"),
        access_key=os.environ.get("MINIO_ACCESS_KEY", "minioadmin"),
        secret_key=os.environ.get("MINIO_SECRET_KEY", "minioadmin"),
    )
