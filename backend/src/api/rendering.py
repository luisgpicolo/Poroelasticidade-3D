"""Server-side rendering and export helpers for the visualization endpoints.

Everything here works from the plain result payload the solver writes
(``mesh.vertices`` + ``mesh.fields``), with no GPU, no VTK pipeline and no
optional imaging dependency:

* :func:`render_field_thumbnail` rasterises the node cloud of a finished run,
  coloured by one field at one time step, and encodes the result as a PNG by
  hand (``zlib`` + CRC-32). It replaces the 1x1 transparent pixel the endpoint
  used to return.
* :func:`build_gltf` writes a real glTF 2.0 asset (positions, triangle indices
  and per-vertex colours in an embedded binary buffer) instead of the 57-byte
  ``{"asset": ...}`` stub.

Turbo is the only colormap of the product (see ``frontend/DESIGN.md``); the
degree-5 polynomial below is the same approximation the WebGL material uses,
so a server-rendered thumbnail and the browser viewer agree on colour.
"""

from __future__ import annotations

import json
import struct
import zlib
from typing import Any

import numpy as np

# Node counts above this budget would produce a glTF whose base64 data URI is
# no longer something a JSON response should carry. Callers turn it into an
# honest 413 that points at the VTU export.
MAX_GLTF_VERTICES = 400_000
MAX_GLTF_TRIANGLES = 800_000

#: Default thumbnail size, in pixels.
THUMBNAIL_WIDTH = 320
THUMBNAIL_HEIGHT = 240

#: Background of the rendered thumbnail (the product's AMOLED black).
_BACKGROUND = (8, 10, 12)

# Turbo (Anton Mikhailov, Google AI Blog 2019), degree-5 polynomial fit --
# byte-for-byte the coefficients used by the frontend WebGL material.
_TURBO_R = (0.13572138, 4.61539260, -42.66032258, 132.13108234, -152.94239396, 59.28637943)
_TURBO_G = (0.09140261, 2.19418839, 4.84296658, -14.18503333, 4.27729857, 2.82956604)
_TURBO_B = (0.10667330, 12.64194608, -60.58204836, 110.36276771, -89.90310912, 27.34824973)


def turbo_rgb(t: Any) -> np.ndarray:
    """Map normalised values in ``[0, 1]`` onto Turbo RGB bytes.

    Args:
        t: Array-like of normalised scalars; values outside ``[0, 1]`` are
            clamped.

    Returns:
        ``uint8`` array of shape ``(..., 3)``.
    """
    x = np.clip(np.asarray(t, dtype=np.float64), 0.0, 1.0)
    powers = np.stack([np.ones_like(x), x, x**2, x**3, x**4, x**5], axis=-1)
    channels = [powers @ np.asarray(coeffs) for coeffs in (_TURBO_R, _TURBO_G, _TURBO_B)]
    rgb = np.clip(np.stack(channels, axis=-1), 0.0, 1.0)
    return np.rint(rgb * 255.0).astype(np.uint8)


# ---------------------------------------------------------------------------
# PNG encoding (no Pillow/matplotlib dependency in the API image)
# ---------------------------------------------------------------------------

def _png_chunk(tag: bytes, payload: bytes) -> bytes:
    """Frame one PNG chunk (length, tag, payload, CRC-32)."""
    return (
        struct.pack(">I", len(payload))
        + tag
        + payload
        + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
    )


def encode_png(pixels: np.ndarray) -> bytes:
    """Encode an ``(H, W, 3)`` ``uint8`` array as an 8-bit truecolour PNG.

    Args:
        pixels: Image rows, top row first.

    Returns:
        The complete PNG file bytes.

    Raises:
        ValueError: When the array is not an ``(H, W, 3)`` image.
    """
    if pixels.ndim != 3 or pixels.shape[2] != 3:
        raise ValueError("encode_png expects an (H, W, 3) RGB array")
    height, width = int(pixels.shape[0]), int(pixels.shape[1])
    rows = pixels.astype(np.uint8).tobytes()
    stride = width * 3
    # PNG scanlines are prefixed with a per-row filter byte (0 = none).
    raw = b"".join(
        b"\x00" + rows[y * stride : (y + 1) * stride] for y in range(height)
    )
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", header)
        + _png_chunk(b"IDAT", zlib.compress(raw, 6))
        + _png_chunk(b"IEND", b"")
    )


# ---------------------------------------------------------------------------
# Field extraction helpers
# ---------------------------------------------------------------------------

def step_values(steps: Any, step: int | None = None) -> list[float]:
    """Return one time step of a stored field array.

    Args:
        steps: Either a list of per-step arrays or a single flat array.
        step: Zero-based step index; ``None`` selects the last step, and a
            negative index counts from the end.

    Returns:
        The selected step's values, empty when the field holds nothing.
    """
    if not isinstance(steps, list) or not steps:
        return []
    if not isinstance(steps[0], list):
        return [float(v) for v in steps]
    index = len(steps) - 1 if step is None else step
    if index < 0:
        index += len(steps)
    index = max(0, min(index, len(steps) - 1))
    return [float(v) for v in steps[index]]


def field_extent(steps: Any, step: int | None = None) -> tuple[float, float]:
    """Return ``(min, max)`` of a stored field.

    Args:
        steps: The field as stored (list of per-step arrays, or a flat array).
        step: Restrict the extent to this step; ``None`` spans **every** step,
            which is what a colour legend for an animation needs.

    Returns:
        ``(min, max)``; ``(0.0, 0.0)`` when the field holds no finite value.
    """
    if step is not None:
        values = step_values(steps, step)
        arrays = [np.asarray(values, dtype=np.float64)] if values else []
    elif isinstance(steps, list) and steps and isinstance(steps[0], list):
        arrays = [np.asarray(s, dtype=np.float64) for s in steps if s]
    elif isinstance(steps, list) and steps:
        arrays = [np.asarray(steps, dtype=np.float64)]
    else:
        arrays = []

    finite = [a[np.isfinite(a)] for a in arrays]
    finite = [a for a in finite if a.size]
    if not finite:
        return 0.0, 0.0
    return float(min(a.min() for a in finite)), float(max(a.max() for a in finite))


# ---------------------------------------------------------------------------
# Thumbnail rendering
# ---------------------------------------------------------------------------

def _isometric_projection(points: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Project XYZ nodes onto an isometric view.

    Returns:
        ``(u, v, depth)`` with ``v`` pointing up and ``depth`` increasing away
        from the camera, so painter ordering is ``argsort(-depth)``.
    """
    x, y, z = points[:, 0], points[:, 1], points[:, 2]
    cos30, sin30 = np.cos(np.pi / 6), np.sin(np.pi / 6)
    return (x - y) * cos30, (x + y) * sin30 + z, x + y + z


def render_field_thumbnail(
    vertices: Any,
    values: Any = None,
    *,
    width: int = THUMBNAIL_WIDTH,
    height: int = THUMBNAIL_HEIGHT,
    value_range: tuple[float, float] | None = None,
) -> bytes:
    """Render the node cloud of a run, coloured by a field, as a PNG.

    The nodes are projected isometrically, splatted with a painter's ordering
    (far nodes first) and coloured with Turbo between ``value_range``. Without
    field values every node gets the mid colour, so the geometry is still
    shown rather than a blank image.

    Args:
        vertices: Flat ``[x0, y0, z0, x1, ...]`` node coordinates.
        values: One scalar per node, or ``None``.
        width: Image width in pixels.
        height: Image height in pixels.
        value_range: ``(min, max)`` used for normalisation; defaults to the
            extent of ``values``.

    Returns:
        PNG bytes.

    Raises:
        ValueError: When ``vertices`` holds no complete node.
    """
    coords = np.asarray(vertices, dtype=np.float64).ravel()
    node_count = coords.size // 3
    if node_count == 0:
        raise ValueError("The run has no nodes to render")
    points = coords[: node_count * 3].reshape(node_count, 3)
    points = points[np.isfinite(points).all(axis=1)]
    if points.shape[0] == 0:
        raise ValueError("The run has no finite node coordinates")

    scalars = np.asarray(values, dtype=np.float64).ravel() if values is not None else None
    if scalars is not None and scalars.size != coords.size // 3:
        scalars = None  # a field that does not match the mesh colours nothing
    if scalars is not None:
        scalars = scalars[: points.shape[0]]

    u, v, depth = _isometric_projection(points)
    margin = 8
    span_u = float(u.max() - u.min()) or 1.0
    span_v = float(v.max() - v.min()) or 1.0
    scale = min((width - 2 * margin) / span_u, (height - 2 * margin) / span_v)
    px = np.rint((u - u.min()) * scale + margin).astype(np.int64)
    # Image rows grow downwards, so the vertical axis is flipped.
    py = np.rint((height - margin) - (v - v.min()) * scale).astype(np.int64)
    np.clip(px, 0, width - 1, out=px)
    np.clip(py, 0, height - 1, out=py)

    if scalars is None or not np.isfinite(scalars).any():
        colors = np.tile(turbo_rgb([0.5]), (points.shape[0], 1))
    else:
        finite = scalars[np.isfinite(scalars)]
        lo, hi = value_range if value_range is not None else (
            float(finite.min()),
            float(finite.max()),
        )
        normalised = (
            np.full(scalars.shape, 0.5)
            if hi <= lo
            else np.nan_to_num((scalars - lo) / (hi - lo), nan=0.5)
        )
        colors = turbo_rgb(normalised)

    image: np.ndarray = np.empty((height, width, 3), dtype=np.uint8)
    image[:, :] = _BACKGROUND
    flat = image.reshape(-1, 3)

    # One splat per node, sized so a coarse mesh still covers the frame.
    radius = int(np.clip(round(np.sqrt(width * height / max(points.shape[0], 1)) / 2), 1, 5))
    order = np.argsort(-depth)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dx * dx + dy * dy > radius * radius:
                continue
            ys = np.clip(py + dy, 0, height - 1)
            xs = np.clip(px + dx, 0, width - 1)
            indices = (ys * width + xs)[order]
            flat[indices] = colors[order]
    return encode_png(image)


# ---------------------------------------------------------------------------
# glTF 2.0 export
# ---------------------------------------------------------------------------

def triangles_from_vtk_cells(cells: Any) -> np.ndarray:
    """Convert the stored VTK-style polygon stream into triangles.

    The solver writes ``[n, i0, ..., i(n-1), n, ...]``; polygons with more than
    three corners are fanned.

    Args:
        cells: The stored ``mesh.cells`` stream.

    Returns:
        ``(T, 3)`` ``uint32`` array, possibly empty.
    """
    stream = [int(v) for v in cells] if isinstance(cells, list) else []
    triangles: list[tuple[int, int, int]] = []
    cursor = 0
    while cursor < len(stream):
        size = stream[cursor]
        corners = stream[cursor + 1 : cursor + 1 + size]
        cursor += 1 + size
        if size < 3 or len(corners) < size:
            continue
        for k in range(1, size - 1):
            triangles.append((corners[0], corners[k], corners[k + 1]))
    if not triangles:
        return np.empty((0, 3), dtype=np.uint32)
    return np.asarray(triangles, dtype=np.uint32)


class GltfTooLargeError(ValueError):
    """Raised when a run's geometry exceeds the glTF response budget."""

    def __init__(self, vertices: int, triangles: int) -> None:
        super().__init__(
            f"This run has {vertices} nodes and {triangles} triangles, above the "
            f"glTF response budget of {MAX_GLTF_VERTICES} nodes and "
            f"{MAX_GLTF_TRIANGLES} triangles. Export it as VTU instead "
            "(GET /export/vtu), which streams the same geometry without "
            "embedding it in a JSON data URI."
        )
        self.vertices = vertices
        self.triangles = triangles


def build_gltf(
    vertices: Any,
    cells: Any = None,
    values: Any = None,
    *,
    value_range: tuple[float, float] | None = None,
    field_name: str = "",
) -> bytes:
    """Build a self-contained glTF 2.0 asset from a run's mesh.

    Positions, triangle indices and per-vertex colours go into a single binary
    buffer embedded as a base64 data URI, so the asset opens in any glTF
    viewer without a side-car ``.bin``. A run whose mesh carries no surface
    connectivity is exported as a point cloud (primitive mode 0) rather than
    as an empty scene.

    Args:
        vertices: Flat ``[x, y, z, ...]`` node coordinates.
        cells: VTK-style polygon stream, or ``None``.
        values: One scalar per node used for the vertex colours, or ``None``.
        value_range: ``(min, max)`` for the colour normalisation.
        field_name: Field the colours encode, recorded in ``asset.extras``.

    Returns:
        The glTF JSON document, UTF-8 encoded.

    Raises:
        ValueError: When the mesh has no node.
        GltfTooLargeError: When the geometry exceeds the response budget.
    """
    coords = np.asarray(vertices, dtype=np.float64).ravel()
    node_count = coords.size // 3
    if node_count == 0:
        raise ValueError("The run has no mesh geometry to export")
    positions = coords[: node_count * 3].reshape(node_count, 3).astype(np.float32)

    triangles = triangles_from_vtk_cells(cells)
    if triangles.size:
        triangles = triangles[(triangles < node_count).all(axis=1)]
    if node_count > MAX_GLTF_VERTICES or triangles.shape[0] > MAX_GLTF_TRIANGLES:
        raise GltfTooLargeError(node_count, int(triangles.shape[0]))

    scalars = np.asarray(values, dtype=np.float64).ravel() if values is not None else None
    if scalars is not None and scalars.size != node_count:
        scalars = None
    colors: np.ndarray | None = None
    if scalars is not None and np.isfinite(scalars).any():
        finite = scalars[np.isfinite(scalars)]
        lo, hi = value_range if value_range is not None else (
            float(finite.min()),
            float(finite.max()),
        )
        normalised = (
            np.full(scalars.shape, 0.5)
            if hi <= lo
            else np.nan_to_num((scalars - lo) / (hi - lo), nan=0.5)
        )
        rgb = turbo_rgb(normalised)
        colors = np.concatenate(
            [rgb, np.full((node_count, 1), 255, dtype=np.uint8)], axis=1
        )

    buffer = bytearray()
    views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []

    def _append(data: bytes, target: int | None = None) -> int:
        while len(buffer) % 4:
            buffer.append(0)
        view = {"buffer": 0, "byteOffset": len(buffer), "byteLength": len(data)}
        if target is not None:
            view["target"] = target
        views.append(view)
        buffer.extend(data)
        return len(views) - 1

    position_view = _append(positions.tobytes(), target=34962)
    accessors.append({
        "bufferView": position_view,
        "componentType": 5126,  # FLOAT
        "count": node_count,
        "type": "VEC3",
        "min": [float(v) for v in positions.min(axis=0)],
        "max": [float(v) for v in positions.max(axis=0)],
    })
    attributes: dict[str, int] = {"POSITION": 0}

    if colors is not None:
        color_view = _append(colors.tobytes(), target=34962)
        accessors.append({
            "bufferView": color_view,
            "componentType": 5121,  # UNSIGNED_BYTE
            "normalized": True,
            "count": node_count,
            "type": "VEC4",
        })
        attributes["COLOR_0"] = len(accessors) - 1

    primitive: dict[str, Any] = {"attributes": attributes, "material": 0}
    if triangles.shape[0]:
        index_view = _append(triangles.ravel().tobytes(), target=34963)
        accessors.append({
            "bufferView": index_view,
            "componentType": 5125,  # UNSIGNED_INT
            "count": int(triangles.size),
            "type": "SCALAR",
        })
        primitive["indices"] = len(accessors) - 1
    else:
        primitive["mode"] = 0  # POINTS

    from base64 import b64encode

    document: dict[str, Any] = {
        "asset": {
            "version": "2.0",
            "generator": "poro3d-backend",
            "extras": {"field": field_name} if field_name else {},
        },
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [primitive]}],
        "materials": [{
            "name": "field",
            "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 1.0},
            "doubleSided": True,
        }],
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{
            "byteLength": len(buffer),
            "uri": "data:application/octet-stream;base64,"
            + b64encode(bytes(buffer)).decode("ascii"),
        }],
    }
    return json.dumps(document, separators=(",", ":")).encode("utf-8")
