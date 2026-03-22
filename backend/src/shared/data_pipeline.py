"""
Data Engineering Pipeline for FEM simulation results (R14).

Orchestrates the full data flow:

  FEM results → HDF5 → XDMF → Zarr → Dask → PyVista → glTF/PNG → MinIO

Each step is independently callable, but :func:`run_full_pipeline`
chains them together for end-to-end processing.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


@dataclass
class PipelineConfig:
    """Configuration for the data engineering pipeline."""

    # Working directory for intermediate files
    work_dir: str = "results"

    # HDF5 / XDMF
    write_xdmf: bool = True

    # Zarr
    convert_zarr: bool = True
    zarr_to_s3: bool = False
    s3_endpoint: str = "http://localhost:9000"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "minioadmin"

    # PyVista
    generate_gltf: bool = True
    generate_thumbnail: bool = True
    gltf_field: str = "pressure"
    thumbnail_field: str = "pressure"
    thumbnail_size: tuple[int, int] = (256, 256)

    # MinIO upload
    upload_to_minio: bool = False
    minio_endpoint: str = "localhost:9000"
    minio_access_key: str = "minioadmin"
    minio_secret_key: str = "minioadmin"
    minio_bucket: str = "poroelasticidade"
    minio_secure: bool = False


@dataclass
class PipelineResult:
    """Artefacts produced by the pipeline."""

    simulation_id: str = ""
    hdf5_path: Path | None = None
    xdmf_path: Path | None = None
    zarr_path: Path | None = None
    zarr_s3_uri: str | None = None
    gltf_path: Path | None = None
    thumbnail_path: Path | None = None
    minio_keys: dict[str, str] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)


class DataPipeline:
    """End-to-end data engineering pipeline.

    Parameters
    ----------
    config : PipelineConfig
        Pipeline configuration.
    """

    def __init__(self, config: PipelineConfig | None = None) -> None:
        self.config = config or PipelineConfig()

    # ------------------------------------------------------------------
    # Full pipeline from solver results
    # ------------------------------------------------------------------

    def run_from_solver(
        self,
        solver: Any,
        simulation_id: str,
    ) -> PipelineResult:
        """Execute full pipeline from a completed BiotSolver.

        Parameters
        ----------
        solver : BiotSolver
            Solver with populated ``results`` list.
        simulation_id : str
            Unique simulation identifier.

        Returns
        -------
        PipelineResult
        """
        result = PipelineResult(simulation_id=simulation_id)
        work = Path(self.config.work_dir) / simulation_id
        work.mkdir(parents=True, exist_ok=True)

        # 1. HDF5
        hdf5_path = work / "results.h5"
        try:
            from solver.hdf5_manager import write_solver_results

            write_solver_results(hdf5_path, solver, simulation_id)
            result.hdf5_path = hdf5_path
            logger.info("[Pipeline] HDF5 written: %s", hdf5_path)
        except Exception as exc:
            msg = f"HDF5 write failed: {exc}"
            logger.error(msg)
            result.errors.append(msg)
            return result  # Cannot continue without HDF5

        # Continue with HDF5 file
        return self.run_from_hdf5(hdf5_path, simulation_id, result)

    # ------------------------------------------------------------------
    # Pipeline from existing HDF5
    # ------------------------------------------------------------------

    def run_from_hdf5(
        self,
        hdf5_path: str | Path,
        simulation_id: str,
        result: PipelineResult | None = None,
    ) -> PipelineResult:
        """Run pipeline stages starting from an existing HDF5 file.

        Parameters
        ----------
        hdf5_path : str | Path
            Path to HDF5 results file.
        simulation_id : str
            Simulation identifier.
        result : PipelineResult, optional
            Existing result to extend.

        Returns
        -------
        PipelineResult
        """
        hdf5_path = Path(hdf5_path)
        if result is None:
            result = PipelineResult(simulation_id=simulation_id, hdf5_path=hdf5_path)

        work = hdf5_path.parent

        # 2. XDMF
        if self.config.write_xdmf:
            try:
                from solver.xdmf_writer import write_xdmf

                xdmf_path = write_xdmf(hdf5_path)
                result.xdmf_path = xdmf_path
                logger.info("[Pipeline] XDMF written: %s", xdmf_path)
            except Exception as exc:
                msg = f"XDMF write failed: {exc}"
                logger.warning(msg)
                result.errors.append(msg)

        # 3. Zarr (local)
        if self.config.convert_zarr:
            try:
                from solver.zarr_converter import ZarrConverter

                converter = ZarrConverter(hdf5_path)
                zarr_path = converter.convert(work / "results.zarr")
                result.zarr_path = zarr_path
                logger.info("[Pipeline] Zarr converted: %s", zarr_path)
            except Exception as exc:
                msg = f"Zarr conversion failed: {exc}"
                logger.warning(msg)
                result.errors.append(msg)

        # 4. Zarr → S3
        if self.config.zarr_to_s3 and result.hdf5_path:
            try:
                from solver.zarr_converter import ZarrConverter

                converter = ZarrConverter(hdf5_path)
                s3_uri = f"s3://simulations/{simulation_id}/results.zarr"
                converter.convert_to_s3(
                    s3_uri,
                    endpoint_url=self.config.s3_endpoint,
                    access_key=self.config.s3_access_key,
                    secret_key=self.config.s3_secret_key,
                )
                result.zarr_s3_uri = s3_uri
                logger.info("[Pipeline] Zarr uploaded to S3: %s", s3_uri)
            except Exception as exc:
                msg = f"Zarr S3 upload failed: {exc}"
                logger.warning(msg)
                result.errors.append(msg)

        # 5. PyVista → glTF
        if self.config.generate_gltf:
            try:
                from solver.pyvista_processor import PyVistaProcessor

                proc = PyVistaProcessor()
                proc.load_from_hdf5(hdf5_path, timestep=-1)
                gltf_path = work / "mesh.glb"
                proc.export_gltf(gltf_path, field=self.config.gltf_field)
                result.gltf_path = gltf_path
                logger.info("[Pipeline] glTF exported: %s", gltf_path)
            except Exception as exc:
                msg = f"glTF export failed: {exc}"
                logger.warning(msg)
                result.errors.append(msg)

        # 6. Thumbnail
        if self.config.generate_thumbnail:
            try:
                from solver.pyvista_processor import PyVistaProcessor

                proc = PyVistaProcessor()
                proc.load_from_hdf5(hdf5_path, timestep=-1)
                thumb_path = work / "thumbnail.png"
                proc.thumbnail(
                    thumb_path,
                    field=self.config.thumbnail_field,
                    size=self.config.thumbnail_size,
                )
                result.thumbnail_path = thumb_path
                logger.info("[Pipeline] Thumbnail: %s", thumb_path)
            except Exception as exc:
                msg = f"Thumbnail generation failed: {exc}"
                logger.warning(msg)
                result.errors.append(msg)

        # 7. Upload to MinIO
        if self.config.upload_to_minio:
            try:
                from src.shared.minio_client import MinIOClient

                mc = MinIOClient(
                    endpoint=self.config.minio_endpoint,
                    access_key=self.config.minio_access_key,
                    secret_key=self.config.minio_secret_key,
                    bucket=self.config.minio_bucket,
                    secure=self.config.minio_secure,
                )
                keys = mc.upload_simulation_results(
                    simulation_id,
                    hdf5_path=result.hdf5_path,
                    zarr_path=result.zarr_path,
                    gltf_path=result.gltf_path,
                    thumbnail_path=result.thumbnail_path,
                )
                result.minio_keys = keys
                logger.info("[Pipeline] Uploaded to MinIO: %s", keys)
            except Exception as exc:
                msg = f"MinIO upload failed: {exc}"
                logger.warning(msg)
                result.errors.append(msg)

        return result

    # ------------------------------------------------------------------
    # Dask lazy loading helper
    # ------------------------------------------------------------------

    @staticmethod
    def open_dask_field(
        zarr_path: str | Path,
        field: str = "fields/displacement",
    ) -> Any:
        """Open a field from Zarr as a Dask lazy array.

        Parameters
        ----------
        zarr_path : str | Path
            Local Zarr directory or S3 URI.
        field : str
            Dataset path within the Zarr store.

        Returns
        -------
        dask.array.Array
        """
        from solver.zarr_converter import ZarrConverter

        return ZarrConverter.open_dask(zarr_path, field)


# ------------------------------------------------------------------
# Convenience
# ------------------------------------------------------------------


def run_full_pipeline(
    solver: Any,
    simulation_id: str,
    config: PipelineConfig | None = None,
) -> PipelineResult:
    """One-call entry point: solver results → all artefacts."""
    pipeline = DataPipeline(config)
    return pipeline.run_from_solver(solver, simulation_id)
