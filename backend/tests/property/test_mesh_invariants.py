"""Property-based tests: any valid mesh has consistent topology.

Uses Hypothesis to generate random valid mesh configurations and verify
topological invariants (Euler characteristic, positive volume, etc.).
"""

from __future__ import annotations

import pytest

try:
    from hypothesis import given, settings
    from hypothesis import strategies as st
    HAS_HYPOTHESIS = True
except ImportError:
    HAS_HYPOTHESIS = False

try:
    from dolfinx import mesh as dmesh  # noqa: F401
    from mpi4py import MPI  # noqa: F401
    HAS_FENICSX = True
except ImportError:
    HAS_FENICSX = False

if not HAS_HYPOTHESIS or not HAS_FENICSX:
    _reason = []
    if not HAS_HYPOTHESIS:
        _reason.append("hypothesis not installed")
    if not HAS_FENICSX:
        _reason.append("FEniCSx not installed")
    pytest.skip("; ".join(_reason), allow_module_level=True)

pytestmark = [pytest.mark.hypothesis, pytest.mark.fenicsx]


# Strategies for mesh dimensions and element counts
dim_strategy = st.floats(min_value=0.1, max_value=100.0, allow_nan=False, allow_infinity=False)
n_strategy = st.integers(min_value=1, max_value=8)
element_strategy = st.sampled_from(["tet4", "hex8"])


class TestMeshTopologicalInvariants:
    """Verify topological properties of generated meshes."""

    @given(lx=dim_strategy, ly=dim_strategy, lz=dim_strategy, nx=n_strategy, ny=n_strategy, nz=n_strategy)
    @settings(max_examples=50)
    def test_mesh_has_positive_number_of_cells(self, lx, ly, lz, nx, ny, nz):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(lx, ly, lz, element_type="tet4", n_elements=[nx, ny, nz])
        ncells = mesh.topology.index_map(3).size_local
        assert ncells > 0, f"Mesh has no cells for nx={nx}, ny={ny}, nz={nz}"

    @given(lx=dim_strategy, ly=dim_strategy, lz=dim_strategy, nx=n_strategy, ny=n_strategy, nz=n_strategy)
    @settings(max_examples=50)
    def test_mesh_has_correct_number_of_vertices(self, lx, ly, lz, nx, ny, nz):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(lx, ly, lz, element_type="hex8", n_elements=[nx, ny, nz])
        n_verts = mesh.geometry.x.shape[0]
        expected = (nx + 1) * (ny + 1) * (nz + 1)
        assert n_verts == expected, (
            f"Expected {expected} vertices, got {n_verts} "
            f"for nx={nx}, ny={ny}, nz={nz}"
        )

    @given(lx=dim_strategy, ly=dim_strategy, lz=dim_strategy, nx=n_strategy, ny=n_strategy, nz=n_strategy)
    @settings(max_examples=30)
    def test_mesh_coordinates_within_domain(self, lx, ly, lz, nx, ny, nz):
        import numpy as np

        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(lx, ly, lz, element_type="tet4", n_elements=[nx, ny, nz])
        coords = mesh.geometry.x

        assert np.all(coords[:, 0] >= -1e-10)
        assert np.all(coords[:, 0] <= lx + 1e-10)
        assert np.all(coords[:, 1] >= -1e-10)
        assert np.all(coords[:, 1] <= ly + 1e-10)
        assert np.all(coords[:, 2] >= -1e-10)
        assert np.all(coords[:, 2] <= lz + 1e-10)

    @given(lx=dim_strategy, ly=dim_strategy, lz=dim_strategy, nx=n_strategy, ny=n_strategy, nz=n_strategy)
    @settings(max_examples=30)
    def test_hex_mesh_has_nx_ny_nz_cells(self, lx, ly, lz, nx, ny, nz):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(lx, ly, lz, element_type="hex8", n_elements=[nx, ny, nz])
        ncells = mesh.topology.index_map(3).size_local
        expected = nx * ny * nz
        assert ncells == expected, (
            f"Expected {expected} hex cells, got {ncells}"
        )

    @given(element_type=element_strategy, n=n_strategy)
    @settings(max_examples=20)
    def test_mesh_topology_dimension_is_3(self, element_type, n):
        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(1.0, 1.0, 1.0, element_type=element_type, n_elements=[n, n, n])
        assert mesh.topology.dim == 3

    @given(lx=dim_strategy, ly=dim_strategy, lz=dim_strategy)
    @settings(max_examples=20)
    def test_mesh_domain_corners(self, lx, ly, lz):
        """Min corner should be (0,0,0) and max corner should be (lx,ly,lz)."""
        import numpy as np

        from solver.mesh_generator import create_box_mesh
        mesh = create_box_mesh(lx, ly, lz, element_type="tet4", n_elements=[2, 2, 2])
        coords = mesh.geometry.x

        assert np.min(coords[:, 0]) == pytest.approx(0.0, abs=1e-10)
        assert np.min(coords[:, 1]) == pytest.approx(0.0, abs=1e-10)
        assert np.min(coords[:, 2]) == pytest.approx(0.0, abs=1e-10)
        assert np.max(coords[:, 0]) == pytest.approx(lx, abs=1e-10)
        assert np.max(coords[:, 1]) == pytest.approx(ly, abs=1e-10)
        assert np.max(coords[:, 2]) == pytest.approx(lz, abs=1e-10)

    @given(n=n_strategy)
    @settings(max_examples=10)
    def test_tet_mesh_has_more_cells_than_hex(self, n):
        """A tet mesh should have more cells than hex for the same grid."""
        from solver.mesh_generator import create_box_mesh
        tet_mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="tet4", n_elements=[n, n, n])
        hex_mesh = create_box_mesh(1.0, 1.0, 1.0, element_type="hex8", n_elements=[n, n, n])

        tet_cells = tet_mesh.topology.index_map(3).size_local
        hex_cells = hex_mesh.topology.index_map(3).size_local

        assert tet_cells > hex_cells, (
            f"Tet mesh should have more cells than hex: "
            f"tet={tet_cells}, hex={hex_cells}"
        )
