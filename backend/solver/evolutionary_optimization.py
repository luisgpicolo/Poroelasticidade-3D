#!/usr/bin/env python3
"""
Multi-Objective Evolutionary Optimization using DEAP (NSGA-II).

Optimizes 3D poroelastic reservoir parameters using the NSGA-II algorithm
with crowding distance for Pareto front approximation.

Decision variables (5), matching params.yaml training_data.parameter_ranges:
  - Permeability k          [1e-15, 1e-12] m^2
  - Young's modulus E       [1e9,   5e10]  Pa
  - Biot coefficient alpha  [0.5,   1.0]
  - Porosity phi            [0.05,  0.4]
  - Poisson's ratio nu      [0.1,   0.4]

Objectives (3):
  1. Minimize maximum surface displacement (subsidence)
  2. Minimize maximum pore pressure at production time
  3. Maximize consolidation stability (time to 90% consolidation)

Constraints:
  - Physical bounds on all parameters
  - Minimum porosity-permeability (Kozeny-Carman) relationship

NSGA-II configuration:
  - Population: 100, Generations: 50
  - Crossover: SBX (eta=20), Mutation: Polynomial (eta=20)
  - Selection: NSGA-II tournament with crowding distance

Usage:
    python evolutionary_optimization.py --config config.json --id evo-123 --output-dir results
"""

import argparse
import json
import math
import os
import sys
import time
from typing import Any

# ---------------------------------------------------------------------------
# DEAP imports
# ---------------------------------------------------------------------------
try:
    import numpy as np
    from deap import base, creator, tools
except ImportError as exc:
    print(f"ERROR: Missing dependency - {exc}")
    print("Install with: pip install deap numpy")
    sys.exit(1)

# ---------------------------------------------------------------------------
# Constants & parameter bounds
# ---------------------------------------------------------------------------
# Bounds: (min, max) for each decision variable in normalised [0,1] space
# Actual parameters are decoded from normalised representation
PARAM_BOUNDS = {
    "permeability_log10": (-15.0, -12.0),    # log10(k in m^2)
    "young_modulus_log10": (9.0, 10.69897),  # log10(E in Pa), 1e9..5e10
    "biot_coefficient":   (0.5, 1.0),
    "porosity":           (0.05, 0.4),
    "poisson_ratio":      (0.1, 0.4),
}

PARAM_NAMES = list(PARAM_BOUNDS.keys())
N_PARAMS = len(PARAM_NAMES)

# NSGA-II defaults
DEFAULT_POP_SIZE = 100
DEFAULT_N_GEN = 50
CXPB = 0.9   # crossover probability
MUTPB = 0.2  # mutation probability per individual
ETA_CX = 20  # SBX distribution index
ETA_MUT = 20 # polynomial mutation distribution index

# Physical constants for Terzaghi
DEFAULT_P0 = 1e6       # Pa - applied pressure
DEFAULT_H = 1.0        # m  - layer thickness
DEFAULT_MU_F = 1e-3    # Pa.s - fluid viscosity
DEFAULT_TOTAL_TIME = 10.0
DEFAULT_N_FOURIER = 20


# ---------------------------------------------------------------------------
# Kozeny-Carman constraint check
# ---------------------------------------------------------------------------
def kozeny_carman_min_k(phi: float, d_grain: float = 1e-4) -> float:
    """Minimum permeability from Kozeny-Carman for grain diameter d_grain (m).

    k_KC = d^2 * phi^3 / (180 * (1 - phi)^2)
    """
    if phi <= 0.0 or phi >= 1.0:
        return 0.0
    return (d_grain ** 2) * (phi ** 3) / (180.0 * (1.0 - phi) ** 2)


# ---------------------------------------------------------------------------
# Terzaghi analytical solver (matches optimization.py)
# ---------------------------------------------------------------------------
def terzaghi_metrics(
    k: float, E: float, alpha: float, phi: float, nu: float,
    P0: float = DEFAULT_P0, H: float = DEFAULT_H, mu_f: float = DEFAULT_MU_F,
    total_time: float = DEFAULT_TOTAL_TIME, n_fourier: int = DEFAULT_N_FOURIER,
):
    """Compute (max_displacement, max_pore_pressure, consolidation_time_90).

    Returns:
        max_disp: maximum surface displacement (m) - to minimize
        max_pressure: maximum pore pressure (Pa) at production time - to minimize
        t90: time to 90% consolidation (s) - to maximize (stability)
    """
    G = E / (2.0 * (1.0 + nu))
    K_dr = E / (3.0 * (1.0 - 2.0 * nu))

    # Biot modulus
    K_f = 2.2e9   # fluid bulk modulus (water)
    K_s = 36.0e9  # solid grain bulk modulus (quartz)
    M_biot = 1.0 / (phi / K_f + (alpha - phi) / K_s)

    # Storage coefficient and consolidation coefficient
    S_e = alpha ** 2 / K_dr + 1.0 / M_biot
    cv = k / (mu_f * S_e) if S_e > 0 else 0.0

    # Constrained modulus
    mv = 1.0 / (K_dr + 4.0 * G / 3.0)

    # Fourier modes
    Ms = [(2 * n + 1) * math.pi / 2.0 for n in range(n_fourier)]

    # Degree of consolidation at final time
    t_final = total_time
    T_final = cv * t_final / (H * H) if H > 0 else 0.0
    U_final = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_final)
                        for M in Ms)

    # Maximum settlement
    max_settlement = mv * P0 * H
    max_disp = max_settlement * U_final

    # Maximum pore pressure: at t=0 the pore pressure equals the applied
    # load times the loading efficiency B = alpha * M_biot / (K_dr + alpha^2 * M_biot)
    # Over time it dissipates. At production time (early), we compute the
    # remaining pore pressure at mid-height (z=H/2) at an early time fraction.
    t_prod = total_time * 0.1  # 10% of total time as production snapshot
    T_prod = cv * t_prod / (H * H) if H > 0 else 0.0
    p_initial = alpha * M_biot * P0 / (K_dr + alpha ** 2 * M_biot)
    # Pore pressure at z=H/2
    z_mid = H / 2.0
    p_mid = p_initial * sum(
        (2.0 / M) * math.sin(M * z_mid / H) * math.exp(-M ** 2 * T_prod)
        for M in Ms
    )
    max_pressure = abs(p_mid)

    # Time to 90% consolidation via bisection
    t_low, t_high = 0.0, total_time * 100
    t90 = t_high
    for _ in range(80):
        t_mid = 0.5 * (t_low + t_high)
        T_mid = cv * t_mid / (H * H) if H > 0 else 0.0
        U_mid = 1.0 - sum(2.0 / (M ** 2) * math.exp(-M ** 2 * T_mid)
                          for M in Ms)
        if U_mid < 0.9:
            t_low = t_mid
        else:
            t_high = t_mid
            t90 = t_mid

    if cv < 1e-30:
        t90 = float("inf")

    return float(max_disp), float(max_pressure), float(t90)


# ---------------------------------------------------------------------------
# Decode individual from [0,1]^N to physical parameters
# ---------------------------------------------------------------------------
def decode_individual(ind):
    """Decode a normalised [0,1]^N individual to physical parameter dict."""
    params = {}
    for i, name in enumerate(PARAM_NAMES):
        lo, hi = PARAM_BOUNDS[name]
        val = lo + ind[i] * (hi - lo)
        if name.endswith("_log10"):
            physical_name = name.replace("_log10", "")
            params[physical_name] = 10.0 ** val
            params[name] = val  # keep log value for reference
        else:
            params[name] = val
    return params


# ---------------------------------------------------------------------------
# Fitness evaluation
# ---------------------------------------------------------------------------
def evaluate(individual, config: dict | None = None):
    """Evaluate an individual. Returns (displacement, pressure, -t90).

    DEAP minimises all objectives, so we negate t90 to maximise it.
    Constraint violations are penalised.
    """
    cfg = config or {}
    params = decode_individual(individual)

    k = params["permeability"]
    E = params["young_modulus"]
    alpha = params["biot_coefficient"]
    phi = params["porosity"]
    nu = params["poisson_ratio"]

    # Kozeny-Carman constraint
    k_min = kozeny_carman_min_k(phi)
    if k < k_min:
        # Penalty: heavily penalise infeasible solutions
        return (1e10, 1e10, 0.0)

    try:
        disp, pressure, t90 = terzaghi_metrics(
            k=k, E=E, alpha=alpha, phi=phi, nu=nu,
            P0=cfg.get("P0", DEFAULT_P0),
            H=cfg.get("H", DEFAULT_H),
            mu_f=cfg.get("mu_f", DEFAULT_MU_F),
            total_time=cfg.get("total_time", DEFAULT_TOTAL_TIME),
        )

        if not math.isfinite(disp):
            disp = 1e10
        if not math.isfinite(pressure):
            pressure = 1e10
        if not math.isfinite(t90):
            t90 = 1e10

        # Return: minimise disp, minimise pressure, minimise -t90 (= maximise t90)
        return (disp, pressure, -t90)

    except Exception:
        return (1e10, 1e10, 0.0)


# ---------------------------------------------------------------------------
# Hypervolume computation
# ---------------------------------------------------------------------------
def compute_hypervolume(pareto_front_fits, ref_point):
    """Compute hypervolume indicator for 3D objective space.

    Uses a simple inclusion-exclusion for moderate-size fronts.
    For large fronts with >3 objectives, an external library would be needed.
    """
    try:
        from deap.tools._hypervolume import hv as deap_hv
        return deap_hv.hypervolume(pareto_front_fits, ref_point)
    except (ImportError, AttributeError):
        pass

    # Fallback: simple Monte Carlo hypervolume estimation
    if not pareto_front_fits:
        return 0.0

    pts = np.array(pareto_front_fits)
    n_samples = 100000
    rng = np.random.default_rng(42)

    # Sample random points in the bounding box [ideal, ref_point]
    ideal = pts.min(axis=0)
    ref = np.array(ref_point)

    samples = rng.uniform(ideal, ref, size=(n_samples, len(ref_point)))
    # A sample is dominated if there exists a point in pts that dominates it
    dominated = np.zeros(n_samples, dtype=bool)
    for pt in pts:
        dominated |= np.all(samples >= pt, axis=1)

    volume_box = np.prod(ref - ideal)
    return float(volume_box * dominated.sum() / n_samples)


# ---------------------------------------------------------------------------
# NSGA-II Optimizer
# ---------------------------------------------------------------------------
class NSGAIIOptimizer:
    """Multi-objective evolutionary optimizer using NSGA-II."""

    def __init__(
        self,
        config: dict | None = None,
        pop_size: int = DEFAULT_POP_SIZE,
        n_gen: int = DEFAULT_N_GEN,
        run_id: str = "evo",
        output_dir: str = "results",
    ):
        self.config = config or {}
        self.pop_size = pop_size
        self.n_gen = n_gen
        self.run_id = run_id
        self.output_dir = output_dir
        os.makedirs(output_dir, exist_ok=True)

        self.progress_file = os.path.join(output_dir, f"evolutionary_progress_{run_id}.json")
        self.results_file = os.path.join(output_dir, f"evolutionary_results_{run_id}.json")
        self.convergence_history: list[dict] = []
        self._start_time = 0.0
        self._start_iso = ""

        # Setup DEAP types (use unique names to avoid conflicts on reimport)
        self._setup_deap()

    def _setup_deap(self):
        """Configure DEAP creator and toolbox."""
        # Clean up any previous creator classes
        for name in ("FitnessMulti", "Individual"):
            if name in creator.__dict__:
                del creator.__dict__[name]

        # 3 objectives, all minimised (t90 is negated in evaluate)
        creator.create("FitnessMulti", base.Fitness, weights=(-1.0, -1.0, -1.0))
        creator.create("Individual", list, fitness=creator.FitnessMulti)

        self.toolbox = base.Toolbox()

        # Attributes: uniform [0, 1] for each parameter
        self.toolbox.register("attr_float", np.random.uniform, 0.0, 1.0)
        self.toolbox.register(
            "individual", tools.initRepeat,
            creator.Individual, self.toolbox.attr_float, n=N_PARAMS,
        )
        self.toolbox.register(
            "population", tools.initRepeat,
            list, self.toolbox.individual,
        )

        # Evaluation
        self.toolbox.register("evaluate", evaluate, config=self.config)

        # Crossover: Simulated Binary Crossover
        self.toolbox.register(
            "mate", tools.cxSimulatedBinaryBounded,
            low=0.0, up=1.0, eta=ETA_CX,
        )

        # Mutation: Polynomial bounded mutation
        self.toolbox.register(
            "mutate", tools.mutPolynomialBounded,
            low=0.0, up=1.0, eta=ETA_MUT, indpb=1.0 / N_PARAMS,
        )

        # Selection: NSGA-II
        self.toolbox.register("select", tools.selNSGA2)

    def _write_progress(self, generation: int, status: str = "running",
                        extra: dict | None = None):
        """Write progress JSON for polling."""
        elapsed = round(time.time() - self._start_time, 2)
        progress = {
            "status": status,
            "current_generation": generation,
            "total_generations": self.n_gen,
            "progress": round(generation / self.n_gen * 100, 1) if self.n_gen > 0 else 0,
            "elapsed_seconds": elapsed,
            "started_at": self._start_iso,
            "run_id": self.run_id,
            "optimizer": "NSGA-II",
        }
        if extra:
            progress.update(extra)
        try:
            with open(self.progress_file, "w") as f:
                json.dump(progress, f, indent=2)
        except OSError:
            pass

    def run(self) -> dict[str, Any]:
        """Execute NSGA-II optimisation. Returns result dict."""
        self._start_time = time.time()
        self._start_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        self._write_progress(0, "running", {"phase": "initialising"})

        np.random.seed(42)

        # Initialise population
        pop = self.toolbox.population(n=self.pop_size)

        # Evaluate initial population
        fitnesses = list(map(self.toolbox.evaluate, pop))
        for ind, fit in zip(pop, fitnesses):
            ind.fitness.values = fit

        # Statistics
        stats = tools.Statistics(lambda ind: ind.fitness.values)
        stats.register("min", lambda x: np.min(x, axis=0).tolist())
        stats.register("avg", lambda x: np.mean(x, axis=0).tolist())

        # Logbook
        logbook = tools.Logbook()
        logbook.header = ["gen", "nevals", "min", "avg"]

        # Record initial statistics
        record = stats.compile(pop)
        logbook.record(gen=0, nevals=len(pop), **record)

        all_individuals: list[dict] = []
        self._record_population(all_individuals, pop, generation=0)

        # Reference point for hypervolume (will be updated)
        ref_point = [1e10, 1e10, 0.0]

        # Main NSGA-II loop
        for gen in range(1, self.n_gen + 1):
            # Select offspring
            offspring = tools.selTournamentDCD(pop, len(pop))
            offspring = [self.toolbox.clone(ind) for ind in offspring]

            # Apply crossover and mutation
            for i in range(0, len(offspring) - 1, 2):
                if np.random.random() < CXPB:
                    self.toolbox.mate(offspring[i], offspring[i + 1])
                    del offspring[i].fitness.values
                    del offspring[i + 1].fitness.values

            for ind in offspring:
                if np.random.random() < MUTPB:
                    self.toolbox.mutate(ind)
                    del ind.fitness.values

            # Evaluate individuals with invalid fitness
            invalid_ind = [ind for ind in offspring if not ind.fitness.valid]
            fitnesses = list(map(self.toolbox.evaluate, invalid_ind))
            for ind, fit in zip(invalid_ind, fitnesses):
                ind.fitness.values = fit

            # NSGA-II selection: combine parent + offspring, select best
            pop = self.toolbox.select(pop + offspring, self.pop_size)

            # Record
            record = stats.compile(pop)
            logbook.record(gen=gen, nevals=len(invalid_ind), **record)
            self._record_population(all_individuals, pop, generation=gen)

            # Compute Pareto front and hypervolume
            pareto_front = tools.sortNondominated(pop, len(pop), first_front_only=True)[0]
            pareto_fits = [list(ind.fitness.values) for ind in pareto_front]

            # Update reference point
            all_fits = np.array([ind.fitness.values for ind in pop])
            ref_point = (np.max(all_fits, axis=0) * 1.1).tolist()

            hv = compute_hypervolume(pareto_fits, ref_point)
            best_objs = np.min(all_fits, axis=0).tolist()

            self.convergence_history.append({
                "generation": gen,
                "hypervolume": hv,
                "n_pareto": len(pareto_front),
                "best_displacement": best_objs[0],
                "best_pressure": best_objs[1],
                "best_neg_t90": best_objs[2],
            })

            # Progress report
            if gen % 5 == 0 or gen == 1 or gen == self.n_gen:
                elapsed = round(time.time() - self._start_time, 2)
                print(f"  [Gen {gen:3d}/{self.n_gen}] HV={hv:.6e} "
                      f"Pareto={len(pareto_front)} "
                      f"disp={best_objs[0]:.4e} press={best_objs[1]:.4e} "
                      f"t90={-best_objs[2]:.4f} elapsed={elapsed}s")
                self._write_progress(gen, "running", {
                    "hypervolume": hv,
                    "n_pareto": len(pareto_front),
                    "best_displacement": best_objs[0],
                    "best_pressure": best_objs[1],
                    "best_consolidation_time": -best_objs[2],
                })

        # Extract final Pareto front
        final_pareto = tools.sortNondominated(pop, len(pop), first_front_only=True)[0]
        pareto_results = []
        for ind in final_pareto:
            params = decode_individual(ind)
            pareto_results.append({
                "params": {
                    "permeability": params["permeability"],
                    "young_modulus": params["young_modulus"],
                    "biot_coefficient": params["biot_coefficient"],
                    "porosity": params["porosity"],
                    "poisson_ratio": params["poisson_ratio"],
                },
                "displacement": ind.fitness.values[0],
                "pore_pressure": ind.fitness.values[1],
                "consolidation_time": -ind.fitness.values[2],
            })
        pareto_results.sort(key=lambda x: x["displacement"])

        elapsed_total = round(time.time() - self._start_time, 2)

        # Build result payload (compatible with optimization.py format)
        result = {
            "optimizer": "NSGA-II (DEAP)",
            "run_id": self.run_id,
            "n_generations": self.n_gen,
            "population_size": self.pop_size,
            "elapsed_seconds": elapsed_total,
            "pareto_front": pareto_results,
            "n_pareto": len(pareto_results),
            "convergence_history": self.convergence_history,
            "all_individuals": all_individuals,
            "configuration": {
                "crossover": "SBX",
                "crossover_eta": ETA_CX,
                "crossover_prob": CXPB,
                "mutation": "Polynomial",
                "mutation_eta": ETA_MUT,
                "mutation_prob": MUTPB,
                "selection": "NSGA-II tournament with crowding distance",
                "param_bounds": {k: list(v) for k, v in PARAM_BOUNDS.items()},
            },
            "best_min_displacement": min(pareto_results, key=lambda x: x["displacement"])
            if pareto_results else None,
            "best_min_pressure": min(pareto_results, key=lambda x: x["pore_pressure"])
            if pareto_results else None,
            "best_max_consolidation": max(
                pareto_results, key=lambda x: x["consolidation_time"]
            ) if pareto_results else None,
        }

        # Save results
        with open(self.results_file, "w") as f:
            json.dump(result, f, indent=2)
        print(f"[NSGA-II] Results saved to {self.results_file}")

        # Final progress
        self._write_progress(self.n_gen, "completed", {
            "elapsed_seconds": elapsed_total,
            "results_file": self.results_file,
            "n_pareto": len(pareto_results),
        })

        return result

    def _record_population(self, records: list, pop, generation: int):
        """Record all individuals from a generation."""
        for ind in pop:
            if ind.fitness.valid:
                params = decode_individual(ind)
                records.append({
                    "generation": generation,
                    "params": {
                        "permeability": params["permeability"],
                        "young_modulus": params["young_modulus"],
                        "biot_coefficient": params["biot_coefficient"],
                        "porosity": params["porosity"],
                        "poisson_ratio": params["poisson_ratio"],
                    },
                    "displacement": ind.fitness.values[0],
                    "pore_pressure": ind.fitness.values[1],
                    "consolidation_time": -ind.fitness.values[2],
                })


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------
def parse_args():
    parser = argparse.ArgumentParser(
        description="NSGA-II evolutionary optimization for 3D poroelasticity"
    )
    parser.add_argument("--config", type=str, default=None,
                        help="Path to JSON configuration file")
    parser.add_argument("--id", type=str, default="evo",
                        help="Run identifier (default: evo)")
    parser.add_argument("--output-dir", type=str, default="results",
                        help="Output directory (default: results)")
    parser.add_argument("--pop-size", type=int, default=DEFAULT_POP_SIZE,
                        help=f"Population size (default: {DEFAULT_POP_SIZE})")
    parser.add_argument("--n-gen", type=int, default=DEFAULT_N_GEN,
                        help=f"Number of generations (default: {DEFAULT_N_GEN})")
    return parser.parse_args()


def main():
    args = parse_args()

    config = {}
    if args.config:
        with open(args.config) as f:
            config = json.load(f)

    print("[NSGA-II] Starting evolutionary optimization")
    print(f"  Run ID: {args.id}")
    print(f"  Population: {args.pop_size}, Generations: {args.n_gen}")
    print(f"  Output: {args.output_dir}")

    optimizer = NSGAIIOptimizer(
        config=config,
        pop_size=args.pop_size,
        n_gen=args.n_gen,
        run_id=args.id,
        output_dir=args.output_dir,
    )

    result = optimizer.run()

    # Summary
    print("\n=== NSGA-II Results ===")
    print(f"  Pareto front solutions: {result['n_pareto']}")
    if result.get("best_min_displacement"):
        print(f"  Best min displacement: {result['best_min_displacement']['displacement']:.4e}")
    if result.get("best_min_pressure"):
        print(f"  Best min pressure: {result['best_min_pressure']['pore_pressure']:.4e}")
    if result.get("best_max_consolidation"):
        print(f"  Best max t90: {result['best_max_consolidation']['consolidation_time']:.4f}")
    print(f"  Elapsed: {result['elapsed_seconds']}s")


if __name__ == "__main__":
    main()
