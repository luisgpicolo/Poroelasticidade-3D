"""Visualization domain entities."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import List, Tuple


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

    origin: Tuple[float, float, float]
    normal: Tuple[float, float, float]


@dataclass(frozen=True)
class ViewportState:
    """Camera / viewport state for 3-D scene rendering."""

    camera_position: Tuple[float, float, float]
    camera_target: Tuple[float, float, float]
    camera_up: Tuple[float, float, float] = (0.0, 0.0, 1.0)
    zoom: float = 1.0


@dataclass
class SceneConfig:
    """Full scene configuration used when exporting or rendering."""

    color_map: ColorMap
    clip_planes: List[ClipPlane] = field(default_factory=list)
    show_wireframe: bool = False
    show_edges: bool = False
    opacity: float = 1.0
    field_name: str = "displacement"
