"""Unit tests for the visualization rendering/export helpers.

These back the endpoints that used to answer with placeholders: a 1x1
transparent PNG for ``/thumbnail`` and a 57-byte ``{"asset": ...}`` stub for
``/export/gltf``.
"""

from __future__ import annotations

import json
import struct
import zlib
from base64 import b64decode

import numpy as np
import pytest

from src.api.rendering import (
    MAX_GLTF_VERTICES,
    GltfTooLargeError,
    build_gltf,
    encode_png,
    field_extent,
    render_field_thumbnail,
    step_values,
    triangles_from_vtk_cells,
    turbo_rgb,
)

# A unit cube: eight corners and two triangles of its bottom face.
CUBE_VERTICES = [
    0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0,
    0.0, 0.0, 1.0, 1.0, 0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 1.0, 1.0,
]
CUBE_CELLS = [3, 0, 1, 2, 3, 0, 2, 3]


def _png_size(png: bytes) -> tuple[int, int]:
    """Read (width, height) out of a PNG's IHDR chunk."""
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    width, height = struct.unpack(">II", png[16:24])
    return width, height


def _png_pixels(png: bytes, width: int, height: int) -> np.ndarray:
    """Decode an 8-bit truecolour PNG written with filter 0 on every row."""
    idat = b""
    cursor = 8
    while cursor < len(png):
        (length,) = struct.unpack(">I", png[cursor : cursor + 4])
        tag = png[cursor + 4 : cursor + 8]
        if tag == b"IDAT":
            idat += png[cursor + 8 : cursor + 8 + length]
        cursor += 12 + length
    raw = zlib.decompress(idat)
    stride = width * 3
    rows = [raw[y * (stride + 1) + 1 : (y + 1) * (stride + 1)] for y in range(height)]
    return np.frombuffer(b"".join(rows), dtype=np.uint8).reshape(height, width, 3)


class TestTurbo:
    def test_endpoints_are_the_turbo_extremes(self) -> None:
        low, high = turbo_rgb([0.0, 1.0])
        assert tuple(low) == (35, 23, 27)  # dark blue end of Turbo
        assert tuple(high) == (144, 13, 0)  # dark red end of Turbo

    def test_values_outside_the_unit_range_are_clamped(self) -> None:
        assert tuple(turbo_rgb([-5.0])[0]) == tuple(turbo_rgb([0.0])[0])
        assert tuple(turbo_rgb([5.0])[0]) == tuple(turbo_rgb([1.0])[0])


class TestPngEncoding:
    def test_round_trips_through_a_real_png(self) -> None:
        pixels = np.zeros((4, 6, 3), dtype=np.uint8)
        pixels[1, 2] = (200, 100, 50)

        png = encode_png(pixels)

        assert _png_size(png) == (6, 4)
        decoded = _png_pixels(png, 6, 4)
        assert np.array_equal(decoded, pixels)

    def test_rejects_a_non_rgb_array(self) -> None:
        with pytest.raises(ValueError, match="RGB"):
            encode_png(np.zeros((4, 4), dtype=np.uint8))


class TestFieldSelection:
    def test_step_values_default_to_the_last_step(self) -> None:
        assert step_values([[0.0, 0.0], [3.0, 4.0]]) == [3.0, 4.0]

    def test_step_values_accept_an_explicit_index(self) -> None:
        assert step_values([[0.0, 0.0], [3.0, 4.0]], 0) == [0.0, 0.0]

    def test_step_values_accept_a_flat_field(self) -> None:
        assert step_values([1.0, 2.0]) == [1.0, 2.0]

    def test_extent_spans_every_step(self) -> None:
        assert field_extent([[0.0, 0.0], [-2.0, 7.0]]) == (-2.0, 7.0)

    def test_extent_can_be_restricted_to_one_step(self) -> None:
        assert field_extent([[0.0, 0.0], [-2.0, 7.0]], 0) == (0.0, 0.0)

    def test_extent_of_an_empty_field_is_zero(self) -> None:
        assert field_extent([]) == (0.0, 0.0)


class TestThumbnail:
    def test_renders_a_real_image_with_field_colours(self) -> None:
        values = list(range(8))

        png = render_field_thumbnail(CUBE_VERTICES, values, width=64, height=48)

        assert _png_size(png) == (64, 48)
        pixels = _png_pixels(png, 64, 48)
        colours = {tuple(c) for c in pixels.reshape(-1, 3)}
        # A placeholder would be one flat colour; a field-coloured render is not.
        assert len(colours) > 3

    def test_renders_the_geometry_even_without_a_field(self) -> None:
        png = render_field_thumbnail(CUBE_VERTICES, None, width=48, height=48)

        pixels = _png_pixels(png, 48, 48)
        assert len({tuple(c) for c in pixels.reshape(-1, 3)}) == 2  # background + nodes

    def test_a_run_without_nodes_is_refused(self) -> None:
        with pytest.raises(ValueError, match="no nodes"):
            render_field_thumbnail([], None)


class TestGltf:
    def _document(self, **kwargs) -> dict:
        return json.loads(build_gltf(CUBE_VERTICES, CUBE_CELLS, **kwargs).decode())

    def test_carries_the_real_geometry(self) -> None:
        document = self._document(values=list(range(8)), field_name="pressure")

        assert document["asset"]["generator"] == "poro3d-backend"
        assert document["asset"]["extras"]["field"] == "pressure"
        position = document["accessors"][0]
        assert position["count"] == 8
        assert position["type"] == "VEC3"
        assert position["min"] == [0.0, 0.0, 0.0]
        assert position["max"] == [1.0, 1.0, 1.0]

        buffer = b64decode(document["buffers"][0]["uri"].split(",", 1)[1])
        view = document["bufferViews"][position["bufferView"]]
        points = np.frombuffer(
            buffer[view["byteOffset"] : view["byteOffset"] + view["byteLength"]],
            dtype=np.float32,
        ).reshape(-1, 3)
        assert np.allclose(points, np.asarray(CUBE_VERTICES).reshape(-1, 3))

    def test_triangles_are_indexed(self) -> None:
        document = self._document()
        primitive = document["meshes"][0]["primitives"][0]

        indices = document["accessors"][primitive["indices"]]
        assert indices["count"] == 6  # two triangles
        assert "mode" not in primitive  # default TRIANGLES

    def test_field_values_become_vertex_colours(self) -> None:
        document = self._document(values=list(range(8)))
        primitive = document["meshes"][0]["primitives"][0]

        colour = document["accessors"][primitive["attributes"]["COLOR_0"]]
        assert colour["type"] == "VEC4"
        assert colour["normalized"] is True
        assert colour["count"] == 8

    def test_a_mesh_without_cells_is_exported_as_points(self) -> None:
        document = json.loads(build_gltf(CUBE_VERTICES, []).decode())
        primitive = document["meshes"][0]["primitives"][0]

        assert primitive["mode"] == 0
        assert "indices" not in primitive

    def test_polygons_are_fanned_into_triangles(self) -> None:
        assert triangles_from_vtk_cells([4, 0, 1, 2, 3]).tolist() == [
            [0, 1, 2],
            [0, 2, 3],
        ]

    def test_truncated_cell_streams_are_ignored(self) -> None:
        assert triangles_from_vtk_cells([3, 0, 1]).shape == (0, 3)

    def test_a_run_without_geometry_is_refused(self) -> None:
        with pytest.raises(ValueError, match="no mesh geometry"):
            build_gltf([], [])

    def test_an_oversized_mesh_is_refused_with_an_actionable_message(
        self, monkeypatch
    ) -> None:
        monkeypatch.setattr("src.api.rendering.MAX_GLTF_VERTICES", 2)

        with pytest.raises(GltfTooLargeError) as excinfo:
            build_gltf(CUBE_VERTICES, CUBE_CELLS)

        assert "export/vtu" in str(excinfo.value).lower()
        assert excinfo.value.vertices == 8
        assert MAX_GLTF_VERTICES > 0  # the shipped budget is a positive bound
