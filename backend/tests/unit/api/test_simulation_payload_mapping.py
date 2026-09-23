"""Contract tests for the public simulation-create payload."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from src.api.routers.simulations import _SimulationCRUD
from src.api.schemas.simulation import (
    BoundaryCondition,
    MaterialProperties,
    MeshConfig,
    SimulationCreate,
    TimeConfig,
)


class _RecordingRepository:
    """Minimal repository double: creation only needs ``save``."""

    async def save(self, simulation) -> None:
        self.simulation = simulation


@pytest.mark.asyncio
async def test_create_preserves_the_public_simulation_configuration() -> None:
    """The API contract must reach the domain model without silent defaults."""
    payload = SimulationCreate(
        name="Contract mapping",
        material=MaterialProperties(
            youngs_modulus=3.2e9,
            poisson_ratio=0.25,
            permeability=2.5e-13,
            biot_coefficient=0.7,
            porosity=0.21,
        ),
        mesh=MeshConfig(dimensions=[11.0, 22.0, 33.0], divisions=[4, 5, 6]),
        time=TimeConfig(total_time=50.0, time_step=2.0),
        boundary_conditions=[
            BoundaryCondition(
                face="bottom", field="displacement", bc_type="neumann", value=-1e6
            ),
            BoundaryCondition(
                face="z_min", field="pressure", bc_type="dirichlet", value=0.0
            ),
        ],
    )
    repository = _RecordingRepository()
    service = object.__new__(_SimulationCRUD)
    service._repo = repository

    simulation = await service.create(payload)

    assert simulation.config.material.E == pytest.approx(3.2e9)
    assert simulation.config.geometry.length == pytest.approx(11.0)
    assert simulation.config.geometry.width == pytest.approx(22.0)
    assert simulation.config.geometry.height == pytest.approx(33.0)
    assert simulation.config.mesh_divisions == (4, 5, 6)
    assert simulation.config.dt == pytest.approx(2.0)
    assert simulation.config.t_end == pytest.approx(50.0)
    assert len(simulation.config.boundary_conditions) == 2
    # Face names are normalised to the vocabulary the solver adapters match on
    # ('z_min' is an alias of 'bottom'), so the mapping no longer produces a
    # configuration the solver rejects at run time.
    assert [bc.region for bc in simulation.config.boundary_conditions] == [
        "bottom",
        "bottom",
    ]


@pytest.mark.parametrize(
    ("field", "bc_type", "value"),
    [
        ("temperature", "dirichlet", 0.0),
        ("pressure", "robin", 0.0),
        ("displacement", "dirichlet", [0.0, 0.0, 0.0]),
    ],
)
def test_create_payload_rejects_boundary_conditions_not_supported_by_domain(
    field: str, bc_type: str, value: float | list[float]
) -> None:
    """Unsupported BCs must return request validation, never a 500 from mapping."""
    with pytest.raises(ValidationError):
        BoundaryCondition(face="z_min", field=field, bc_type=bc_type, value=value)


@pytest.mark.asyncio
async def test_default_boundary_conditions_are_runnable_by_the_solver_adapters() -> None:
    """A create payload without ``boundary_conditions`` must still be solvable.

    The defaults are only honest if the adapter that reads them at run time
    accepts them, so this maps the payload to the domain exactly as the route
    does and hands the result to ``extract_loading_pressure``.
    """
    from src.api.schemas.simulation import DEFAULT_LOAD_MAGNITUDE
    from src.simulation.adapters.analytical_solver import extract_loading_pressure

    payload = SimulationCreate(
        name="Defaulted boundary conditions",
        material=MaterialProperties(
            youngs_modulus=14.4e9,
            poisson_ratio=0.2,
            permeability=1.9e-13,
            biot_coefficient=0.79,
            porosity=0.19,
        ),
        mesh=MeshConfig(dimensions=[1.0, 1.0, 10.0], divisions=[4, 4, 8]),
        time=TimeConfig(total_time=3600.0, time_step=360.0),
    )
    repository = _RecordingRepository()
    service = object.__new__(_SimulationCRUD)
    service._repo = repository

    simulation = await service.create(payload)

    assert extract_loading_pressure(simulation.config) == pytest.approx(
        DEFAULT_LOAD_MAGNITUDE
    )
