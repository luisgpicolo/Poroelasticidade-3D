"""MinIO adapter implementing the MeshRepositoryPort.

Stores and retrieves serialized computational meshes (XDMF/HDF5/Gmsh format)
in MinIO object storage, keyed by simulation UUID.
"""

from __future__ import annotations

import io
import logging
import uuid

from minio import Minio
from minio.error import S3Error

from src.simulation.domain.ports import MeshRepositoryPort

logger = logging.getLogger(__name__)

_BUCKET_NAME = "simulation-meshes"


class MinIOMeshRepository(MeshRepositoryPort):
    """MinIO-backed repository for computational mesh storage.

    Implements MeshRepositoryPort. Each mesh is stored as a single binary
    object in the configured MinIO bucket, with the object key derived
    from the simulation UUID.

    Args:
        client: Pre-configured Minio client instance.
        bucket_name: Name of the S3 bucket for mesh storage.
    """

    def __init__(
        self,
        client: Minio,
        bucket_name: str = _BUCKET_NAME,
    ) -> None:
        self._client = client
        self._bucket = bucket_name
        self._ensure_bucket()

    def _ensure_bucket(self) -> None:
        """Create the bucket if it does not already exist."""
        if not self._client.bucket_exists(self._bucket):
            self._client.make_bucket(self._bucket)
            logger.info("Created MinIO bucket: %s", self._bucket)

    def _object_key(self, simulation_id: uuid.UUID) -> str:
        """Derive the object key from a simulation UUID."""
        return f"meshes/{simulation_id}/mesh.bin"

    async def store(self, mesh_data: bytes, simulation_id: uuid.UUID) -> None:
        """Persist a serialized mesh for a simulation.

        Args:
            mesh_data: Binary-encoded mesh data.
            simulation_id: UUID of the owning simulation.
        """
        key = self._object_key(simulation_id)
        data_stream = io.BytesIO(mesh_data)

        self._client.put_object(
            bucket_name=self._bucket,
            object_name=key,
            data=data_stream,
            length=len(mesh_data),
            content_type="application/octet-stream",
        )
        logger.info(
            "Stored mesh for simulation %s (%d bytes)", simulation_id, len(mesh_data)
        )

    async def load(self, simulation_id: uuid.UUID) -> bytes:
        """Retrieve the stored mesh for a simulation.

        Args:
            simulation_id: UUID of the simulation.

        Returns:
            Binary mesh data.

        Raises:
            FileNotFoundError: If no mesh exists for the given simulation.
        """
        key = self._object_key(simulation_id)
        try:
            response = self._client.get_object(
                bucket_name=self._bucket,
                object_name=key,
            )
            data = response.read()
            response.close()
            response.release_conn()
            logger.info(
                "Loaded mesh for simulation %s (%d bytes)", simulation_id, len(data)
            )
            return data
        except S3Error as exc:
            if exc.code == "NoSuchKey":
                raise FileNotFoundError(
                    f"No mesh found for simulation {simulation_id}"
                ) from exc
            raise

    async def delete(self, simulation_id: uuid.UUID) -> None:
        """Remove the mesh associated with a simulation.

        Args:
            simulation_id: UUID of the simulation.
        """
        key = self._object_key(simulation_id)
        try:
            self._client.remove_object(
                bucket_name=self._bucket,
                object_name=key,
            )
            logger.info("Deleted mesh for simulation %s", simulation_id)
        except S3Error as exc:
            if exc.code != "NoSuchKey":
                raise
            logger.warning(
                "Mesh for simulation %s not found during deletion", simulation_id
            )
