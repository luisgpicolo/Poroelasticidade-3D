"""Application services for the Simulation bounded context.

Orchestrates domain logic, port interactions, and domain event emission.
The SimulationService is the primary entry point for all use cases
related to simulation lifecycle management.

Integrates with the Event Store for event persistence and the Event Bus
for async event dispatching.
"""

from __future__ import annotations

import logging
import time
import uuid
from typing import Any

from src.shared.event_store import ConcurrencyError
from src.simulation.application.commands import (
    CancelSimulationCommand,
    CreateSimulationCommand,
    RunSimulationCommand,
)
from src.simulation.application.queries import (
    GetSimulationQuery,
    GetSimulationResultsQuery,
    ListSimulationsQuery,
)
from src.simulation.domain.entities import (
    Simulation,
    SimulationStatus,
)
from src.simulation.domain.ports import (
    MeshRepositoryPort,
    ResultsStoragePort,
    SimulationRepositoryPort,
    SolverPort,
)

logger = logging.getLogger(__name__)


class SimulationService:
    """Orchestrates simulation lifecycle operations.

    This service coordinates between the domain model, the FEM solver,
    mesh/results storage, the simulation repository, and optionally
    the Event Store and Event Bus for full event sourcing support.

    Args:
        solver: FEM solver adapter (FEniCSx).
        mesh_repository: Object storage for computational meshes.
        results_storage: Object storage for per-step results.
        simulation_repository: Persistence for Simulation aggregates.
        event_store: Optional Event Store for persisting domain events.
        event_bus: Optional Event Bus for dispatching domain events.
    """

    def __init__(
        self,
        solver: SolverPort,
        mesh_repository: MeshRepositoryPort,
        results_storage: ResultsStoragePort,
        simulation_repository: SimulationRepositoryPort,
        event_store: Any | None = None,
        event_bus: Any | None = None,
    ) -> None:
        self._solver = solver
        self._mesh_repo = mesh_repository
        self._results_storage = results_storage
        self._sim_repo = simulation_repository
        self._event_store = event_store
        self._event_bus = event_bus
        self._cancelled: set[uuid.UUID] = set()

    async def _stream_version(self, simulation: Simulation, event_count: int) -> int:
        """Return the version the event stream is actually at.

        The aggregate's ``version`` counts every event the *object* has ever
        produced, including those recorded by writers that never appended to
        the store (the CRUD endpoint creates a simulation at version 1 without
        persisting ``SimulationCreated``). Deriving ``expected_version`` from
        it therefore drifts from the stream head and makes every append fail
        with ``ConcurrencyError``. The stream is the authority, so it is read
        back; the aggregate counter is only a fallback for stores that cannot
        report a version.
        """
        get_version = getattr(self._event_store, "get_current_version", None)
        if get_version is None:
            return max(simulation.version - event_count, 0)
        return int(await get_version(simulation.id))

    async def _persist_and_dispatch_events(self, simulation: Simulation) -> None:
        """Persist pending events to the Event Store and dispatch via Event Bus.

        Collects all pending events from the aggregate, persists them
        atomically in the Event Store, and then dispatches them through
        the Event Bus for handler processing.
        """
        events = simulation.collect_events()
        if not events:
            return

        # Persist to event store
        if self._event_store is not None:
            try:
                expected_version = await self._stream_version(simulation, len(events))
                try:
                    await self._event_store.append(
                        aggregate_id=simulation.id,
                        aggregate_type="Simulation",
                        events=events,
                        expected_version=expected_version,
                    )
                except ConcurrencyError:
                    # Another writer appended between the read and the write:
                    # re-read the head once and retry before giving up.
                    retry_version = await self._stream_version(
                        simulation, len(events)
                    )
                    logger.warning(
                        "Event stream for simulation %s moved from version %d "
                        "to %d during append; retrying",
                        simulation.id,
                        expected_version,
                        retry_version,
                    )
                    await self._event_store.append(
                        aggregate_id=simulation.id,
                        aggregate_type="Simulation",
                        events=events,
                        expected_version=retry_version,
                    )
            except Exception:
                logger.exception(
                    "Failed to persist events for simulation %s", simulation.id
                )

        # Dispatch via event bus
        if self._event_bus is not None:
            try:
                await self._event_bus.publish_many(events)
            except Exception:
                logger.exception(
                    "Failed to dispatch events for simulation %s", simulation.id
                )

    async def create_simulation(
        self, command: CreateSimulationCommand
    ) -> Simulation:
        """Create a new simulation and persist it.

        Uses the ``Simulation.create()`` factory method which produces
        a ``SimulationCreated`` domain event.

        Args:
            command: Command containing the simulation name and configuration.

        Returns:
            The newly created Simulation aggregate.
        """
        simulation = Simulation.create(
            name=command.name,
            config=command.config,
        )
        await self._sim_repo.save(simulation)
        await self._persist_and_dispatch_events(simulation)

        logger.info("Simulation created: %s (%s)", simulation.name, simulation.id)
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

            simulation.record_mesh_generated()
            logger.info("Mesh generated for simulation %s", simulation.id)

            # Phase 2: Transient solve
            total_steps = int(simulation.config.t_end / simulation.config.dt)
            simulation.start(total_steps=total_steps, solver_type="fenicsx")
            await self._sim_repo.save(simulation)
            await self._persist_and_dispatch_events(simulation)

            wall_start = time.monotonic()

            async for step in self._solver.solve(simulation.config):
                # Check for cancellation
                if simulation.id in self._cancelled:
                    simulation.mark_cancelled(reason="User requested cancellation")
                    await self._sim_repo.save(simulation)
                    await self._persist_and_dispatch_events(simulation)
                    self._cancelled.discard(simulation.id)
                    logger.info("Simulation %s cancelled at step %d", simulation.id, step.index)
                    return

                # Persist step results, including the field arrays the solver
                # adapter exposes for this step (absent for backends that
                # produce none -- values are never fabricated).
                fields = self._solver.step_fields() or {}
                await self._results_storage.save_step(
                    simulation_id=simulation.id,
                    step=step,
                    displacement=fields.get("displacement"),
                    pressure=fields.get("pressure"),
                )

                # Update progress with events
                simulation.advance_step(
                    step.index + 1,
                    convergence_info={
                        "residual": step.residual,
                        "iterations": step.iterations,
                        "converged": step.converged,
                    },
                )
                simulation.record_solver_step(
                    step=step.index,
                    time=step.time,
                    residual_norm=step.residual,
                )
                await self._sim_repo.save(simulation)

                logger.debug(
                    "Step %d/%d completed (t=%.4f s, residual=%s)",
                    step.index + 1,
                    total_steps,
                    step.time,
                    step.residual,
                )

            elapsed = time.monotonic() - wall_start

            await self._store_run_payload(simulation)

            simulation.mark_completed(elapsed_seconds=elapsed)
            await self._sim_repo.save(simulation)
            await self._persist_and_dispatch_events(simulation)

            logger.info(
                "Simulation %s completed: %d steps in %.1f s",
                simulation.id,
                total_steps,
                elapsed,
            )

        except Exception as exc:
            simulation.mark_failed(error_message=str(exc))
            await self._sim_repo.save(simulation)
            await self._persist_and_dispatch_events(simulation)

            logger.error("Simulation %s failed: %s", simulation.id, exc)
            raise

    async def _store_run_payload(self, simulation: Simulation) -> None:
        """Persist the run's visualization payload (mesh + per-step fields).

        Written under the same key scheme the visualization endpoints read, so
        a finished run can be exported (VTU/glTF/mesh) long after the Redis
        cache of the FEM worker has expired. Missing support on either side is
        logged and never fails the run.
        """
        payload = self._solver.export_payload()
        if not payload:
            logger.info(
                "Solver exposed no visualization payload for simulation %s",
                simulation.id,
            )
            return
        try:
            await self._results_storage.save_run_payload(simulation.id, payload)
        except NotImplementedError:
            logger.info(
                "Results storage cannot persist run payloads; skipping for %s",
                simulation.id,
            )
        except Exception:
            logger.exception(
                "Failed to store the visualization payload for simulation %s",
                simulation.id,
            )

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
            simulation.mark_cancelled(reason="Cancelled before execution")
            await self._sim_repo.save(simulation)
            await self._persist_and_dispatch_events(simulation)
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
