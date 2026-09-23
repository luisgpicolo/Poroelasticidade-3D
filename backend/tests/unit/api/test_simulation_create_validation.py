"""Request-validation contract for ``POST /api/v1/simulations/``.

Every configuration the solver adapters cannot execute must be refused at
request time (422) instead of being accepted with 201 and failing later inside
the Celery worker -- or, worse, surfacing as a 500.
"""

from __future__ import annotations

import asyncio

import pytest
from pydantic import ValidationError

from src.api.schemas.simulation import (
    DEFAULT_LOAD_MAGNITUDE,
    LOADED_FACE,
    MAX_MESH_CELLS,
    MAX_TIME_STEPS,
    BoundaryCondition,
    MaterialProperties,
    MeshConfig,
    SimulationCreate,
    TimeConfig,
    default_boundary_conditions,
    normalize_face,
)


def _material() -> MaterialProperties:
    return MaterialProperties(
        youngs_modulus=14.4e9,
        poisson_ratio=0.2,
        permeability=1.9e-13,
        biot_coefficient=0.79,
        porosity=0.19,
    )


def _traction(face: str = "bottom", value: float = -1e6) -> dict:
    return {"face": face, "field": "displacement", "bc_type": "neumann", "value": value}


def _payload(**overrides) -> dict:
    payload = {
        "name": "Validation sim",
        "material": _material(),
        "mesh": MeshConfig(dimensions=[1.0, 1.0, 1.0], divisions=[4, 4, 4]),
        "time": TimeConfig(total_time=3600.0, time_step=360.0),
        "boundary_conditions": [_traction()],
    }
    payload.update(overrides)
    return payload


class TestFaceNames:
    @pytest.mark.parametrize(
        ("alias", "canonical"),
        [
            ("bottom", "bottom"),
            ("BASE", "bottom"),
            ("z0", "bottom"),
            ("z_min", "bottom"),
            ("z_max", "top"),
            ("x_min", "x_min"),
            ("y_max", "y_max"),
        ],
    )
    def test_documented_names_are_normalised(self, alias: str, canonical: str) -> None:
        assert normalize_face(alias) == canonical
        assert (
            BoundaryCondition(
                face=alias, field="pressure", bc_type="neumann", value=0.0
            ).face
            == canonical
        )

    def test_unknown_face_is_rejected_with_the_valid_values(self) -> None:
        with pytest.raises(ValidationError) as excinfo:
            BoundaryCondition(
                face="north", field="pressure", bc_type="neumann", value=0.0
            )
        message = str(excinfo.value)
        assert "north" in message
        assert "bottom" in message and "x_min" in message


class TestTimeGrid:
    def test_time_step_larger_than_total_time_is_rejected(self) -> None:
        """Regression: this used to reach the domain model and answer 500."""
        with pytest.raises(ValidationError) as excinfo:
            TimeConfig(total_time=1.0, time_step=5.0)
        message = str(excinfo.value)
        assert "time_step" in message and "total_time" in message

    def test_equal_step_and_total_time_is_accepted(self) -> None:
        assert TimeConfig(total_time=5.0, time_step=5.0).time_step == 5.0

    def test_too_many_steps_is_rejected(self) -> None:
        with pytest.raises(ValidationError) as excinfo:
            TimeConfig(total_time=1.0, time_step=1.0 / (MAX_TIME_STEPS + 10))
        assert str(MAX_TIME_STEPS) in str(excinfo.value)


class TestMeshBudget:
    def test_mesh_above_the_cell_budget_is_rejected(self) -> None:
        with pytest.raises(ValidationError) as excinfo:
            MeshConfig(dimensions=[1.0, 1.0, 1.0], divisions=[1000, 1000, 1000])
        message = str(excinfo.value)
        assert str(MAX_MESH_CELLS) in message
        assert "divisions" in message

    def test_mesh_at_the_budget_is_accepted(self) -> None:
        mesh = MeshConfig(dimensions=[1.0, 1.0, 1.0], divisions=[100, 100, 10])
        assert mesh.divisions == [100, 100, 10]

    def test_zero_division_is_rejected(self) -> None:
        with pytest.raises(ValidationError):
            MeshConfig(dimensions=[1.0, 1.0, 1.0], divisions=[0, 4, 4])

    def test_non_positive_dimension_is_rejected(self) -> None:
        with pytest.raises(ValidationError):
            MeshConfig(dimensions=[1.0, 0.0, 1.0], divisions=[4, 4, 4])


class TestBoundaryConditionSet:
    def test_confined_consolidation_payload_is_accepted(self) -> None:
        payload = SimulationCreate(
            **_payload(
                boundary_conditions=[
                    _traction(),
                    {
                        "face": "z_min",
                        "field": "pressure",
                        "bc_type": "dirichlet",
                        "value": 0.0,
                    },
                    {"face": "top", "field": "pressure", "bc_type": "neumann", "value": 0.0},
                ]
            )
        )
        assert len(payload.boundary_conditions) == 3

    def test_missing_traction_is_rejected(self) -> None:
        with pytest.raises(ValidationError) as excinfo:
            SimulationCreate(
                **_payload(
                    boundary_conditions=[
                        {
                            "face": "bottom",
                            "field": "pressure",
                            "bc_type": "dirichlet",
                            "value": 0.0,
                        }
                    ]
                )
            )
        assert "exactly one Neumann" in str(excinfo.value)

    def test_empty_boundary_conditions_are_rejected(self) -> None:
        with pytest.raises(ValidationError):
            SimulationCreate(**_payload(boundary_conditions=[]))

    def test_two_tractions_are_rejected(self) -> None:
        with pytest.raises(ValidationError):
            SimulationCreate(
                **_payload(boundary_conditions=[_traction(), _traction(value=-2e6)])
            )

    def test_traction_on_an_unsupported_face_is_rejected(self) -> None:
        """Regression for the run that failed asynchronously with face 'z_max'."""
        with pytest.raises(ValidationError) as excinfo:
            SimulationCreate(**_payload(boundary_conditions=[_traction(face="z_max")]))
        message = str(excinfo.value)
        assert "bottom" in message and "top" in message

    def test_non_zero_pressure_dirichlet_is_rejected(self) -> None:
        with pytest.raises(ValidationError) as excinfo:
            SimulationCreate(
                **_payload(
                    boundary_conditions=[
                        _traction(),
                        {
                            "face": "bottom",
                            "field": "pressure",
                            "bc_type": "dirichlet",
                            "value": 1e5,
                        },
                    ]
                )
            )
        assert "zero-pressure drained base" in str(excinfo.value)

    def test_hydraulic_flux_loading_is_rejected(self) -> None:
        with pytest.raises(ValidationError) as excinfo:
            SimulationCreate(
                **_payload(
                    boundary_conditions=[
                        _traction(),
                        {
                            "face": "top",
                            "field": "pressure",
                            "bc_type": "neumann",
                            "value": -3.0,
                        },
                    ]
                )
            )
        assert "Hydraulic flux loading" in str(excinfo.value)


class TestAcceptedPayloadReachesTheSolver:
    def test_accepted_payload_passes_extract_loading_pressure(self) -> None:
        """The API contract and the solver adapter must agree."""
        from src.api.routers.simulations import _SimulationCRUD
        from src.simulation.adapters.analytical_solver import extract_loading_pressure

        payload = SimulationCreate(
            **_payload(
                boundary_conditions=[
                    _traction(face="z_min"),
                    {
                        "face": "z_min",
                        "field": "pressure",
                        "bc_type": "dirichlet",
                        "value": 0.0,
                    },
                ]
            )
        )

        class _Repo:
            async def save(self, simulation) -> None:
                self.simulation = simulation

        service = object.__new__(_SimulationCRUD)
        service._repo = _Repo()
        simulation = asyncio.run(service.create(payload))

        assert extract_loading_pressure(simulation.config) == pytest.approx(1e6)


class TestDefaultBoundaryConditions:
    """Omitting ``boundary_conditions`` must not break payloads that worked.

    Requiring the key was an undocumented breaking change: every client that
    created a simulation without boundary conditions started getting a 422
    'Field required'.
    """

    def test_omitting_the_key_applies_the_documented_defaults(self) -> None:
        payload = _payload()
        del payload["boundary_conditions"]

        created = SimulationCreate(**payload)

        assert [
            (bc.face, bc.field, bc.bc_type, bc.value)
            for bc in created.boundary_conditions
        ] == [
            (LOADED_FACE, "displacement", "neumann", -DEFAULT_LOAD_MAGNITUDE),
            (LOADED_FACE, "pressure", "dirichlet", 0.0),
        ]

    def test_the_defaults_are_a_set_the_solver_adapters_accept(self) -> None:
        """They must survive the same validation an explicit set goes through."""
        assert SimulationCreate(
            **_payload(boundary_conditions=default_boundary_conditions())
        ).boundary_conditions

    def test_each_request_gets_its_own_list(self) -> None:
        first = SimulationCreate(**{k: v for k, v in _payload().items() if k != "boundary_conditions"})
        second = SimulationCreate(**{k: v for k, v in _payload().items() if k != "boundary_conditions"})

        assert first.boundary_conditions is not second.boundary_conditions

    def test_an_explicit_empty_list_is_still_rejected(self) -> None:
        """An empty list states 'no loading at all', which is not a default."""
        with pytest.raises(ValidationError):
            SimulationCreate(**_payload(boundary_conditions=[]))

    def test_an_explicit_unsupported_set_is_still_a_422(self) -> None:
        with pytest.raises(ValidationError):
            SimulationCreate(**_payload(boundary_conditions=[_traction(face="z_max")]))

    def test_the_schema_documents_the_defaults(self) -> None:
        description = SimulationCreate.model_fields["boundary_conditions"].description
        assert description is not None
        assert "Omit the key" in description
        assert "drainage" in description.lower() or "drained" in description.lower()
