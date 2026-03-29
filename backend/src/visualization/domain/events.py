"""Domain events for the Visualization bounded context.

Events capture state transitions in visualization generation, export,
and snapshot workflows.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

from src.simulation.domain.events import DomainEvent


# ---------------------------------------------------------------------------
# Visualization lifecycle events
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class VisualizationRequested(DomainEvent):
    """Emitted when a visualization is requested for a simulation.

    Attributes:
        simulation_id: UUID of the simulation to visualize.
        visualization_id: UUID of the visualization request.
        field_name: Name of the field to visualize (e.g. "displacement", "pressure").
        format: Desired output format (e.g. "vtu", "gltf", "png_snapshot").
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    visualization_id: uuid.UUID = field(default_factory=uuid.uuid4)
    field_name: str = "displacement"
    format: str = "gltf"


@dataclass(frozen=True)
class VisualizationGenerated(DomainEvent):
    """Emitted when a visualization has been successfully generated.

    Attributes:
        simulation_id: UUID of the simulation.
        visualization_id: UUID of the visualization.
        format: The format that was generated.
        size_bytes: Size of the generated visualization data in bytes.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    visualization_id: uuid.UUID = field(default_factory=uuid.uuid4)
    format: str = "gltf"
    size_bytes: int = 0


@dataclass(frozen=True)
class VisualizationFailed(DomainEvent):
    """Emitted when a visualization generation fails.

    Attributes:
        simulation_id: UUID of the simulation.
        visualization_id: UUID of the visualization.
        error_message: Human-readable error description.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    visualization_id: uuid.UUID = field(default_factory=uuid.uuid4)
    error_message: str = ""


@dataclass(frozen=True)
class StreamingDataPrepared(DomainEvent):
    """Emitted when lightweight streaming data is ready for WebSocket delivery.

    Attributes:
        simulation_id: UUID of the simulation.
        step: Time-step index.
        field_name: Name of the field prepared for streaming.
        num_vertices: Number of vertices in the prepared mesh data.
    """

    simulation_id: uuid.UUID = field(default_factory=uuid.uuid4)
    step: int = 0
    field_name: str = "displacement"
    num_vertices: int = 0


# ---------------------------------------------------------------------------
# Event registry
# ---------------------------------------------------------------------------

VISUALIZATION_EVENT_REGISTRY: dict[str, type[DomainEvent]] = {
    cls.__name__: cls
    for cls in [
        VisualizationRequested,
        VisualizationGenerated,
        VisualizationFailed,
        StreamingDataPrepared,
    ]
}
