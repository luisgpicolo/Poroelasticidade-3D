"""Unit tests for boundary condition application logic."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from src.simulation.domain.entities import (
    BCField,
    BCType,
    BoundaryCondition,
)
from tests.conftest import make_boundary_condition


class TestBoundaryConditionCreation:
    """Test creation and validation of BoundaryCondition objects."""

    def test_dirichlet_displacement(self):
        bc = make_boundary_condition()
        assert bc.bc_type == BCType.DIRICHLET
        assert bc.field == BCField.DISPLACEMENT
        assert bc.region == "bottom"
        assert bc.value == 0.0

    def test_neumann_pressure(self):
        bc = make_boundary_condition(
            bc_type=BCType.NEUMANN,
            field=BCField.PRESSURE,
            region="top",
            value=-1e6,
        )
        assert bc.bc_type == BCType.NEUMANN
        assert bc.field == BCField.PRESSURE
        assert bc.value == -1e6

    def test_dirichlet_pressure_zero_drainage(self):
        bc = make_boundary_condition(
            field=BCField.PRESSURE,
            region="bottom",
            value=0.0,
        )
        assert bc.field == BCField.PRESSURE
        assert bc.value == 0.0

    def test_nonzero_dirichlet_displacement(self):
        bc = make_boundary_condition(value=0.01)
        assert bc.value == 0.01

    def test_all_standard_regions(self):
        for region in ["top", "bottom", "left", "right", "front", "back"]:
            bc = make_boundary_condition(region=region)
            assert bc.region == region


class TestBCTypeEnum:
    """Test the BCType enumeration."""

    def test_dirichlet_value(self):
        assert BCType.DIRICHLET == "DIRICHLET"

    def test_neumann_value(self):
        assert BCType.NEUMANN == "NEUMANN"

    def test_all_types_are_strings(self):
        for bc_type in BCType:
            assert isinstance(bc_type, str)


class TestBCFieldEnum:
    """Test the BCField enumeration."""

    def test_displacement_value(self):
        assert BCField.DISPLACEMENT == "DISPLACEMENT"

    def test_pressure_value(self):
        assert BCField.PRESSURE == "PRESSURE"


class TestBoundaryConditionCombinations:
    """Test valid combinations of BC type and field."""

    @pytest.mark.parametrize(
        "bc_type,field",
        [
            (BCType.DIRICHLET, BCField.DISPLACEMENT),
            (BCType.DIRICHLET, BCField.PRESSURE),
            (BCType.NEUMANN, BCField.DISPLACEMENT),
            (BCType.NEUMANN, BCField.PRESSURE),
        ],
    )
    def test_all_type_field_combinations_valid(self, bc_type, field):
        bc = make_boundary_condition(bc_type=bc_type, field=field, value=1.0)
        assert bc.bc_type == bc_type
        assert bc.field == field

    def test_multiple_bcs_on_different_regions(self):
        bcs = [
            make_boundary_condition(region="bottom", value=0.0),
            make_boundary_condition(region="top", value=0.0, field=BCField.PRESSURE),
            make_boundary_condition(
                region="left",
                bc_type=BCType.NEUMANN,
                field=BCField.DISPLACEMENT,
                value=-1e6,
            ),
        ]
        assert len(bcs) == 3
        regions = {bc.region for bc in bcs}
        assert regions == {"bottom", "top", "left"}

    def test_bc_with_large_traction_value(self):
        """Neumann BC for traction can have large values."""
        bc = make_boundary_condition(
            bc_type=BCType.NEUMANN,
            field=BCField.DISPLACEMENT,
            value=-10e6,
        )
        assert bc.value == -10e6
