"""Unit tests for mesh generation for all element types."""

from __future__ import annotations

import pytest

from tests.conftest import requires_fenicsx


@pytest.mark.fenicsx
@requires_fenicsx
class TestMeshGenerator:
    """Test the mesh_generator.create_box_mesh function."""

    def test_create_tet4_mesh(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="tet4", n_elements=[4, 4, 4])
        assert mesh is not None
        assert mesh.topology.dim == 3

    def test_create_tet10_mesh(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="tet10", n_elements=[2, 2, 2])
        assert mesh is not None
        assert mesh.topology.dim == 3

    def test_create_hex8_mesh(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="hex8", n_elements=[4, 4, 4])
        assert mesh is not None
        assert mesh.topology.dim == 3

    def test_create_hex27_mesh(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="hex27", n_elements=[2, 2, 2])
        assert mesh is not None
        assert mesh.topology.dim == 3

    def test_invalid_element_type_raises(self):
        from solver.mesh_generator import create_box_mesh
        with pytest.raises(ValueError, match="Unknown element type"):
            create_box_mesh(1.0, 1.0, 1.0, element_type="wedge6")

    def test_default_n_elements(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0)
        assert mesh is not None
        # Default is [4,4,4] = 64 hex cells or more tets

    def test_mesh_dimensions(self):
        import numpy as np

        from solver.mesh_generator import create_box_mesh
        lx, ly, lz = 2.0, 3.0, 5.0
        mesh = create_box_mesh(lx, ly, lz, element_type="tet4", n_elements=[2, 2, 2])
        coords = mesh.geometry.x
        assert np.max(coords[:, 0]) == pytest.approx(lx, abs=1e-10)
        assert np.max(coords[:, 1]) == pytest.approx(ly, abs=1e-10)
        assert np.max(coords[:, 2]) == pytest.approx(lz, abs=1e-10)
        assert np.min(coords[:, 0]) == pytest.approx(0.0, abs=1e-10)
        assert np.min(coords[:, 1]) == pytest.approx(0.0, abs=1e-10)
        assert np.min(coords[:, 2]) == pytest.approx(0.0, abs=1e-10)

    def test_element_type_case_insensitive(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="TET4", n_elements=[2, 2, 2])
        assert mesh is not None

    def test_element_type_whitespace_stripped(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type=" tet4 ", n_elements=[2, 2, 2])
        assert mesh is not None

    def test_node_count_tet4(self):
        """A 2x2x2 hex grid yields (2+1)^3 = 27 nodes, each hex split into tets."""
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="tet4", n_elements=[2, 2, 2])
        n_nodes = mesh.geometry.x.shape[0]
        assert n_nodes == 27  # 3x3x3 grid

    def test_node_count_hex8(self):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="hex8", n_elements=[2, 2, 2])
        n_nodes = mesh.geometry.x.shape[0]
        assert n_nodes == 27  # 3x3x3 grid

    @pytest.mark.parametrize("element_type", ["tet4", "tet10", "hex8", "hex27"])
    def test_mesh_has_cells(self, element_type):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type=element_type, n_elements=[2, 2, 2])
        ncells = mesh.topology.index_map(3).size_local
        assert ncells > 0, f"No cells created for {element_type}"
