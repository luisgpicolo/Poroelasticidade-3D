"""Benchmark runners validating BiotSolver against analytical solutions.

Each ``run_<case>.py`` module is a standalone CLI runner that writes
standardized outputs (summary.json, curve JSONs, PNG plots and XDMF
fields) to ``resultados/<case>/`` at the repository root.

The analytical solutions are pure numpy and importable without DOLFINx;
FEM imports happen lazily inside the run functions so the modules can be
self-tested on machines without FEniCSx installed.
"""
