"""
Mandel benchmark FEM solver — a BiotSolver subclass (requires dolfinx).

Models one quarter of the classical Mandel domain (the full problem spans
|x| <= a, |z| <= b; symmetry about x = 0 and z = 0 reduces it to
[0, a] x [0, ly] x [0, b], with y an artificial plane-strain thickness).

Boundary conditions
-------------------
- x = 0  : u_x = 0 (symmetry), zero flux (natural)
- z = 0  : u_z = 0 (symmetry), zero flux (natural)
- y = 0, y = ly : u_y = 0 (plane strain), zero flux (natural)
- x = a  : p = 0 (drained, Dirichlet), traction-free (natural)
- z = b  : u_z prescribed UNIFORM = analytical plate settlement
           u_z(b, t) (rigid frictionless plate, time-dependent Dirichlet,
           updated through the ``pre_step_hook`` contract), u_x free,
           impermeable (natural). No Neumann traction anywhere
           (``_neumann_form`` returns None).

Prescribing the plate displacement from the analytical series is the
standard way to validate Mandel with a linear solver: a true rigid-plate
constraint (uniform-but-unknown displacement + integral load condition)
would require Lagrange multipliers.

Initial condition (``set_initial_conditions`` contract hook)
------------------------------------------------------------
Undrained instantaneous response (closed-form, see mandel_analytical.py):
    p(x, 0+)  = p0 = F B (1 + nu_u) / (3 a)      (uniform)
    u_x(x,0+) = F nu_u x / (2 G a)
    u_z(z,0+) = -F (1 - nu_u) z / (2 G a),   u_y = 0
Written into ``wh_n`` through the collapsed-subspace maps.

Time-step restarts
------------------
``params["mandel"]["restart_state"]`` may hold the mixed solution array of a
previous run on the SAME mesh; combined with ``params["mandel"]["t_offset"]``
this lets the runner chain stages with progressively larger uniform dt
(small dt early, where the transient dominates the error) while staying on
the fixed-dt BiotSolver contract.

Extension contract used (implemented in solver/biot_solver.py):
  - ``pre_step_hook(solver, step, t)`` called right after ``t += dt`` and
    before the RHS is reassembled;
  - ``_neumann_form(v, ds)`` -> traction term or None;
  - ``_build_facet_tags()`` -> facet meshtags;
  - ``set_initial_conditions()`` called between apply_boundary_conditions()
    and assemble_system() in run_pipeline().
"""

from __future__ import annotations

import numpy as np
from dolfinx import fem
from dolfinx import mesh as dmesh

from solver.benchmarks.mandel_analytical import MandelAnalytical
from solver.biot_solver import BiotSolver

__all__ = ["MandelBiotSolver"]

_CONTRACT_ATTRS = (
    "set_initial_conditions",
    "_neumann_form",
    "_build_facet_tags",
)


def _plate_displacement_hook(solver: MandelBiotSolver, step: int, t: float) -> None:
    """pre_step_hook: impose the analytical plate settlement at global time."""
    solver.update_plate_displacement(solver.t_offset + t)


class MandelBiotSolver(BiotSolver):
    """BiotSolver specialisation for the Mandel benchmark (quarter domain).

    Parameters
    ----------
    params : dict
        Standard BiotSolver configuration plus a ``"mandel"`` entry:

        - ``model`` : :class:`MandelAnalytical` (geometry must match:
          lx = model.a, lz = model.b);
        - ``t_offset`` : float, global time at the start of this run
          (default 0.0);
        - ``restart_state`` : optional mixed-space array (``wh.x.array``)
          from a previous run on an identical mesh, used instead of the
          undrained initial condition.
    """

    def __init__(self, params: dict) -> None:
        missing = [n for n in _CONTRACT_ATTRS if not hasattr(BiotSolver, n)]
        if missing:
            raise RuntimeError(
                "BiotSolver extension contract not available (missing: "
                f"{missing}). Update solver/biot_solver.py to the version "
                "that provides pre_step_hook/_neumann_form/_build_facet_tags/"
                "set_initial_conditions."
            )
        super().__init__(params)
        if not hasattr(self, "pre_step_hook"):
            raise RuntimeError(
                "BiotSolver did not define the pre_step_hook attribute — "
                "the extension contract is not available."
            )

        cfg = params.get("mandel")
        if cfg is None or "model" not in cfg:
            raise ValueError("params['mandel']['model'] (MandelAnalytical) required")
        self.model: MandelAnalytical = cfg["model"]
        self.t_offset: float = float(cfg.get("t_offset", 0.0))
        self.restart_state = cfg.get("restart_state")

        if abs(self.geom["lx"] - self.model.a) > 1e-12 * self.model.a:
            raise ValueError(
                f"geometry lx={self.geom['lx']} must equal model.a={self.model.a}"
            )
        if abs(self.geom["lz"] - self.model.b) > 1e-12 * self.model.b:
            raise ValueError(
                f"geometry lz={self.geom['lz']} must equal model.b={self.model.b}"
            )

        # Contract attribute: called at the start of every time step.
        self.pre_step_hook = _plate_displacement_hook

        self.plate_uz: fem.Function | None = None
        self.drained_facets: np.ndarray | None = None
        self.plate_facets: np.ndarray | None = None
        self._Q_collapsed = None
        self._bb_tree = None

    # ------------------------------------------------------------------ #
    # Boundary conditions (full override of the Terzaghi-style defaults)
    # ------------------------------------------------------------------ #

    def apply_boundary_conditions(self) -> None:
        """Mandel quarter-domain BCs (see module docstring)."""
        a = self.geom["lx"]
        ly = self.geom["ly"]
        b = self.geom["lz"]
        tol = 1.0e-10 * min(a, ly, b)

        self.bcs = []

        def _locate_facets(predicate):
            return dmesh.locate_entities_boundary(self.domain, self.fdim, predicate)

        # ---- x = 0 : u_x = 0 (symmetry plane) ------------------------- #
        facets_x0 = _locate_facets(lambda x: np.isclose(x[0], 0.0, atol=tol))
        V0_sub, _ = self.W.sub(0).sub(0).collapse()
        ux_zero = fem.Function(V0_sub)
        ux_zero.x.array[:] = 0.0
        dofs_x0 = fem.locate_dofs_topological(
            (self.W.sub(0).sub(0), V0_sub), self.fdim, facets_x0
        )
        self.bcs.append(fem.dirichletbc(ux_zero, dofs_x0, self.W.sub(0).sub(0)))

        # ---- y = 0 and y = ly : u_y = 0 (plane strain) ---------------- #
        V1_sub, _ = self.W.sub(0).sub(1).collapse()
        uy_zero = fem.Function(V1_sub)
        uy_zero.x.array[:] = 0.0
        for y_val in (0.0, ly):
            facets_y = _locate_facets(
                lambda x, y_val=y_val: np.isclose(x[1], y_val, atol=tol)
            )
            dofs_y = fem.locate_dofs_topological(
                (self.W.sub(0).sub(1), V1_sub), self.fdim, facets_y
            )
            self.bcs.append(fem.dirichletbc(uy_zero, dofs_y, self.W.sub(0).sub(1)))

        # ---- z = 0 : u_z = 0 (symmetry plane) ------------------------- #
        facets_z0 = _locate_facets(lambda x: np.isclose(x[2], 0.0, atol=tol))
        V2_sub, _ = self.W.sub(0).sub(2).collapse()
        uz_zero = fem.Function(V2_sub)
        uz_zero.x.array[:] = 0.0
        dofs_z0 = fem.locate_dofs_topological(
            (self.W.sub(0).sub(2), V2_sub), self.fdim, facets_z0
        )
        self.bcs.append(fem.dirichletbc(uz_zero, dofs_z0, self.W.sub(0).sub(2)))

        # ---- x = a : p = 0 (drained edge) ----------------------------- #
        drained_facets = _locate_facets(lambda x: np.isclose(x[0], a, atol=tol))
        Q_sub, _ = self.W.sub(1).collapse()
        p_zero = fem.Function(Q_sub)
        p_zero.x.array[:] = 0.0
        dofs_p = fem.locate_dofs_topological(
            (self.W.sub(1), Q_sub), self.fdim, drained_facets
        )
        self.bcs.append(fem.dirichletbc(p_zero, dofs_p, self.W.sub(1)))

        # ---- z = b : u_z = plate settlement (time-dependent) ---------- #
        plate_facets = _locate_facets(lambda x: np.isclose(x[2], b, atol=tol))
        self.plate_uz = fem.Function(V2_sub)
        self.plate_uz.x.array[:] = float(
            self.model.displacement_uz(self.t_offset)
            if self.t_offset > 0.0
            else self.model.uz_undrained(b)
        )
        dofs_plate = fem.locate_dofs_topological(
            (self.W.sub(0).sub(2), V2_sub), self.fdim, plate_facets
        )
        self.bcs.append(
            fem.dirichletbc(self.plate_uz, dofs_plate, self.W.sub(0).sub(2))
        )

        self.drained_facets = drained_facets
        self.plate_facets = plate_facets

    # ------------------------------------------------------------------ #
    # Extension-contract overrides
    # ------------------------------------------------------------------ #

    def _neumann_form(self, v, ds):
        """No traction anywhere: the load enters through the plate BC."""
        return None

    def _build_facet_tags(self):
        """Tag drained edge x=a as 1 and the plate z=b as 2."""
        indices = np.concatenate(
            [self.drained_facets, self.plate_facets]
        ).astype(np.int32)
        markers = np.concatenate(
            [
                np.full(len(self.drained_facets), 1, dtype=np.int32),
                np.full(len(self.plate_facets), 2, dtype=np.int32),
            ]
        )
        order = np.argsort(indices)
        return dmesh.meshtags(
            self.domain, self.fdim, indices[order], markers[order]
        )

    def set_initial_conditions(self) -> None:
        """Impose the undrained response (or a restart state) in wh_n."""
        if self.restart_state is not None:
            arr = np.asarray(self.restart_state, dtype=self.wh_n.x.array.dtype)
            if arr.shape != self.wh_n.x.array.shape:
                raise ValueError(
                    f"restart_state has shape {arr.shape}, expected "
                    f"{self.wh_n.x.array.shape} (mesh/space mismatch)"
                )
            self.wh_n.x.array[:] = arr
            self.wh_n.x.scatter_forward()
            return

        # Uniform undrained pressure p0
        Q_sub, Q_map = self.W.sub(1).collapse()
        p_init = fem.Function(Q_sub)
        p_init.x.array[:] = self.model.initial_pressure()
        self.wh_n.x.array[Q_map] = p_init.x.array

        # Undrained elastic displacement (linear in x and z)
        V_sub, V_map = self.W.sub(0).collapse()
        u_init = fem.Function(V_sub)
        cx = float(self.model.ux_undrained(1.0))  # F nu_u / (2 G a)
        cz = float(self.model.uz_undrained(1.0))  # -F (1 - nu_u) / (2 G a)
        u_init.interpolate(
            lambda x: np.vstack(
                (cx * x[0], np.zeros(x.shape[1], dtype=x.dtype), cz * x[2])
            )
        )
        self.wh_n.x.array[V_map] = u_init.x.array

        self.wh_n.x.scatter_forward()

    # ------------------------------------------------------------------ #
    # Time-dependent plate BC
    # ------------------------------------------------------------------ #

    def update_plate_displacement(self, t_global: float) -> None:
        """Set the plate Dirichlet value to the analytical u_z(b, t_global)."""
        self.plate_uz.x.array[:] = float(self.model.displacement_uz(t_global))

    # ------------------------------------------------------------------ #
    # Post-processing helpers
    # ------------------------------------------------------------------ #

    def collapsed_pressure_space(self):
        """Collapsed P1 pressure space (cached)."""
        if self._Q_collapsed is None:
            self._Q_collapsed, _ = self.W.sub(1).collapse()
        return self._Q_collapsed

    def pressure_function(self, p_array: np.ndarray | None = None) -> fem.Function:
        """Wrap a stored per-step pressure array in a Function.

        The arrays stored by :meth:`BiotSolver.solve` come from
        ``wh.sub(1).collapse()``; collapsing is deterministic for a given
        mesh, so the DOF ordering matches a fresh collapsed space.
        """
        f = fem.Function(self.collapsed_pressure_space())
        if p_array is None:
            f.x.array[:] = self.wh.sub(1).collapse().x.array
        else:
            if len(p_array) != len(f.x.array):
                raise ValueError(
                    f"pressure array length {len(p_array)} != collapsed "
                    f"space size {len(f.x.array)}"
                )
            f.x.array[:] = p_array
        f.x.scatter_forward()
        return f

    def eval_pressure_at_points(
        self, points: np.ndarray, p_array: np.ndarray | None = None
    ) -> np.ndarray:
        """Evaluate pressure at (n, 3) physical points (NaN if not found)."""
        from dolfinx.geometry import (
            bb_tree,
            compute_colliding_cells,
            compute_collisions_points,
        )

        pts = np.ascontiguousarray(np.asarray(points, dtype=np.float64))
        f = self.pressure_function(p_array)

        if self._bb_tree is None:
            self._bb_tree = bb_tree(self.domain, self.tdim)
        candidates = compute_collisions_points(self._bb_tree, pts)
        colliding = compute_colliding_cells(self.domain, candidates, pts)

        vals = np.full(len(pts), np.nan)
        for i in range(len(pts)):
            cells = colliding.links(i)
            if len(cells) > 0:
                vals[i] = float(f.eval(pts[i].reshape(1, 3), [cells[0]]).flat[0])
        return vals
