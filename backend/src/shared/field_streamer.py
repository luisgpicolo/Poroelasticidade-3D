"""
WebSocket Field Streamer for real-time simulation data delivery.

Streams field data from HDF5 results to the frontend via WebSocket,
using binary MessagePack encoding for efficiency and progressive
loading (coarse → fine resolution) for responsiveness.

Protocol
--------
Client sends JSON commands::

    {"action": "subscribe", "simulation_id": "abc", "field": "pressure"}
    {"action": "set_timestep", "timestep": 5}
    {"action": "set_resolution", "level": 2}  # 0=coarsest, max=full
    {"action": "unsubscribe"}

Server streams binary MessagePack frames::

    {
        "type": "field_chunk",
        "simulation_id": "abc",
        "field": "pressure",
        "timestep": 5,
        "resolution_level": 0,
        "chunk_index": 0,
        "total_chunks": 4,
        "n_points": 1024,
        "data": <binary array>,
        "bbox": [xmin, ymin, zmin, xmax, ymax, zmax],
    }

Progressive loading
--------------------
Level 0 sends every Nth point (coarse overview), level 1 every N/2,
and the final level sends the full dataset.  This allows the frontend
to render an approximate view immediately while higher-detail chunks
arrive.
"""

from __future__ import annotations

import asyncio
import logging
import math
from pathlib import Path
from typing import Any

import msgpack
import numpy as np

logger = logging.getLogger(__name__)

# Maximum points per WebSocket message chunk
_CHUNK_SIZE = 8192

# Progressive resolution levels
_MAX_RESOLUTION_LEVELS = 5


class FieldStreamer:
    """Stream FEM field data over WebSocket connections.

    This class prepares chunked, binary-encoded field packets from
    HDF5 results.  It is designed to be used with FastAPI WebSocket
    or any asyncio-compatible WebSocket implementation.

    Parameters
    ----------
    hdf5_path : str | Path
        Path to the HDF5 results file.
    chunk_size : int
        Maximum number of points per message chunk.
    """

    def __init__(
        self,
        hdf5_path: str | Path,
        chunk_size: int = _CHUNK_SIZE,
    ) -> None:
        self.hdf5_path = Path(hdf5_path)
        self.chunk_size = chunk_size

        # Lazy-loaded data cache
        self._vertices: np.ndarray | None = None
        self._times: np.ndarray | None = None
        self._fields: dict[str, np.ndarray] = {}

    # ------------------------------------------------------------------
    # Data loading (cached)
    # ------------------------------------------------------------------

    def _ensure_loaded(self, fields: list[str] | None = None) -> None:
        """Load mesh and field data into memory (once)."""
        if self._vertices is not None:
            return

        from solver.hdf5_manager import HDF5Manager

        mgr = HDF5Manager(self.hdf5_path)
        mesh_data = mgr.read_mesh()
        self._vertices = mesh_data["vertices"]

        if fields is None:
            fields = ["displacement", "pressure", "von_mises"]

        field_data = mgr.read_fields(fields=fields)
        self._times = field_data.get("time", np.array([]))
        for name in fields:
            if name in field_data:
                self._fields[name] = field_data[name]

    # ------------------------------------------------------------------
    # Chunked field generation
    # ------------------------------------------------------------------

    def get_field_chunks(
        self,
        simulation_id: str,
        field: str,
        timestep: int = -1,
        resolution_level: int | None = None,
    ) -> list[bytes]:
        """Generate chunked MessagePack-encoded field data.

        Parameters
        ----------
        simulation_id : str
            Simulation identifier (included in each message).
        field : str
            Field name (``displacement``, ``pressure``, ``von_mises``).
        timestep : int
            Time step index (``-1`` = last).
        resolution_level : int, optional
            Progressive resolution level.  ``None`` = full resolution.

        Returns
        -------
        list[bytes]
            List of MessagePack-encoded binary messages.
        """
        self._ensure_loaded([field] if field != "displacement" else ["displacement"])

        if field not in self._fields:
            error_msg = msgpack.packb({
                "type": "error",
                "message": f"Field '{field}' not available",
            })
            return [error_msg]

        arr = self._fields[field]
        n_steps = arr.shape[0]
        ti = timestep if timestep >= 0 else max(n_steps - 1, 0)

        data = arr[ti]  # (n_points,) or (n_points, 3)
        vertices = self._vertices
        times = self._times
        if vertices is None or times is None:
            raise RuntimeError("Mesh data not loaded; call _ensure_loaded first")
        n_total = len(vertices)

        # Apply resolution subsampling
        if resolution_level is not None and resolution_level < _MAX_RESOLUTION_LEVELS:
            stride = 2 ** (_MAX_RESOLUTION_LEVELS - resolution_level)
            indices = np.arange(0, n_total, stride)
        else:
            indices = np.arange(n_total)
            resolution_level = _MAX_RESOLUTION_LEVELS

        sub_vertices = vertices[indices]
        sub_data = data[indices]

        # Bounding box
        bbox = [
            float(vertices[:, 0].min()),
            float(vertices[:, 1].min()),
            float(vertices[:, 2].min()),
            float(vertices[:, 0].max()),
            float(vertices[:, 1].max()),
            float(vertices[:, 2].max()),
        ]

        # Chunk the subsampled data
        n_sub = len(indices)
        n_chunks = max(1, math.ceil(n_sub / self.chunk_size))
        messages: list[bytes] = []

        for ci in range(n_chunks):
            start = ci * self.chunk_size
            end = min(start + self.chunk_size, n_sub)

            chunk_verts = sub_vertices[start:end]
            chunk_data = sub_data[start:end]

            payload: dict[str, Any] = {
                "type": "field_chunk",
                "simulation_id": simulation_id,
                "field": field,
                "timestep": ti,
                "time": float(times[ti]) if ti < len(times) else 0.0,
                "resolution_level": resolution_level,
                "chunk_index": ci,
                "total_chunks": n_chunks,
                "n_points": int(end - start),
                "n_total_points": n_total,
                "vertices": chunk_verts.astype(np.float32).tobytes(),
                "data": chunk_data.astype(np.float32).tobytes(),
                "data_shape": list(chunk_data.shape),
                "bbox": bbox,
            }
            messages.append(msgpack.packb(payload, use_bin_type=True))

        return messages

    def get_progressive_chunks(
        self,
        simulation_id: str,
        field: str,
        timestep: int = -1,
        max_level: int = _MAX_RESOLUTION_LEVELS,
    ) -> list[bytes]:
        """Generate progressive-resolution chunks (coarse → fine).

        Returns messages for all resolution levels from 0 (coarsest)
        up to ``max_level`` (finest).  The frontend can render each
        level as it arrives.

        Parameters
        ----------
        simulation_id : str
            Simulation identifier.
        field : str
            Field name.
        timestep : int
            Time step index.
        max_level : int
            Maximum resolution level to generate.

        Returns
        -------
        list[bytes]
            All MessagePack messages in order (coarse first).
        """
        all_messages: list[bytes] = []
        for level in range(max_level + 1):
            chunks = self.get_field_chunks(
                simulation_id, field, timestep, resolution_level=level,
            )
            all_messages.extend(chunks)
        return all_messages

    # ------------------------------------------------------------------
    # Metadata message
    # ------------------------------------------------------------------

    def get_metadata_message(self, simulation_id: str) -> bytes:
        """Return a metadata message describing available data."""
        self._ensure_loaded()

        n_points = len(self._vertices) if self._vertices is not None else 0
        n_steps = len(self._times) if self._times is not None else 0

        payload = {
            "type": "metadata",
            "simulation_id": simulation_id,
            "n_points": n_points,
            "n_timesteps": n_steps,
            "fields": list(self._fields.keys()),
            "times": self._times.tolist() if self._times is not None else [],
            "bbox": [
                float(self._vertices[:, 0].min()),
                float(self._vertices[:, 1].min()),
                float(self._vertices[:, 2].min()),
                float(self._vertices[:, 0].max()),
                float(self._vertices[:, 1].max()),
                float(self._vertices[:, 2].max()),
            ] if self._vertices is not None and len(self._vertices) > 0 else [],
        }
        return msgpack.packb(payload, use_bin_type=True)


# ------------------------------------------------------------------
# FastAPI WebSocket handler helper
# ------------------------------------------------------------------


async def handle_websocket_stream(
    websocket: Any,
    hdf5_base_dir: str | Path = "results",
) -> None:
    """Handle a WebSocket connection for field streaming.

    Intended to be called from a FastAPI WebSocket endpoint::

        @app.websocket("/ws/fields")
        async def ws_fields(ws: WebSocket):
            await ws.accept()
            await handle_websocket_stream(ws)

    Parameters
    ----------
    websocket : WebSocket
        FastAPI (or compatible) WebSocket connection.
    hdf5_base_dir : str | Path
        Base directory where simulation HDF5 files are stored.
    """
    import json

    base = Path(hdf5_base_dir)
    streamer: FieldStreamer | None = None
    current_sim: str | None = None

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                cmd = json.loads(raw)
            except json.JSONDecodeError:
                await websocket.send_bytes(
                    msgpack.packb({"type": "error", "message": "Invalid JSON"})
                )
                continue

            action = cmd.get("action", "")

            if action == "subscribe":
                sim_id = cmd.get("simulation_id", "")
                hdf5_path = base / sim_id / "results.h5"
                if not hdf5_path.exists():
                    await websocket.send_bytes(
                        msgpack.packb({
                            "type": "error",
                            "message": f"No results for simulation {sim_id}",
                        })
                    )
                    continue

                streamer = FieldStreamer(hdf5_path)
                current_sim = sim_id

                # Send metadata
                meta = streamer.get_metadata_message(sim_id)
                await websocket.send_bytes(meta)

                # Send initial field (progressive)
                field = cmd.get("field", "pressure")
                chunks = streamer.get_progressive_chunks(sim_id, field)
                for chunk in chunks:
                    await websocket.send_bytes(chunk)
                    await asyncio.sleep(0)  # yield to event loop

            elif action == "set_timestep":
                if streamer is None or current_sim is None:
                    continue
                ts = cmd.get("timestep", -1)
                field = cmd.get("field", "pressure")
                chunks = streamer.get_field_chunks(current_sim, field, timestep=ts)
                for chunk in chunks:
                    await websocket.send_bytes(chunk)
                    await asyncio.sleep(0)

            elif action == "set_resolution":
                if streamer is None or current_sim is None:
                    continue
                level = cmd.get("level", _MAX_RESOLUTION_LEVELS)
                field = cmd.get("field", "pressure")
                ts = cmd.get("timestep", -1)
                chunks = streamer.get_field_chunks(
                    current_sim, field, timestep=ts, resolution_level=level,
                )
                for chunk in chunks:
                    await websocket.send_bytes(chunk)
                    await asyncio.sleep(0)

            elif action == "unsubscribe":
                streamer = None
                current_sim = None
                await websocket.send_bytes(
                    msgpack.packb({"type": "unsubscribed"})
                )

    except Exception:
        # WebSocket disconnected or other error
        logger.debug("WebSocket stream ended")
