"""Seed the development database with sample simulation configurations.

Usage:
    python -m scripts.seed_db
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone

import structlog

logger = structlog.get_logger(__name__)

# Sample material presets
SANDSTONE = {
    "name": "Berea Sandstone",
    "E": 14.4e9,
    "nu": 0.20,
    "k_perm": 1.9e-13,
    "porosity": 0.19,
    "biot_coefficient": 0.79,
    "biot_modulus": 12.5e9,
}

SHALE = {
    "name": "Pierre Shale",
    "E": 2.1e9,
    "nu": 0.30,
    "k_perm": 1.0e-19,
    "porosity": 0.05,
    "biot_coefficient": 0.90,
    "biot_modulus": 8.0e9,
}

SAMPLE_SIMULATIONS = [
    {
        "id": str(uuid.uuid4()),
        "name": "Sandstone Consolidation - Small Domain",
        "material": SANDSTONE,
        "geometry": {"length": 100.0, "width": 100.0, "height": 50.0, "wells": []},
        "boundary_conditions": [
            {"bc_type": "DIRICHLET", "field": "DISPLACEMENT", "region": "bottom", "value": 0.0},
            {"bc_type": "NEUMANN", "field": "PRESSURE", "region": "top", "value": -1.0e6},
        ],
        "dt": 3600.0,
        "t_end": 86400.0,
        "mesh_refinement": 2,
    },
    {
        "id": str(uuid.uuid4()),
        "name": "Shale Injection Test",
        "material": SHALE,
        "geometry": {
            "length": 500.0,
            "width": 500.0,
            "height": 100.0,
            "wells": [
                {
                    "name": "INJ-1",
                    "x": 250.0,
                    "y": 250.0,
                    "z": 50.0,
                    "radius": 0.1,
                    "flow_rate": 0.001,
                },
            ],
        },
        "boundary_conditions": [
            {"bc_type": "DIRICHLET", "field": "DISPLACEMENT", "region": "bottom", "value": 0.0},
            {"bc_type": "DIRICHLET", "field": "PRESSURE", "region": "top", "value": 0.0},
        ],
        "dt": 7200.0,
        "t_end": 604800.0,
        "mesh_refinement": 3,
    },
    {
        "id": str(uuid.uuid4()),
        "name": "Multi-Well Production Scenario",
        "material": SANDSTONE,
        "geometry": {
            "length": 1000.0,
            "width": 1000.0,
            "height": 200.0,
            "wells": [
                {
                    "name": "PROD-1",
                    "x": 300.0,
                    "y": 300.0,
                    "z": 100.0,
                    "radius": 0.1,
                    "flow_rate": -0.005,
                },
                {
                    "name": "PROD-2",
                    "x": 700.0,
                    "y": 700.0,
                    "z": 100.0,
                    "radius": 0.1,
                    "flow_rate": -0.003,
                },
                {
                    "name": "INJ-1",
                    "x": 500.0,
                    "y": 500.0,
                    "z": 100.0,
                    "radius": 0.1,
                    "flow_rate": 0.008,
                },
            ],
        },
        "boundary_conditions": [
            {"bc_type": "DIRICHLET", "field": "DISPLACEMENT", "region": "bottom", "value": 0.0},
            {"bc_type": "DIRICHLET", "field": "DISPLACEMENT", "region": "lateral", "value": 0.0},
            {"bc_type": "NEUMANN", "field": "PRESSURE", "region": "top", "value": 0.0},
        ],
        "dt": 3600.0,
        "t_end": 2592000.0,
        "mesh_refinement": 4,
    },
]


async def seed() -> None:
    """Insert sample simulation configurations into the database."""
    # TODO: Import async session factory from src.shared.database once available
    # async with async_session() as session:
    #     for sim_data in SAMPLE_SIMULATIONS:
    #         ...
    #         session.add(simulation_orm)
    #     await session.commit()
    logger.info(
        "seed_db.ready",
        count=len(SAMPLE_SIMULATIONS),
        msg="Sample data defined. Uncomment DB logic once shared.database is wired.",
    )
    for sim in SAMPLE_SIMULATIONS:
        logger.info("seed_db.sample", name=sim["name"], id=sim["id"])


def main() -> None:
    """Entrypoint."""
    asyncio.run(seed())


if __name__ == "__main__":
    main()
