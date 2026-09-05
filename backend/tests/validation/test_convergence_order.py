"""Joint space/time refinement; this is not an isolated spatial-order claim."""
import numpy as np
import pytest

from tests.conftest import requires_fenicsx


@pytest.mark.fenicsx
@requires_fenicsx
@pytest.mark.parametrize("element", ["tet10", "hex27"])
def test_joint_refinement_order(element):
    from solver.verify_consolidation import verify
    reports = [verify(element, n, steps) for n, steps in [(6, 25), (12, 100), (24, 400)]]
    for field in ("pressure", "displacement_z", "von_mises"):
        errors = [r["relative_l2_errors"][field] for r in reports]
        order = np.polyfit(np.log([1/6, 1/12, 1/24]), np.log(errors), 1)[0]
        assert 1.5 < order < 2.5, (element, field, order, errors)
