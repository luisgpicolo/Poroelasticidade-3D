"""Port interfaces (driven/driving) for the Simulation bounded context.

Ports define the contracts that adapters must implement. They decouple
the domain and application layers from infrastructure concerns such as
the FEM solver, object storage, and persistence.
"""

from __future__ import annotations

import abc
import uuid
from collections.abc import AsyncIterator
from typing import Any

from src.simulation.domain.entities import (
    Simulation,
    SimulationConfig,
    SimulationStatus,
)
from src.simulation.domain.value_objects import TimeStep


class SolverPort(abc.ABC):
    """Port for the poroelastic FEM solver.

    The solver is responsible for mesh generation, assembly of the
    coupled Biot system, and time-stepping through the transient problem.
    """

    @abc.abstractmethod
    def solve(self, config: SimulationConfig) -> AsyncIterator[TimeStep]:
        """Execute the transient poroelastic simulation.

        Yields a TimeStep value object after each converged time step,
        allowing the caller to track progress and persist intermediate results.

        Args:
            config: Full simulation configuration (geometry, material, BCs, time params).

        Yields:
            TimeStep for each completed step.

        Raises:
            RuntimeError: If the solver fails to converge or encounters a fatal error.
        """

    @abc.abstractmethod
    async def validate_mesh(self, config: SimulationConfig) -> bool:
        """Check whether a valid mesh can be generated for the given configuration.

        Performs a dry-run mesh generation to verify geometry, well placement,
        and refinement settings are feasible before committing to a full solve.

        Args:
            config: Simulation configuration to validate.

        Returns:
            True if the mesh can be generated, False otherwise.
        """


class MeshRepositoryPort(abc.ABC):
    """Port for storing and retrieving computational meshes.

    Meshes are serialized as binary blobs (e.g., XDMF/HDF5) and stored
    in object storage keyed by simulation ID.
    """

    @abc.abstractmethod
    async def store(self, mesh_data: bytes, simulation_id: uuid.UUID) -> None:
        """Persist a serialized mesh for a simulation.

        Args:
            mesh_data: Binary-encoded mesh (XDMF, HDF5, or Gmsh format).
            simulation_id: UUID of the owning simulation.
        """

    @abc.abstractmethod
    async def load(self, simulation_id: uuid.UUID) -> bytes:
        """Retrieve the stored mesh for a simulation.

        Args:
            simulation_id: UUID of the simulation.

        Returns:
            Binary mesh data.

        Raises:
            FileNotFoundError: If no mesh exists for the given simulation.
        """

    @abc.abstractmethod
    async def delete(self, simulation_id: uuid.UUID) -> None:
        """Remove the mesh associated with a simulation.

        Args:
            simulation_id: UUID of the simulation.
        """


class ResultsStoragePort(abc.ABC):
    """Port for storing and retrieving per-step simulation results.

    Results include displacement and pressure fields at each time step,
    stored as serializable arrays or binary blobs.
    """

    @abc.abstractmethod
    async def save_step(
        self,
        simulation_id: uuid.UUID,
        step: TimeStep,
        displacement: Any,
        pressure: Any,
    ) -> None:
        """Persist the displacement and pressure fields for a single time step.

        Args:
            simulation_id: UUID of the simulation.
            step: TimeStep metadata for this result.
            displacement: Displacement field data (numpy array or serialized).
            pressure: Pressure field data (numpy array or serialized).
        """

    @abc.abstractmethod
    async def get_results(self, simulation_id: uuid.UUID) -> list[dict[str, Any]]:
        """Retrieve all stored results for a simulation.

        Args:
            simulation_id: UUID of the simulation.

        Returns:
            List of result dictionaries, one per time step.
        """

    @abc.abstractmethod
    async def get_step(
        self, simulation_id: uuid.UUID, step_index: int
    ) -> dict[str, Any]:
        """Retrieve results for a specific time step.

        Args:
            simulation_id: UUID of the simulation.
            step_index: Zero-based time step index.

        Returns:
            Dictionary with displacement, pressure, and step metadata.

        Raises:
            KeyError: If the step does not exist.
        """


class SimulationRepositoryPort(abc.ABC):
    """Port for persisting Simulation aggregates.

    Abstracts the data store (SQL, document DB, etc.) used to
    persist simulation metadata and configuration.
    """

    @abc.abstractmethod
    async def save(self, simulation: Simulation) -> None:
        """Create or replace a simulation record.

        Args:
            simulation: The Simulation aggregate to persist.
        """

    @abc.abstractmethod
    async def get(self, simulation_id: uuid.UUID) -> Simulation | None:
        """Retrieve a simulation by its ID.

        Args:
            simulation_id: UUID of the simulation.

        Returns:
            The Simulation aggregate, or None if not found.
        """

    @abc.abstractmethod
    async def list_all(self) -> list[Simulation]:
        """List all persisted simulations.

        Returns:
            List of all Simulation aggregates, ordered by creation date descending.
        """

    @abc.abstractmethod
    async def update_status(
        self, simulation_id: uuid.UUID, status: SimulationStatus
    ) -> None:
        """Update only the status field of a simulation.

        Args:
            simulation_id: UUID of the simulation.
            status: New status to set.
        """
