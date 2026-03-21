"""Application services for the Simulation bounded context.

Orchestrates domain logic, port interactions, and domain event emission.
The SimulationService is the primary entry point for all use cases
related to simulation lifecycle management.
"""

from __future__ import annotations

import logging
import time
import uuid
from typing import Any

from backend.src.simulation.domain.entities import (
    Simulation,
    SimulationStatus,
)
from backend.src.simulation.domain.events import (
    MeshGenerated,
    SimulationCompleted,
    SimulationCreated,
    SimulationFailed,
    TimeStepCompleted,
)
from backend.src.simulation.domain.ports import (
    MeshRepositoryPort,
    ResultsStoragePort,
    SimulationRepositoryPort,
    SolverPort,
)
from backend.src.simulation.application.commands import (
    CancelSimulationCommand,
    CreateSimulationCommand,
    RunSimulationCommand,
)
from backend.src.simulation.application.queries import (
    GetSimulationQuery,
    GetSimulationResultsQuery,
    ListSimulationsQuery,
)

logger = logging.getLogger(__name__)


class SimulationService:
    """Orchestrates simulation lifecycle operations.

    This service coordinates between the domain model, the FEM solver,
    mesh/results storage, and the simulation repository. It is the
    single entry point for all simulation-related use cases.

    Args:
        solver: FEM solver adapter (FEniCSx).
        mesh_repository: Object storage for computational meshes.
        results_storage: Object storage for per-step results.
        simulation_repository: Persistence for Simulation aggregates.
    """

    def __init__(
        self,
        solver: SolverPort,
        mesh_repository: MeshRepositoryPort,
        results_storage: ResultsStoragePort,
        simulation_repository: SimulationRepositoryPort,
    ) -> None:
        self._solver = solver
        self._mesh_repo = mesh_repository
        self._results_storage = results_storage
        self._sim_repo = simulation_repository
        self._cancelled: set[uuid.UUID] = set()

    async def create_simulation(
        self, command: CreateSimulationCommand
    ) -> Simulation:
        """Create a new simulation and persist it.

        Args:
            command: Command containing the simulation name and configuration.

        Returns:
            The newly created Simulation aggregate.
        """
        simulation = Simulation(
            name=command.name,
            config=command.config,
        )
        await self._sim_repo.save(simulation)

        event = SimulationCreated(simulation_id=simulation.id)
        logger.info("Simulation created: %s (%s)", simulation.name, event.simulation_id)

        return simulation

    async def run_simulation(self, command: RunSimulationCommand) -> None:
        """Execute a simulation: generate mesh, solve, and store results.

        This is typically invoked as a background task (Celery). It drives
        the full simulation lifecycle from PENDING through COMPLETED or FAILED.

        Args:
            command: Command containing the simulation ID to run.

        Raises:
            ValueError: If the simulation does not exist or is not in PENDING status.
        """
        simulation = await self._sim_repo.get(command.simulation_id)
        if simulation is None:
            raise ValueError(f"Simulation {command.simulation_id} not found")

        if simulation.status != SimulationStatus.PENDING:
            raise ValueError(
                f"Simulation {command.simulation_id} is in status {simulation.status}, "
                f"expected {SimulationStatus.PENDING}"
            )

        # Phase 1: Mesh generation
        simulation.mark_meshing()
        await self._sim_repo.save(simulation)

        try:
            mesh_valid = await self._solver.validate_mesh(simulation.config)
            if not mesh_valid:
                raise RuntimeError("Mesh validation failed for the given configuration")

            logger.info("Mesh generated for simulation %s", simulation.id)

            # Phase 2: Transient solve
            total_steps = int(simulation.config.t_end / simulation.config.dt)
            simulation.mark_running(total_steps=total_steps)
            await self._sim_repo.save(simulation)

            wall_start = time.monotonic()

            async for step in self._solver.solve(simulation.config):
                # Check for cancellation
                if simulation.id in self._cancelled:
                    simulation.mark_cancelled()
                    await self._sim_repo.save(simulation)
                    self._cancelled.discard(simulation.id)
                    logger.info("Simulation %s cancelled at step %d", simulation.id, step.index)
                    return

                # Persist step results
                await self._results_storage.save_step(
                    simulation_id=simulation.id,
                    step=step,
                    displacement=None,  # Populated by solver adapter
                    pressure=None,
                )

                # Update progress
                simulation.advance_step(step.index + 1)
                await self._sim_repo.save(simulation)

                logger.debug(
                    "Step %d/%d completed (t=%.4f s, residual=%.2e)",
                    step.index + 1,
                    total_steps,
                    step.time,
                    step.residual,
                )

            elapsed = time.monotonic() - wall_start
            simulation.mark_completed()
            await self._sim_repo.save(simulation)

            event = SimulationCompleted(
                simulation_id=simulation.id,
                total_steps=total_steps,
                elapsed_seconds=elapsed,
            )
            logger.info(
                "Simulation %s completed: %d steps in %.1f s",
                simulation.id,
                event.total_steps,
                event.elapsed_seconds,
            )

        except Exception as exc:
            simulation.mark_failed()
            await self._sim_repo.save(simulation)

            event = SimulationFailed(
                simulation_id=simulation.id,
                error_message=str(exc),
            )
            logger.error("Simulation %s failed: %s", simulation.id, exc)
            raise

    async def cancel_simulation(self, command: CancelSimulationCommand) -> None:
        """Request cancellation of a running or pending simulation.

        Cancellation is cooperative: the solver loop checks for cancellation
        at each time step boundary.

        Args:
            command: Command containing the simulation ID to cancel.
        """
        simulation = await self._sim_repo.get(command.simulation_id)
        if simulation is None:
            raise ValueError(f"Simulation {command.simulation_id} not found")

        if simulation.status in (SimulationStatus.PENDING, SimulationStatus.MESHING):
            simulation.mark_cancelled()
            await self._sim_repo.save(simulation)
            logger.info("Simulation %s cancelled (was %s)", simulation.id, simulation.status)
        elif simulation.status == SimulationStatus.RUNNING:
            self._cancelled.add(simulation.id)
            logger.info("Cancellation requested for running simulation %s", simulation.id)
        else:
            logger.warning(
                "Cannot cancel simulation %s in status %s",
                simulation.id,
                simulation.status,
            )

    async def get_status(self, query: GetSimulationQuery) -> Simulation | None:
        """Retrieve the current state of a simulation.

        Args:
            query: Query containing the simulation ID.

        Returns:
            The Simulation aggregate, or None if not found.
        """
        return await self._sim_repo.get(query.simulation_id)

    async def list_simulations(
        self, query: ListSimulationsQuery
    ) -> list[Simulation]:
        """List all simulations, optionally filtered by status.

        Args:
            query: Query with optional status filter and pagination.

        Returns:
            List of Simulation aggregates matching the criteria.
        """
        all_sims = await self._sim_repo.list_all()

        if query.status is not None:
            all_sims = [s for s in all_sims if s.status == query.status]

        return all_sims[query.offset : query.offset + query.limit]

    async def get_results(
        self, query: GetSimulationResultsQuery
    ) -> list[dict[str, Any]] | dict[str, Any]:
        """Retrieve simulation results.

        Args:
            query: Query with simulation ID and optional step index.

        Returns:
            Either a single step result dict or a list of all step results.

        Raises:
            ValueError: If the simulation does not exist.
        """
        simulation = await self._sim_repo.get(query.simulation_id)
        if simulation is None:
            raise ValueError(f"Simulation {query.simulation_id} not found")

        if query.step_index is not None:
            return await self._results_storage.get_step(
                query.simulation_id, query.step_index
            )

        return await self._results_storage.get_results(query.simulation_id)
