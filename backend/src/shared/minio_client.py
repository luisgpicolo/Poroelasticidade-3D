"""
MinIO / S3-compatible object-storage client.

Wraps the ``minio`` Python SDK with domain-specific helpers for the
poroelasticity simulation platform:

Bucket structure
-----------------
  simulations/{id}/results.h5
  simulations/{id}/results.zarr/    (directory / prefix)
  simulations/{id}/mesh.glb
  simulations/{id}/thumbnail.png
  models/{id}/model.pt
  exports/{id}/report.pdf

Features
--------
- Bucket creation with default policies
- Upload / download with presigned URLs
- Multi-part upload for large files (>100 MB)
- Lifecycle rules (auto-delete after 90 days for non-starred)
- Zarr directory upload (recursive)
"""

from __future__ import annotations

import io
import json
import logging
import os
from datetime import timedelta
from pathlib import Path
from typing import Any

from minio import Minio
from minio.commonconfig import ENABLED, Filter, Tags
from minio.error import S3Error
from minio.lifecycleconfig import Expiration, LifecycleConfig, Rule

logger = logging.getLogger(__name__)

# Threshold above which multi-part upload is used (100 MB)
_MULTIPART_THRESHOLD = 100 * 1024 * 1024

# Default lifecycle: expire objects after 90 days unless tagged "starred"
_DEFAULT_LIFECYCLE_DAYS = 90


class MinIOClient:
    """High-level MinIO/S3 client for simulation data.

    Parameters
    ----------
    endpoint : str
        MinIO server endpoint (``host:port``).
    access_key : str
        Access key / username.
    secret_key : str
        Secret key / password.
    bucket : str
        Default bucket name.
    secure : bool
        Use HTTPS.
    """

    def __init__(
        self,
        endpoint: str = "localhost:9000",
        access_key: str = "minioadmin",
        secret_key: str = "minioadmin",
        bucket: str = "poroelasticidade",
        secure: bool = False,
    ) -> None:
        self.client = Minio(
            endpoint,
            access_key=access_key,
            secret_key=secret_key,
            secure=secure,
        )
        self.bucket = bucket
        self._ensure_bucket()

    # ------------------------------------------------------------------
    # Class-method factory from config
    # ------------------------------------------------------------------

    @classmethod
    def from_settings(cls, settings: Any) -> MinIOClient:
        """Create from an :class:`MinIOSettings` instance."""
        return cls(
            endpoint=settings.endpoint,
            access_key=settings.access_key,
            secret_key=settings.secret_key,
            bucket=settings.bucket,
            secure=settings.secure,
        )

    # ------------------------------------------------------------------
    # Bucket management
    # ------------------------------------------------------------------

    def _ensure_bucket(self) -> None:
        """Create the default bucket if it does not exist."""
        if not self.client.bucket_exists(self.bucket):
            self.client.make_bucket(self.bucket)
            logger.info("Created bucket: %s", self.bucket)

    def create_bucket(self, name: str) -> None:
        """Create a named bucket."""
        if not self.client.bucket_exists(name):
            self.client.make_bucket(name)
            logger.info("Created bucket: %s", name)

    def list_buckets(self) -> list[str]:
        """List all bucket names."""
        return [b.name for b in self.client.list_buckets()]

    def set_public_read_policy(self, bucket: str | None = None) -> None:
        """Allow anonymous read on all objects in a bucket."""
        bucket = bucket or self.bucket
        policy = {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Principal": {"AWS": ["*"]},
                    "Action": ["s3:GetObject"],
                    "Resource": [f"arn:aws:s3:::{bucket}/*"],
                }
            ],
        }
        self.client.set_bucket_policy(bucket, json.dumps(policy))

    # ------------------------------------------------------------------
    # Lifecycle rules
    # ------------------------------------------------------------------

    def set_lifecycle_rules(
        self,
        days: int = _DEFAULT_LIFECYCLE_DAYS,
        bucket: str | None = None,
    ) -> None:
        """Apply lifecycle expiration rule.

        Objects without the tag ``starred=true`` are auto-deleted after
        ``days`` days.
        """
        bucket = bucket or self.bucket
        config = LifecycleConfig(
            [
                Rule(
                    ENABLED,
                    rule_filter=Filter(
                        tag=Tags(for_object=True).update({"starred": "false"}),
                    ),
                    rule_id="auto-expire-non-starred",
                    expiration=Expiration(days=days),
                ),
            ],
        )
        self.client.set_bucket_lifecycle(bucket, config)
        logger.info("Lifecycle rule set on %s: expire after %d days", bucket, days)

    # ------------------------------------------------------------------
    # Upload
    # ------------------------------------------------------------------

    def upload_file(
        self,
        object_name: str,
        file_path: str | Path,
        content_type: str = "application/octet-stream",
        bucket: str | None = None,
        metadata: dict[str, str | list[str] | tuple[str]] | None = None,
    ) -> str:
        """Upload a local file to MinIO.

        Uses multi-part upload for files larger than 100 MB.

        Parameters
        ----------
        object_name : str
            Key in the bucket (e.g. ``simulations/abc/results.h5``).
        file_path : str | Path
            Local file to upload.
        content_type : str
            MIME type.
        bucket : str, optional
            Target bucket.  Defaults to the configured bucket.
        metadata : dict, optional
            Custom metadata headers.

        Returns
        -------
        str
            The object name stored.
        """
        bucket = bucket or self.bucket
        file_path = Path(file_path)
        file_size = file_path.stat().st_size

        # Multi-part is handled automatically by the minio SDK when
        # using fput_object, which streams in 5 MB parts.
        self.client.fput_object(
            bucket,
            object_name,
            str(file_path),
            content_type=content_type,
            metadata=metadata,
        )
        logger.info(
            "Uploaded %s → %s/%s (%.2f MB)",
            file_path.name,
            bucket,
            object_name,
            file_size / (1024 * 1024),
        )
        return object_name

    def upload_bytes(
        self,
        object_name: str,
        data: bytes,
        content_type: str = "application/octet-stream",
        bucket: str | None = None,
    ) -> str:
        """Upload raw bytes."""
        bucket = bucket or self.bucket
        stream = io.BytesIO(data)
        self.client.put_object(
            bucket,
            object_name,
            stream,
            length=len(data),
            content_type=content_type,
        )
        return object_name

    def upload_zarr_directory(
        self,
        prefix: str,
        zarr_path: str | Path,
        bucket: str | None = None,
    ) -> int:
        """Recursively upload a local Zarr directory.

        Parameters
        ----------
        prefix : str
            S3 key prefix (e.g. ``simulations/abc/results.zarr``).
        zarr_path : str | Path
            Local Zarr directory.
        bucket : str, optional
            Target bucket.

        Returns
        -------
        int
            Number of files uploaded.
        """
        bucket = bucket or self.bucket
        zarr_path = Path(zarr_path)
        count = 0

        for root, _dirs, files in os.walk(zarr_path):
            for fname in files:
                local_file = Path(root) / fname
                rel = local_file.relative_to(zarr_path)
                object_name = f"{prefix}/{rel.as_posix()}"
                self.upload_file(object_name, local_file, bucket=bucket)
                count += 1

        logger.info("Uploaded Zarr directory: %d files → %s/%s", count, bucket, prefix)
        return count

    # ------------------------------------------------------------------
    # Simulation result helpers
    # ------------------------------------------------------------------

    def upload_simulation_results(
        self,
        simulation_id: str,
        *,
        hdf5_path: str | Path | None = None,
        zarr_path: str | Path | None = None,
        gltf_path: str | Path | None = None,
        thumbnail_path: str | Path | None = None,
    ) -> dict[str, str]:
        """Upload all artefacts for a simulation run.

        Returns a mapping of artefact type → object name.
        """
        uploaded: dict[str, str] = {}
        prefix = f"simulations/{simulation_id}"

        if hdf5_path is not None:
            key = self.upload_file(
                f"{prefix}/results.h5",
                hdf5_path,
                content_type="application/x-hdf5",
            )
            uploaded["hdf5"] = key

        if zarr_path is not None:
            self.upload_zarr_directory(f"{prefix}/results.zarr", zarr_path)
            uploaded["zarr"] = f"{prefix}/results.zarr"

        if gltf_path is not None:
            key = self.upload_file(
                f"{prefix}/mesh.glb",
                gltf_path,
                content_type="model/gltf-binary",
            )
            uploaded["gltf"] = key

        if thumbnail_path is not None:
            key = self.upload_file(
                f"{prefix}/thumbnail.png",
                thumbnail_path,
                content_type="image/png",
            )
            uploaded["thumbnail"] = key

        return uploaded

    def upload_model(
        self,
        model_id: str,
        model_path: str | Path,
    ) -> str:
        """Upload a trained surrogate model."""
        return self.upload_file(
            f"models/{model_id}/model.pt",
            model_path,
            content_type="application/octet-stream",
        )

    def upload_report(
        self,
        export_id: str,
        report_path: str | Path,
    ) -> str:
        """Upload an exported PDF report."""
        return self.upload_file(
            f"exports/{export_id}/report.pdf",
            report_path,
            content_type="application/pdf",
        )

    # ------------------------------------------------------------------
    # Download / presigned URLs
    # ------------------------------------------------------------------

    def download_file(
        self,
        object_name: str,
        file_path: str | Path,
        bucket: str | None = None,
    ) -> Path:
        """Download an object to a local file."""
        bucket = bucket or self.bucket
        file_path = Path(file_path)
        file_path.parent.mkdir(parents=True, exist_ok=True)
        self.client.fget_object(bucket, object_name, str(file_path))
        logger.info("Downloaded %s/%s → %s", bucket, object_name, file_path)
        return file_path

    def presigned_url(
        self,
        object_name: str,
        expires: timedelta = timedelta(hours=1),
        bucket: str | None = None,
    ) -> str:
        """Generate a presigned GET URL.

        Parameters
        ----------
        object_name : str
            Key in the bucket.
        expires : timedelta
            URL validity period.
        bucket : str, optional
            Bucket name.

        Returns
        -------
        str
            Presigned URL.
        """
        bucket = bucket or self.bucket
        url = self.client.presigned_get_object(bucket, object_name, expires=expires)
        return url

    def presigned_put_url(
        self,
        object_name: str,
        expires: timedelta = timedelta(hours=1),
        bucket: str | None = None,
    ) -> str:
        """Generate a presigned PUT URL for direct browser upload."""
        bucket = bucket or self.bucket
        return self.client.presigned_put_object(bucket, object_name, expires=expires)

    # ------------------------------------------------------------------
    # Listing / queries
    # ------------------------------------------------------------------

    def list_objects(
        self,
        prefix: str = "",
        recursive: bool = True,
        bucket: str | None = None,
    ) -> list[str]:
        """List object keys under a prefix."""
        bucket = bucket or self.bucket
        objects = self.client.list_objects(bucket, prefix=prefix, recursive=recursive)
        return [obj.object_name for obj in objects]

    def object_exists(
        self,
        object_name: str,
        bucket: str | None = None,
    ) -> bool:
        """Check whether an object exists."""
        bucket = bucket or self.bucket
        try:
            self.client.stat_object(bucket, object_name)
            return True
        except S3Error:
            return False

    # ------------------------------------------------------------------
    # Deletion
    # ------------------------------------------------------------------

    def delete_object(
        self,
        object_name: str,
        bucket: str | None = None,
    ) -> None:
        """Delete a single object."""
        bucket = bucket or self.bucket
        self.client.remove_object(bucket, object_name)

    def delete_prefix(
        self,
        prefix: str,
        bucket: str | None = None,
    ) -> int:
        """Delete all objects under a prefix."""
        bucket = bucket or self.bucket
        keys = self.list_objects(prefix=prefix, bucket=bucket)
        for key in keys:
            self.client.remove_object(bucket, key)
        logger.info("Deleted %d objects under %s/%s", len(keys), bucket, prefix)
        return len(keys)

    def delete_simulation(self, simulation_id: str) -> int:
        """Delete all artefacts for a simulation run."""
        return self.delete_prefix(f"simulations/{simulation_id}")
