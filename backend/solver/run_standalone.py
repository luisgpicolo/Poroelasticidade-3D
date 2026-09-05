#!/usr/bin/env python3
"""Standalone entry point for the same verified Biot solver used by the worker.

Run from backend: python -m solver.run_standalone --config input.json --id run-id.
Requires FEniCSx. Missing dependencies or unsupported configurations fail explicitly.
"""

import argparse
import json
import time
from pathlib import Path


def run_fenicsx_solver(config, sim_id, results_dir):
    from solver.biot_solver import BiotSolver
    from solver.consolidation import constants, validate_fem_payload
    from solver.fem_payload import build_fem_payload
    from solver.material import PoroelasticMaterial

    started = time.perf_counter()
    output = Path(results_dir)
    output.mkdir(parents=True, exist_ok=True)
    divisions = validate_fem_payload(config)
    geo, mat, sol = config["geometry"], config["material"], config["solver"]
    E, nu, k = mat["young_modulus"], mat["poisson_ratio"], mat["permeability"]
    alpha, phi, mu = mat["biot_coefficient"], mat["porosity"], mat["fluid_viscosity"]
    Kf, Ks = mat.get("fluid_bulk_modulus", 2.2e9), mat.get("grain_bulk_modulus", 36e9)
    c = constants(E, nu, k, alpha, phi, mu, Kf, Ks)
    material = PoroelasticMaterial(E, nu, k, alpha, phi, mu, K_f=Kf, K_s=Ks)
    total, steps = sol["total_time"], sol["time_steps"]
    element, load = config["element_type"], config.get("load_magnitude", 1e6)
    biot = BiotSolver(
        {
            "material": material,
            "geometry": dict(lx=geo["length"], ly=geo["width"], lz=geo["height"]),
            "mesh": dict(element_type=element, n_elements=divisions),
            "time": dict(T=total, num_steps=steps, dt=total / steps),
            "loading": dict(P0=load),
        }
    )
    biot.create_mesh()
    biot.setup_function_spaces()
    biot.apply_boundary_conditions()
    biot.assemble_system()

    def on_step(step, t, u, p, info):
        if (output / (sim_id + "_stop")).exists():
            raise InterruptedError("Simulation stopped by user")
        progress = dict(
            status="running",
            step=step,
            total_steps=steps,
            progress=100 * step / steps,
            time=t,
            solver_type="fenicsx_biot",
            element_type=element,
            elapsed=time.perf_counter() - started,
            **info,
        )
        (output / (sim_id + "_progress.json")).write_text(json.dumps(progress))

    records = biot.solve(callback=on_step)
    result = dict(
        simulation_id=sim_id,
        solver_type="fenicsx_biot",
        element_type=element,
        status="completed",
        elapsed_seconds=time.perf_counter() - started,
        parameters=dict(
            E=E,
            nu=nu,
            k=k,
            alpha=alpha,
            phi=phi,
            mu_f=mu,
            K_f=Kf,
            K_s=Ks,
            P0=load,
            H=geo["height"],
            cv=c["cv"],
            total_time=total,
            num_steps=steps,
        ),
        **build_fem_payload(biot, records, element),
    )
    (output / (sim_id + ".json")).write_text(json.dumps(result))
    (output / (sim_id + "_progress.json")).write_text(
        json.dumps(
            dict(
                status="completed",
                step=steps,
                total_steps=steps,
                progress=100,
                solver_type="fenicsx_biot",
                elapsed=result["elapsed_seconds"],
            )
        )
    )
    return result


def main():
    parser = argparse.ArgumentParser(description="Run the verified FEM solver")
    parser.add_argument("--config", required=True)
    parser.add_argument("--id", required=True)
    parser.add_argument("--output-dir", default="results")
    args = parser.parse_args()
    if Path(args.id).name != args.id:
        raise ValueError("Simulation ID must be a filename, not a path")
    output = Path(args.output_dir)
    output.mkdir(parents=True, exist_ok=True)
    try:
        run_fenicsx_solver(json.loads(Path(args.config).read_text()), args.id, output)
    except Exception as exc:
        status = "stopped" if isinstance(exc, InterruptedError) else "error"
        (output / (args.id + "_progress.json")).write_text(
            json.dumps(dict(status=status, message=str(exc), solver_type="fenicsx_biot"))
        )
        raise


if __name__ == "__main__":
    main()
