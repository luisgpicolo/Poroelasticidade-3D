# ADR 009: HDF5 to Zarr to Dask Data Pipeline Design

## Status

**Accepted** - 2026-03-29

## Context

The Poroelasticidade-3D platform generates large simulation datasets that must flow through multiple stages:

1. **FEniCSx output** (HDF5/XDMF): Each simulation produces time-series field data (displacement, pressure) at every mesh node for every time step. A single 3D simulation with 500K DOFs and 200 time steps generates approximately 800 MB of raw data.
2. **Surrogate training input**: FNO training requires batched, normalized tensors representing (parameter, field) pairs from hundreds of simulations. Total training dataset size ranges from 50 GB to 500 GB.
3. **Analytics and post-processing**: Sensitivity analysis and optimization workflows query large collections of simulation results for parameter sweeps.
4. **Visualization**: The frontend needs efficient random access to specific time steps and spatial slices for interactive 3D rendering.

The data pipeline must handle:

- Efficient conversion from FEM output format to ML-ready tensors
- Parallel I/O for large datasets that exceed single-node memory
- Cloud-native storage compatibility (S3/MinIO)
- Lazy loading for interactive exploration without loading entire datasets into memory

## Decision

We adopt a three-stage data pipeline: **HDF5 (source) -> Zarr (storage) -> Dask (compute)**, with each format serving a specific role in the data lifecycle.

### Pipeline Architecture

```
FEniCSx Solver                    Storage                      Compute
+-----------+                  +-----------+               +----------+
|  XDMF /   |   conversion    |   Zarr    |   lazy load   |   Dask   |
|  HDF5     |  ------------->  |  (MinIO)  |  ---------->  |  Arrays  |
|  (local)  |   zarr.open()   |  chunked  |  dask.array   |  (dist.) |
+-----------+                  +-----------+               +----------+
      |                              |                          |
      v                              v                          v
  FEM output                   ML training data            Analytics /
  per simulation               versioned (DVC)             Sensitivity
```

### Stage 1: HDF5 (Source Format)

- **Producer**: FEniCSx via `XDMFFile.write_function()`
- **Format**: XDMF metadata + HDF5 binary data
- **Structure**: Time-stepped fields (displacement vector, pressure scalar) at mesh nodes
- **Location**: Temporary local storage on simulation worker, then uploaded to MinIO
- **Retention**: Archived after Zarr conversion; retained for reproducibility

### Stage 2: Zarr (Persistent Storage Format)

- **Purpose**: Cloud-native, chunked, compressed array storage optimized for partial reads
- **Backend**: MinIO via `zarr.storage.FSStore` with `s3fs`
- **Chunking strategy**:
  - Spatial dimension: chunks of 10,000 nodes (balance between granularity and overhead)
  - Temporal dimension: chunks of 10 time steps
  - Parameter dimension: single chunk (entire parameter vector per simulation)
- **Compression**: Blosc with zstd codec, compression level 3 (balance speed vs. ratio)
- **Hierarchy**:

```
simulations.zarr/
  attrs: {schema_version: "1.0", created_at: "..."}
  simulation_{uuid}/
    attrs: {material: {...}, mesh_id: "...", solver: "fenicsx"}
    displacement/     # shape: (n_timesteps, n_nodes, 3), dtype: float64
    pressure/         # shape: (n_timesteps, n_nodes), dtype: float64
    coordinates/      # shape: (n_nodes, 3), dtype: float64
    time/             # shape: (n_timesteps,), dtype: float64
    parameters/       # shape: (n_params,), dtype: float64
```

- **Versioning**: Zarr datasets are versioned via DVC (ADR-006)

### Stage 3: Dask (Compute Layer)

- **Purpose**: Lazy, parallel computation on datasets larger than memory
- **Usage patterns**:
  - **Training data loading**: `dask.array.from_zarr()` loads training batches lazily; only the requested chunks are fetched from MinIO
  - **Sensitivity analysis**: Dask DataFrames aggregate simulation outputs across parameter sweeps without loading all data
  - **Statistics**: Mean fields, variance maps, and correlation matrices computed in parallel across workers

```python
import dask.array as da
import zarr

# Lazy load -- no data transferred yet
store = zarr.storage.FSStore("s3://training-data/simulations.zarr")
root = zarr.open(store, mode="r")

# Load all pressure fields lazily
pressures = da.from_zarr(root["simulation_001/pressure"])
# pressures.shape = (200, 500000), chunks = (10, 10000)

# Compute mean pressure field (triggers parallel computation)
mean_pressure = pressures.mean(axis=0).compute()
```

### Conversion Pipeline

The HDF5-to-Zarr conversion is implemented as a Dagster asset (ADR-006):

```python
@asset
def convert_simulation_to_zarr(context, simulation_id: str) -> None:
    """Convert FEniCSx HDF5 output to Zarr format in MinIO."""
    hdf5_path = download_from_minio(f"simulations/{simulation_id}/results.h5")

    with h5py.File(hdf5_path, "r") as f:
        displacement = f["displacement"][:]
        pressure = f["pressure"][:]
        coords = f["coordinates"][:]
        times = f["time"][:]

    store = zarr.storage.FSStore(
        f"s3://training-data/simulations.zarr/simulation_{simulation_id}",
        key=MINIO_KEY, secret=MINIO_SECRET,
    )
    root = zarr.open(store, mode="w")
    root.create_dataset("displacement", data=displacement,
                        chunks=(10, 10000, 3), compressor=Blosc("zstd", clevel=3))
    root.create_dataset("pressure", data=pressure,
                        chunks=(10, 10000), compressor=Blosc("zstd", clevel=3))
    root.create_dataset("coordinates", data=coords, chunks=(10000, 3))
    root.create_dataset("time", data=times)
```

## Alternatives Considered

### HDF5 Only (No Zarr)

- **Pros**: Single format, FEniCSx native, well-established in scientific computing, rich metadata support (HDF5 groups/attributes).
- **Cons**: Not cloud-native (requires POSIX file semantics or HDF5-REST server), no native S3 support, poor partial read performance over network, single-writer limitation, no built-in compression codec selection per dataset.
- **Verdict**: Rejected as sole storage format. HDF5 remains the source format from FEniCSx but is converted to Zarr for cloud storage and ML training.

### NetCDF4

- **Pros**: Standard in earth sciences, built on HDF5, CF conventions for metadata, xarray integration.
- **Cons**: Same cloud-native limitations as HDF5, CF conventions are geospatial-focused (not ideal for FEM data), no significant advantage over Zarr for this use case.
- **Verdict**: Rejected. Zarr provides the cloud-native features needed without the geospatial-specific conventions.

### TileDB

- **Pros**: Cloud-native multi-dimensional array storage, supports dense and sparse arrays, SQL-like query interface, excellent compression.
- **Cons**: Smaller ecosystem than Zarr in scientific Python, commercial entity behind the project (potential license concerns), less integration with Dask and xarray.
- **Verdict**: Rejected. Zarr's integration with the Python scientific stack (Dask, xarray, NumPy) and its fully open governance model are preferred.

### Apache Parquet (for tabular data)

- **Pros**: Excellent for tabular data, columnar storage, wide ecosystem support.
- **Cons**: Not designed for multi-dimensional array data (FEM fields are 3D+ tensors), poor fit for spatial field data.
- **Verdict**: Rejected for field data. May be used alongside Zarr for tabular metadata (simulation parameters, benchmark results).

## Consequences

### Positive

- **Cloud-native storage**: Zarr on MinIO/S3 enables serverless access to simulation data without POSIX filesystem requirements.
- **Lazy loading**: Dask arrays load only the chunks needed for a specific computation, enabling analysis of datasets that exceed available memory.
- **Parallel I/O**: Both Zarr and Dask support concurrent reads from multiple workers, scaling data throughput linearly with compute resources.
- **Compression**: Blosc/zstd compression typically achieves 3-5x compression on FEM field data, reducing storage costs.
- **ML-ready**: Zarr arrays can be directly memory-mapped into PyTorch DataLoader batches for FNO training.
- **Interoperability**: Zarr is supported by xarray, Dask, NumPy, and the broader scientific Python ecosystem.

### Negative

- **Format conversion overhead**: HDF5-to-Zarr conversion adds a processing step and temporary storage requirements.
- **Two storage formats**: Maintaining both HDF5 (archival) and Zarr (active) copies of simulation data doubles storage requirements during the transition period.
- **Zarr version compatibility**: Zarr v2 vs. v3 specification differences may require migration in the future.
- **Dask scheduler overhead**: For small datasets (single simulations), Dask's task scheduling overhead may exceed the benefit of parallelism. Direct NumPy operations are preferred for small data.
- **Network dependency**: Zarr-on-S3 performance depends on network throughput to MinIO; co-located compute is recommended for training workloads.

## References

- Zarr specification: https://zarr.readthedocs.io/
- Dask documentation: https://docs.dask.org/
- HDF5 format: https://www.hdfgroup.org/solutions/hdf5/
- Blosc compression: https://www.blosc.org/
- "Cloud-Optimized Scientific Data Formats" -- Ryan Abernathey (2020)
