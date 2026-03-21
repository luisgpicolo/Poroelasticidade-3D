"""MinIO-backed snapshot storage adapter."""

from __future__ import annotations

import io

from minio import Minio
from minio.error import S3Error

from visualization.domain.entities import ExportFormat
from visualization.domain.ports import SnapshotStoragePort


class MinIOSnapshotStorage:
    """Adapter implementing :class:`SnapshotStoragePort` using MinIO (S3-compatible)."""

    _CONTENT_TYPES = {
        ExportFormat.VTU: "application/xml",
        ExportFormat.GLTF: "model/gltf+json",
        ExportFormat.PNG_SNAPSHOT: "image/png",
    }

    def __init__(
        self,
        endpoint: str,
        access_key: str,
        secret_key: str,
        bucket: str = "visualization-snapshots",
        secure: bool = False,
    ) -> None:
        self._client = Minio(
            endpoint,
            access_key=access_key,
            secret_key=secret_key,
            secure=secure,
        )
        self._bucket = bucket
        self._ensure_bucket()

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _ensure_bucket(self) -> None:
        """Create the bucket if it does not already exist."""
        if not self._client.bucket_exists(self._bucket):
            self._client.make_bucket(self._bucket)

    @staticmethod
    def _object_key(sim_id: str, fmt: ExportFormat) -> str:
        """Build a deterministic object key from simulation id and format."""
        extension = {
            ExportFormat.VTU: "vtu",
            ExportFormat.GLTF: "gltf",
            ExportFormat.PNG_SNAPSHOT: "png",
        }[fmt]
        return f"{sim_id}/snapshot.{extension}"

    # ------------------------------------------------------------------
    # SnapshotStoragePort implementation
    # ------------------------------------------------------------------

    def save(self, sim_id: str, data: bytes, fmt: ExportFormat) -> None:
        """Persist snapshot data to MinIO."""
        key = self._object_key(sim_id, fmt)
        content_type = self._CONTENT_TYPES.get(fmt, "application/octet-stream")
        stream = io.BytesIO(data)
        self._client.put_object(
            self._bucket,
            key,
            stream,
            length=len(data),
            content_type=content_type,
        )

    def load(self, sim_id: str, fmt: ExportFormat) -> bytes:
        """Retrieve a previously stored snapshot from MinIO."""
        key = self._object_key(sim_id, fmt)
        try:
            response = self._client.get_object(self._bucket, key)
            return response.read()
        except S3Error as exc:
            raise FileNotFoundError(
                f"Snapshot not found for sim_id={sim_id!r}, format={fmt.value!r}"
            ) from exc
        finally:
            if "response" in locals():
                response.close()
                response.release_conn()
