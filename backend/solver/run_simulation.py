"""
CLI entry point for running poroelastic simulations.

Usage
-----
    python -m solver.run_simulation --preset terzaghi
    python -m solver.run_simulation --preset terzaghi --element tet10
    python -m solver.run_simulation --config config.json
    python -m solver.run_simulation --preset mandel --element hex8 --id my_run

Outputs results to ``results/`` as JSON (for the frontend API) and XDMF (for
ParaView).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

from mpi4py import MPI


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="FEniCSx Biot Poroelasticity Solver"
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--preset",
        type=str,
        choices=["terzaghi", "mandel"],
        help="Use a built-in simulation preset.",
    )
    group.add_argument(
        "--config",
        type=str,
        help="Path to a JSON configuration file.",
    )
    parser.add_argument(
        "--element",
        type=str,
        default="tet4",
        choices=["tet4", "tet10", "hex8", "hex27"],
        help="Element type (default: tet4).",
    )
    parser.add_argument(
        "--id",
        type=str,
        default=None,
        help="Simulation identifier (default: auto-generated).",
    )
    parser.add_argument(
        "--output-dir",
        type=str,
        default="results",
        help="Output directory (default: results/).",
    )
    parser.add_argument(
        "--no-xdmf",
        action="store_true",
        help="Skip XDMF export (only produce JSON).",
    )
    return parser.parse_args()


def _load_config(path: str) -> dict:
    """Load simulation parameters from a JSON config file."""
    from solver.material import PoroelasticMaterial

    with open(path) as fh:
        cfg = json.load(fh)

    mat_data = cfg["material"]
    mat = PoroelasticMaterial(**mat_data)

    geom = cfg["geometry"]
    mesh_cfg = cfg["mesh"]
    time_cfg = cfg["time"]
    time_cfg.setdefault("dt", time_cfg["T"] / time_cfg["num_steps"])
    loading = cfg["loading"]

    return {
        "name": cfg.get("name", "custom"),
        "description": cfg.get("description", ""),
        "material": mat,
        "geometry": geom,
        "mesh": mesh_cfg,
        "time": time_cfg,
        "loading": loading,
    }


def main() -> None:
    args = _parse_args()
    comm = MPI.COMM_WORLD
    rank = comm.rank

    # ---- Build params ------------------------------------------------ #
    if args.preset:
        from solver.presets import get_preset

        params = get_preset(args.preset, element_type=args.element)
    else:
        params = _load_config(args.config)
        # Override element type from CLI if provided
        if args.element:
            params["mesh"]["element_type"] = args.element

    # ---- Create solver and run --------------------------------------- #
    from solver.biot_solver import BiotSolver

    solver = BiotSolver(params)

    t0 = time.perf_counter()
    solver.run_pipeline()
    elapsed = time.perf_counter() - t0

    if rank == 0:
        print(f"\nTotal wall time: {elapsed:.2f} s")

    # ---- Export results ---------------------------------------------- #
    os.makedirs(args.output_dir, exist_ok=True)

    sim_id = args.id
    if sim_id is None:
        import uuid

        sim_id = str(uuid.uuid4())[:8]

    # JSON for the frontend
    from solver.results_exporter import export_to_json

    json_path = export_to_json(
        solver,
        simulation_id=sim_id,
        output_dir=args.output_dir,
    )
    if rank == 0:
        print(f"JSON results: {json_path}")

    # XDMF for ParaView
    if not args.no_xdmf:
        xdmf_base = os.path.join(args.output_dir, sim_id)
        solver.export_results(filename=xdmf_base)

    if rank == 0:
        print("Done.")


if __name__ == "__main__":
    main()
