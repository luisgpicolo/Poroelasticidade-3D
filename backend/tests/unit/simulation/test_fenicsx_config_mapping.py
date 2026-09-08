"""Configuration mapping tests for the FEniCSx solver adapter."""

from __future__ import annotations

from src.simulation.adapters import fenicsx_solver
from src.simulation.domain.entities import BCField, BCType
from tests.conftest import make_boundary_condition, make_simulation_config


class _MaterialStub:
    def __init__(self, **kwargs) -> None:
        self.kwargs = kwargs


def _config_with_mechanical_load(**overrides):
    return make_simulation_config(
        boundary_conditions=[
            make_boundary_condition(
                bc_type=BCType.NEUMANN,
                field=BCField.DISPLACEMENT,
                region="bottom",
                value=1.0e6,
            )
        ],
        **overrides,
    )


def test_explicit_mesh_divisions_reach_biot_solver(monkeypatch) -> None:
    """API-supplied per-axis divisions take priority over legacy refinement."""
    monkeypatch.setattr(
        fenicsx_solver, "PoroelasticMaterial", _MaterialStub, raising=False
    )
    config = _config_with_mechanical_load(mesh_refinement=1, mesh_divisions=(4, 7, 11))

    params = fenicsx_solver._config_to_biot_params(config)

    assert params["mesh"]["n_elements"] == [4, 7, 11]


def test_legacy_refinement_remains_the_mesh_fallback(monkeypatch) -> None:
    monkeypatch.setattr(
        fenicsx_solver, "PoroelasticMaterial", _MaterialStub, raising=False
    )
    config = _config_with_mechanical_load(mesh_refinement=4)

    params = fenicsx_solver._config_to_biot_params(config)

    assert params["mesh"]["n_elements"] == fenicsx_solver._mesh_elements_from_refinement(4)
