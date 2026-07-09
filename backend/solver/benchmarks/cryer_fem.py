"""
Cryer benchmark FEM solver — a BiotSolver subclass (requires dolfinx).

Models one octant (x, y, z >= 0) of the Cryer sphere of radius R; the
three coordinate planes are symmetry planes of the full problem.

Mesh
----
Unstructured tetrahedra from gmsh (see cryer_mesh.py), imported with the
physical facet tags

    1 : curved spherical surface, 2/3/4 : symmetry planes x/y/z = 0.

``create_mesh`` is a full override of the box-mesh default: it stores
``self.domain``, ``self.tdim``, ``self.fdim``, creates the facet-to-cell
connectivity (mirroring the base class) and keeps the gmsh facet tags for
the boundary integrals.  A prebuilt ``(domain, cell_tags, facet_tags)``
triple can be passed through ``params["cryer"]["mesh_data"]`` so that
chained restart stages reuse the IDENTICAL mesh object (bitwise-identical
DOF layout).

Boundary conditions
-------------------
- x = 0 : u_x = 0 (symmetry), zero flux (natural).  Located by
  coordinate with np.isclose (planes are exact geometric planes).
- y = 0 : u_y = 0 (symmetry), zero flux (natural).
- z = 0 : u_z = 0 (symmetry), zero flux (natural).
- curved surface (gmsh physical tag 1, located by MARKER, not geometry):
  p = 0 (drained, Dirichlet) and traction -P0*n (Neumann, applied through
  the ``_neumann_form`` contract hook with ufl.FacetNormal).

Initial condition (``set_initial_conditions`` contract hook)
------------------------------------------------------------
Undrained instantaneous response (closed-form, see cryer_analytical.py):
    p(r, 0+)  = p0 = B * P0                    (uniform, Skempton)
    u(x, 0+)  = -P0/(3 K_u) * x                (uniform radial contraction,
                                                linear field, interpolable)
Written into ``wh_n`` through the collapsed-subspace maps.

Time-step restarts
------------------
``params["cryer"]["restart_state"]`` may hold the mixed solution array of
a previous run on the SAME mesh; combined with
``params["cryer"]["t_offset"]`` this lets the runner chain stages with
progressively larger uniform dt (a geometrically growing dt sequence at
the start, where the undrained-to-drained transient dominates the
backward-Euler error) while staying on the fixed-dt BiotSolver contract.

Extension contract used (implemented in solver/biot_solver.py):
  - ``pre_step_hook(solver, step, t)`` (unused here: BCs are constant);
  - ``_neumann_form(v, ds)`` -> traction term or None;
  - ``_build_facet_tags()`` -> facet meshtags;
  - ``set_initial_conditions()`` called between apply_boundary_conditions()
    and assemble_system() in run_pipeline().
"""

from __future__ import annotations

import numpy as np
import ufl
from dolfinx import default_scalar_type, fem
from dolfinx import mesh as dmesh

from solver.benchmarks.cryer_analytical import CryerAnalytical
from solver.benchmarks.cryer_mesh import (
    SURFACE_TAG,
    build_octant_mesh,
)
from solver.biot_solver import BiotSolver

__all__ = ["CryerBiotSolver"]

_CONTRACT_ATTRS = (
    "set_initial_conditions",
    "_neumann_form",
    "_build_facet_tags",
)


class CryerBiotSolver(BiotSolver):
    """BiotSolver specialisation for the Cryer sphere benchmark (octant).

    Parameters
    ----------
    params : dict
        Standard BiotSolver configuration plus a ``"cryer"`` entry:

        - ``model`` : :class:`CryerAnalytical` (provides R, B, K_u, ...);
        - ``h`` : float, characteristic mesh size (m), used when no
          prebuilt mesh is given;
        - ``mesh_data`` : optional ``(domain, cell_tags, facet_tags)``
          triple from :func:`build_octant_mesh` (REQUIRED for chained
          restart stages so the DOF layout is identical);
        - ``t_offset`` : float, global time at the start of this run
          (default 0.0);
        - ``restart_state`` : optional mixed-space array (``wh.x.array``)
          from a previous run on the identical mesh, used instead of the
          undrained initial condition.

        ``params["loading"]["P0"]`` is the surface compression magnitude
        (Pa) and must match ``model.P0``.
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
        if "pre_step_hook" not in vars(self):
            raise RuntimeError(
                "BiotSolver.__init__ did not define the pre_step_hook "
                "attribute — the extension contract is not available."
            )

        cfg = params.get("cryer")
        if cfg is None or "model" not in cfg:
            raise ValueError("params['cryer']['model'] (CryerAnalytical) required")
        self.model: CryerAnalytical = cfg["model"]
        self.h: float | None = cfg.get("h")
        self.mesh_data = cfg.get("mesh_data")
        self.t_offset: float = float(cfg.get("t_offset", 0.0))
        self.restart_state = cfg.get("restart_state")

        if self.mesh_data is None and self.h is None:
            raise ValueError(
                "params['cryer'] must provide either 'mesh_data' or 'h'"
            )
        if abs(self.loading["P0"] - self.model.P0) > 1e-12 * abs(self.model.P0):
            raise ValueError(
                f"loading P0={self.loading['P0']} must equal "
                f"model.P0={self.model.P0}"
            )

        self.R: float = self.model.R
        self._facet_tags = None
        self._cell_tags = None
        self.surface_facets: np.ndarray | None = None
        self._Q_collapsed = None
        self._bb_tree = None

    # ------------------------------------------------------------------ #
    # Mesh (full override: gmsh sphere octant instead of a box)
    # ------------------------------------------------------------------ #

    def create_mesh(self) -> None:
        """Create (or adopt) the sphere-octant mesh and keep its tags."""
        if self.mesh_data is not None:
            self.domain, self._cell_tags, self._facet_tags = self.mesh_data
        else:
            self.domain, self._cell_tags, self._facet_tags = build_octant_mesh(
                R=self.R, h=self.h, comm=self.comm
            )
        self.tdim = self.domain.topology.dim
        self.fdim = self.tdim - 1
        self.domain.topology.create_connectivity(self.fdim, self.tdim)

    # ------------------------------------------------------------------ #
    # Boundary conditions (full override of the Terzaghi-style defaults)
    # ------------------------------------------------------------------ #

    def apply_boundary_conditions(self) -> None:
        """Cryer octant BCs (see module docstring)."""
        R = self.R
        tol = 1.0e-8 * R

        self.bcs = []

        def _locate_facets(predicate):
            return dmesh.locate_entities_boundary(self.domain, self.fdim, predicate)

        # ---- x = 0 : u_x = 0 (symmetry plane, located by coordinate) -- #
        facets_x0 = _locate_facets(lambda x: np.isclose(x[0], 0.0, atol=tol))
        V0_sub, _ = self.W.sub(0).sub(0).collapse()
        ux_zero = fem.Function(V0_sub)
        ux_zero.x.array[:] = 0.0
        dofs_x0 = fem.locate_dofs_topological(
            (self.W.sub(0).sub(0), V0_sub), self.fdim, facets_x0
        )
        self.bcs.append(fem.dirichletbc(ux_zero, dofs_x0, self.W.sub(0).sub(0)))

        # ---- y = 0 : u_y = 0 (symmetry plane) ------------------------- #
        facets_y0 = _locate_facets(lambda x: np.isclose(x[1], 0.0, atol=tol))
        V1_sub, _ = self.W.sub(0).sub(1).collapse()
        uy_zero = fem.Function(V1_sub)
        uy_zero.x.array[:] = 0.0
        dofs_y0 = fem.locate_dofs_topological(
            (self.W.sub(0).sub(1), V1_sub), self.fdim, facets_y0
        )
        self.bcs.append(fem.dirichletbc(uy_zero, dofs_y0, self.W.sub(0).sub(1)))

        # ---- z = 0 : u_z = 0 (symmetry plane) ------------------------- #
        facets_z0 = _locate_facets(lambda x: np.isclose(x[2], 0.0, atol=tol))
        V2_sub, _ = self.W.sub(0).sub(2).collapse()
        uz_zero = fem.Function(V2_sub)
        uz_zero.x.array[:] = 0.0
        dofs_z0 = fem.locate_dofs_topological(
            (self.W.sub(0).sub(2), V2_sub), self.fdim, facets_z0
        )
        self.bcs.append(fem.dirichletbc(uz_zero, dofs_z0, self.W.sub(0).sub(2)))

        # ---- curved surface : p = 0 (drained, located by gmsh MARKER) - #
        surface_facets = self._facet_tags.find(SURFACE_TAG)
        Q_sub, _ = self.W.sub(1).collapse()
        p_zero = fem.Function(Q_sub)
        p_zero.x.array[:] = 0.0
        dofs_p = fem.locate_dofs_topological(
            (self.W.sub(1), Q_sub), self.fdim, surface_facets
        )
        self.bcs.append(fem.dirichletbc(p_zero, dofs_p, self.W.sub(1)))

        self.surface_facets = surface_facets

    # ------------------------------------------------------------------ #
    # Extension-contract overrides
    # ------------------------------------------------------------------ #

    def _build_facet_tags(self):
        """Use the gmsh physical facet tags (curved surface = tag 1)."""
        return self._facet_tags

    def _neumann_form(self, v, ds):
        """Applied traction t = -P0 * n on the curved surface (tag 1)."""
        P0 = fem.Constant(
            self.domain, default_scalar_type(self.loading["P0"])
        )
        self._P0_const = P0
        n = ufl.FacetNormal(self.domain)
        return ufl.inner(-P0 * n, v) * ds(SURFACE_TAG)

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

        # Uniform undrained pressure p0 = B * P0 (Skempton)
        Q_sub, Q_map = self.W.sub(1).collapse()
        p_init = fem.Function(Q_sub)
        p_init.x.array[:] = self.model.initial_pressure()
        self.wh_n.x.array[Q_map] = p_init.x.array

        # Undrained uniform contraction u = -P0/(3 K_u) * x (linear field)
        V_sub, V_map = self.W.sub(0).collapse()
        u_init = fem.Function(V_sub)
        cu = -self.model.P0 / (3.0 * self.model.K_u)
        u_init.interpolate(
            lambda x: np.vstack((cu * x[0], cu * x[1], cu * x[2]))
        )
        self.wh_n.x.array[V_map] = u_init.x.array

        self.wh_n.x.scatter_forward()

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
        """Evaluate pressure at (n, 3) physical points (NaN if not found).

        Uses a bounding-box tree + colliding-cells search, the same
        pattern as :meth:`BiotSolver.extract_probe_line`.
        """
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

    def eval_pressure_center(self, p_array: np.ndarray | None = None) -> float:
        """Pressure at the sphere center (0, 0, 0) via bb_tree evaluation.

        The center is the corner vertex of the octant; if the exact-corner
        collision test misses it due to floating-point round-off, retry
        with a tiny inward nudge (the P1 pressure is continuous, so the
        value is identical to machine precision).
        """
        val = self.eval_pressure_at_points(np.zeros((1, 3)), p_array)[0]
        if np.isnan(val):
            eps = 1.0e-10 * self.R
            val = self.eval_pressure_at_points(
                np.array([[eps, eps, eps]]), p_array
            )[0]
        if np.isnan(val):
            raise RuntimeError(
                "Could not evaluate the pressure at the sphere center "
                "(bb_tree collision failed at the octant corner)"
            )
        return float(val)
