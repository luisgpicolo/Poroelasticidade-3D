"""Run the independent signed-field benchmark with real FEM when installed.

The dedicated scientific workflow makes missing FEM a failure, not a skip.
"""
import pytest

from tests.conftest import requires_fenicsx


@pytest.mark.fenicsx
@requires_fenicsx
@pytest.mark.parametrize("element", ["tet10", "hex27"])
def test_signed_fields_and_refinement(element):
    from solver.verify_consolidation import verify

    coarse = verify(element, 12, 100)
    fine = verify(element, 24, 400)
    for field in ("pressure", "displacement_z", "von_mises"):
        assert fine["relative_l2_errors"][field] < coarse["relative_l2_errors"][field]
