"""Visualization domain entities."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class ExportFormat(Enum):
    """Supported export formats for visualization data."""

    VTU = "vtu"
    GLTF = "gltf"
    PNG_SNAPSHOT = "png_snapshot"


@dataclass(frozen=True)
class ColorMap:
    """Configuration for color mapping of scalar fields."""

    name: str
    min_val: float
    max_val: float
    num_colors: int = 256
    log_scale: bool = False


@dataclass(frozen=True)
class ClipPlane:
    """A clipping plane defined by an origin point and a normal vector."""

    origin: tuple[float, float, float]
    normal: tuple[float, float, float]


@dataclass(frozen=True)
class ViewportState:
    """Camera / viewport state for 3-D scene rendering."""

    camera_position: tuple[float, float, float]
    camera_target: tuple[float, float, float]
    camera_up: tuple[float, float, float] = (0.0, 0.0, 1.0)
    zoom: float = 1.0


@dataclass
class SceneConfig:
    """Full scene configuration used when exporting or rendering."""

    color_map: ColorMap
    clip_planes: list[ClipPlane] = field(default_factory=list)
    show_wireframe: bool = False
    show_edges: bool = False
    opacity: float = 1.0
    field_name: str = "displacement"
