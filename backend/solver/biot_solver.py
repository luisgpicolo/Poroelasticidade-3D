"""
3D Biot Poroelasticity Solver using FEniCSx/DOLFINx

Solves the coupled system:
  - Momentum: div(sigma') - alpha * grad(p) + f = 0  (quasi-static equilibrium)
  - Mass conservation: (1/M) dp/dt + alpha * div(du/dt) - div(k/mu * grad(p)) = psi

Discretization:
  - Taylor-Hood P2-P1 mixed elements (quadratic displacement, linear pressure)
  - Backward Euler time integration (implicit, unconditionally stable)
  - Monolithic coupling (both fields solved simultaneously)

Boundary conditions (drained consolidation):
  - Bottom face (z=0): compression sigma_zz = -P0, DRAINED (p=0)
  - Top face (z=H): FIXED (u=0), IMPERMEABLE (dp/dn=0)
  - Lateral faces: ROLLER (no normal displacement), IMPERMEABLE (dp/dn=0)
"""

from __future__ import annotations

import logging
import time as _time
from collections.abc import Callable
from typing import Any

import basix
import numpy as np
import ufl
from dolfinx import default_scalar_type, fem, io
from dolfinx import mesh as dmesh
from dolfinx.fem.petsc import apply_lifting, assemble_matrix, assemble_vector, set_bc
from mpi4py import MPI
from petsc4py import PETSc

from solver.material import PoroelasticMaterial
from solver.mesh_generator import create_box_mesh

logger = logging.getLogger(__name__)


class BiotSolver:
    """Monolithic Biot poroelasticity solver (3-D, FEniCSx).

    Parameters
    ----------
    params : dict
        Configuration dictionary.  Expected keys:

        - ``material`` : :class:`PoroelasticMaterial`
        - ``geometry`` : ``{"lx", "ly", "lz"}``
        - ``mesh``     : ``{"element_type", "n_elements"}``
        - ``time``     : ``{"T", "num_steps", "dt"}``
        - ``loading``  : ``{"P0"}``
    """

    # ------------------------------------------------------------------ #
    # Construction
    # ------------------------------------------------------------------ #

    def __init__(self, params: dict) -> None:
        self.params = params
        self.mat: PoroelasticMaterial = params["material"]
        self.geom: dict = params["geometry"]
        self.mesh_cfg: dict = params["mesh"]
        self.time_cfg: dict = params["time"]
        self.loading: dict = params["loading"]

        self.comm = MPI.COMM_WORLD
        self.rank = self.comm.rank

        # Will be populated by the setup methods
        self.domain: dmesh.Mesh | None = None
        self.V: fem.FunctionSpace | None = None  # displacement
        self.Q: fem.FunctionSpace | None = None  # pressure
        self.W: fem.FunctionSpace | None = None  # mixed
        self.bcs: list = []
        self.a_form = None
        self.L_form = None

        # Solution fields
        self.wh: fem.Function | None = None    # mixed solution at t_{n+1}
        self.wh_n: fem.Function | None = None  # mixed solution at t_n

        # Optional hook called at the beginning of every time step, right
        # after ``t += dt`` and BEFORE the RHS is re-assembled.  Signature:
        # ``hook(solver, step, t)``.  Used e.g. to update the values of
        # Functions backing time-dependent Dirichlet BCs.
        self.pre_step_hook: Callable[[BiotSolver, int, float], None] | None = None

        # Storage for time-history results
        self.results: list[dict] = []

    # ------------------------------------------------------------------ #
    # Mesh
    # ------------------------------------------------------------------ #

    def create_mesh(self) -> None:
        """Create the computational mesh."""
        self.domain = create_box_mesh(
            lx=self.geom["lx"],
            ly=self.geom["ly"],
            lz=self.geom["lz"],
            element_type=self.mesh_cfg["element_type"],
            n_elements=self.mesh_cfg["n_elements"],
            comm=self.comm,
        )
        self.tdim = self.domain.topology.dim
        self.fdim = self.tdim - 1
        self.domain.topology.create_connectivity(self.fdim, self.tdim)

    # ------------------------------------------------------------------ #
    # Function spaces (Taylor-Hood P2/P1)
    # ------------------------------------------------------------------ #

    def setup_function_spaces(self) -> None:
        """Create Taylor-Hood P2-P1 mixed function space."""
        cell_type = self.domain.topology.cell_type
        cell_name = cell_type.name

        # Displacement: vector Lagrange P2
        P2_el = basix.ufl.element(
            "Lagrange", cell_name, 2, shape=(3,)
        )
        # Pressure: scalar Lagrange P1
        P1_el = basix.ufl.element(
            "Lagrange", cell_name, 1
        )

        mixed_el = basix.ufl.mixed_element([P2_el, P1_el])
        self.W = fem.functionspace(self.domain, mixed_el)

        # Subspaces (for BCs and post-processing)
        self.V, self.V_map = self.W.sub(0), self.W.sub(0)
        self.Q, self.Q_map = self.W.sub(1), self.W.sub(1)

        # Solution functions
        self.wh = fem.Function(self.W, name="solution")
        self.wh_n = fem.Function(self.W, name="solution_prev")

    # ------------------------------------------------------------------ #
    # Boundary conditions
    # ------------------------------------------------------------------ #

    def apply_boundary_conditions(self) -> None:
        """Apply boundary conditions for drained consolidation.

        Bottom (z=0): sigma_zz = -P0 (Neumann, applied in weak form), p = 0 (Dirichlet).
        Top (z=H):    u = 0 (Dirichlet), dp/dn = 0 (natural / do nothing).
        Lateral faces: roller (u_n = 0), dp/dn = 0 (natural).
        """
        lx = self.geom["lx"]
        ly = self.geom["ly"]
        lz = self.geom["lz"]
        tol = 1.0e-10 * min(lx, ly, lz)

        self.bcs = []

        # ---- helpers ------------------------------------------------- #
        def _locate_facets(predicate):
            return dmesh.locate_entities_boundary(
                self.domain, self.fdim, predicate
            )

        # ---- Bottom face (z = 0) : p = 0  (drained) ----------------- #
        bottom_facets = _locate_facets(
            lambda x: np.isclose(x[2], 0.0, atol=tol)
        )
        Q_sub, Q_sub_map = self.W.sub(1).collapse()
        p_zero = fem.Function(Q_sub)
        p_zero.x.array[:] = 0.0
        bottom_p_dofs = fem.locate_dofs_topological(
            (self.W.sub(1), Q_sub), self.fdim, bottom_facets
        )
        self.bcs.append(
            fem.dirichletbc(p_zero, bottom_p_dofs, self.W.sub(1))
        )

        # ---- Top face (z = lz) : u = 0  (fixed) --------------------- #
        top_facets = _locate_facets(
            lambda x: np.isclose(x[2], lz, atol=tol)
        )
        V_sub, V_sub_map = self.W.sub(0).collapse()
        u_zero = fem.Function(V_sub)
        u_zero.x.array[:] = 0.0
        top_u_dofs = fem.locate_dofs_topological(
            (self.W.sub(0), V_sub), self.fdim, top_facets
        )
        self.bcs.append(
            fem.dirichletbc(u_zero, top_u_dofs, self.W.sub(0))
        )

        # ---- Lateral faces: roller (no normal displacement) ---------- #
        # x = 0 face : u_x = 0
        facets_x0 = _locate_facets(
            lambda x: np.isclose(x[0], 0.0, atol=tol)
        )
        V0_sub, _ = self.W.sub(0).sub(0).collapse()
        ux_zero = fem.Function(V0_sub)
        ux_zero.x.array[:] = 0.0
        dofs_x0 = fem.locate_dofs_topological(
            (self.W.sub(0).sub(0), V0_sub), self.fdim, facets_x0
        )
        self.bcs.append(
            fem.dirichletbc(ux_zero, dofs_x0, self.W.sub(0).sub(0))
        )

        # x = lx face : u_x = 0
        facets_xlx = _locate_facets(
            lambda x: np.isclose(x[0], lx, atol=tol)
        )
        dofs_xlx = fem.locate_dofs_topological(
            (self.W.sub(0).sub(0), V0_sub), self.fdim, facets_xlx
        )
        self.bcs.append(
            fem.dirichletbc(ux_zero, dofs_xlx, self.W.sub(0).sub(0))
        )

        # y = 0 face : u_y = 0
        facets_y0 = _locate_facets(
            lambda x: np.isclose(x[1], 0.0, atol=tol)
        )
        V1_sub, _ = self.W.sub(0).sub(1).collapse()
        uy_zero = fem.Function(V1_sub)
        uy_zero.x.array[:] = 0.0
        dofs_y0 = fem.locate_dofs_topological(
            (self.W.sub(0).sub(1), V1_sub), self.fdim, facets_y0
        )
        self.bcs.append(
            fem.dirichletbc(uy_zero, dofs_y0, self.W.sub(0).sub(1))
        )

        # y = ly face : u_y = 0
        facets_yly = _locate_facets(
            lambda x: np.isclose(x[1], ly, atol=tol)
        )
        dofs_yly = fem.locate_dofs_topological(
            (self.W.sub(0).sub(1), V1_sub), self.fdim, facets_yly
        )
        self.bcs.append(
            fem.dirichletbc(uy_zero, dofs_yly, self.W.sub(0).sub(1))
        )

        # ---- Store tagged bottom facets for the Neumann integral ----- #
        self.bottom_facets = bottom_facets

    # ------------------------------------------------------------------ #
    # Extension points (overridable by benchmark subclasses)
    # ------------------------------------------------------------------ #

    def _build_facet_tags(self) -> dmesh.MeshTags:
        """Build facet tags used by boundary (``ds``) integrals.

        Default behaviour: tag the bottom facets located by the default
        :meth:`apply_boundary_conditions` with marker ``1``.  Subclasses
        override this to mark their own boundary subdomains.  Robust to
        ``self.bottom_facets`` not being defined (returns empty tags), so
        subclasses that override :meth:`apply_boundary_conditions` without
        setting ``bottom_facets`` still work.
        """
        facets = getattr(self, "bottom_facets", None)
        if facets is None:
            facets = np.array([], dtype=np.int32)
        facet_indices = np.sort(np.asarray(facets, dtype=np.int32))
        facet_markers = np.full_like(facet_indices, 1, dtype=np.int32)
        return dmesh.meshtags(
            self.domain,
            self.fdim,
            facet_indices,
            facet_markers,
        )

    def _neumann_form(self, v, ds):
        """Return the Neumann (traction) contribution to the RHS, or ``None``.

        Default behaviour: applied traction ``t = +P0 * e_z`` on the bottom
        face (tag 1 in :meth:`_build_facet_tags`).  The outward normal on
        the bottom face points in ``-z``, so this is the load pointing
        *into* the domain.  Subclasses override this to apply their own
        traction terms; return ``None`` for no Neumann contribution.
        """
        P0 = fem.Constant(
            self.domain, default_scalar_type(self.loading["P0"])
        )
        # Store the constant for possible later update
        self._P0_const = P0
        traction = ufl.as_vector([0.0, 0.0, P0])
        return ufl.inner(traction, v) * ds(1)

    def set_initial_conditions(self) -> None:
        """Set the initial state ``wh_n``.  Default: no-op (zero state).

        Called by :meth:`run_pipeline` between
        :meth:`apply_boundary_conditions` and :meth:`assemble_system`.
        Subclasses override this to impose e.g. an undrained initial
        pressure/displacement, writing into the mixed-space array via the
        collapse maps::

            Q_sub, Q_map = self.W.sub(1).collapse()
            f = fem.Function(Q_sub)
            f.interpolate(expr)
            self.wh_n.x.array[Q_map] = f.x.array

        (analogously for ``W.sub(0)`` with the displacement).
        """

    # ------------------------------------------------------------------ #
    # Variational form assembly
    # ------------------------------------------------------------------ #

    def assemble_system(self) -> None:
        """Build the bilinear and linear forms for the monolithic Biot system."""

        # Material parameters as UFL constants
        lam = fem.Constant(self.domain, default_scalar_type(self.mat.lame_lambda))
        mu = fem.Constant(self.domain, default_scalar_type(self.mat.lame_mu))
        alpha = fem.Constant(self.domain, default_scalar_type(self.mat.alpha))
        M_inv = fem.Constant(
            self.domain, default_scalar_type(1.0 / self.mat.biot_modulus)
        )
        kappa = fem.Constant(
            self.domain,
            default_scalar_type(self.mat.hydraulic_conductivity),
        )
        dt = fem.Constant(
            self.domain, default_scalar_type(self.time_cfg["dt"])
        )

        # Body force and source (both zero for consolidation)
        f = fem.Constant(self.domain, default_scalar_type((0.0, 0.0, 0.0)))
        psi = fem.Constant(self.domain, default_scalar_type(0.0))

        # Trial and test functions
        (u, p) = ufl.TrialFunctions(self.W)
        (v, q) = ufl.TestFunctions(self.W)

        # Previous-step fields
        u_n, p_n = ufl.split(self.wh_n)

        # Strain / stress helpers
        def epsilon(w):
            return ufl.sym(ufl.grad(w))

        def sigma_eff(w):
            return lam * ufl.tr(epsilon(w)) * ufl.Identity(3) + 2.0 * mu * epsilon(w)

        # ---- Measures ------------------------------------------------ #
        dx = ufl.Measure("dx", domain=self.domain)

        # Facet tags for the Neumann (traction) boundary integrals
        facet_tag = self._build_facet_tags()
        ds = ufl.Measure("ds", domain=self.domain, subdomain_data=facet_tag)

        # ---- Bilinear form  a(w, v) --------------------------------- #
        a = (
            ufl.inner(sigma_eff(u), epsilon(v)) * dx
            - alpha * p * ufl.div(v) * dx
            + M_inv * p * q / dt * dx
            + alpha * ufl.div(u) * q / dt * dx
            + kappa * ufl.inner(ufl.grad(p), ufl.grad(q)) * dx
        )

        # ---- Linear form  L(v) -------------------------------------- #
        L = (
            ufl.inner(f, v) * dx
            + psi * q * dx
            + M_inv * p_n * q / dt * dx
            + alpha * ufl.div(u_n) * q / dt * dx
        )

        # Traction (Neumann) term — default: +P0*e_z on the bottom face.
        neumann = self._neumann_form(v, ds)
        if neumann is not None:
            L = L + neumann

        self.a_form = fem.form(a)
        self.L_form = fem.form(L)

        # Store constant for possible later update (self._P0_const is set
        # by the default _neumann_form implementation).
        self._dt_const = dt

    # ------------------------------------------------------------------ #
    # Time-stepping solver
    # ------------------------------------------------------------------ #

    def solve(
        self,
        callback: Callable[..., Any] | None = None,
    ) -> list[dict]:
        """Run the backward-Euler time-stepping loop.

        Parameters
        ----------
        callback : callable, optional
            ``callback(step, time, u_array, p_array, info)`` called after
            every successfully converged time step.

        Returns
        -------
        list[dict]
            Per-step result dictionaries (time, displacement, pressure, ...).
        """
        num_steps = self.time_cfg["num_steps"]
        dt_val = self.time_cfg["dt"]

        # Pre-allocate PETSc matrix and vector
        A = assemble_matrix(self.a_form, bcs=self.bcs)
        A.assemble()
        b = assemble_vector(self.L_form)

        # Configure KSP (PETSc linear solver)
        solver = PETSc.KSP().create(self.comm)
        solver.setOperators(A)
        solver.setType(PETSc.KSP.Type.PREONLY)
        pc = solver.getPC()
        pc.setType(PETSc.PC.Type.LU)
        pc.setFactorSolverType("mumps")
        solver.setUp()

        self.results = []

        t = 0.0
        for step in range(1, num_steps + 1):
            t += dt_val

            # Pre-step hook (e.g. update time-dependent Dirichlet BC values)
            # — runs BEFORE the RHS re-assembly below.
            if self.pre_step_hook is not None:
                self.pre_step_hook(self, step, t)

            wall0 = _time.perf_counter()

            # Re-assemble RHS (depends on wh_n which changes every step)
            with b.localForm() as b_local:
                b_local.set(0.0)
            assemble_vector(b, self.L_form)
            apply_lifting(b, [self.a_form], bcs=[self.bcs])
            b.ghostUpdate(
                addv=PETSc.InsertMode.ADD, mode=PETSc.ScatterMode.REVERSE
            )
            set_bc(b, self.bcs)

            # The matrix is constant (linear problem) — no need to
            # reassemble every step unless dt changes.

            solver.solve(b, self.wh.x.petsc_vec)
            reason = int(solver.getConvergedReason())
            if reason <= 0:
                solver.destroy()
                A.destroy()
                b.destroy()
                raise RuntimeError(f"PETSc failed at step {step}: convergence reason {reason}")
            self.wh.x.scatter_forward()
            if not np.isfinite(self.wh.x.array).all():
                raise RuntimeError(f"Non-finite FEM solution at step {step}")
            residual = b.duplicate()
            A.mult(self.wh.x.petsc_vec, residual)
            residual.axpy(-1.0, b)
            relative_residual = residual.norm() / max(b.norm(), 1e-300)
            residual.destroy()

            wall_time = _time.perf_counter() - wall0

            # --- Extract sub-functions for output --------------------- #
            u_sub = self.wh.sub(0).collapse()
            p_sub = self.wh.sub(1).collapse()

            info = {
                "step": step,
                "time": t,
                "wall_time": wall_time,
                "ksp_iterations": solver.getIterationNumber(),
                "converged_reason": reason,
                "relative_residual": float(relative_residual),
            }

            self.results.append(
                {
                    "step": step,
                    "time": t,
                    "u": u_sub.x.array.copy(),
                    "p": p_sub.x.array.copy(),
                    "info": info,
                }
            )

            if self.rank == 0 and step % max(1, num_steps // 20) == 0:
                p_max = np.max(np.abs(p_sub.x.array))
                u_max = np.max(np.abs(u_sub.x.array))
                # Logged, not printed: Celery redirects worker stdout and used
                # to tag every one of these lines as WARNING, burying real ones.
                logger.info(
                    "  Step %5d/%d  t=%.4e  |u|_max=%.4e  |p|_max=%.4e  wall=%.3fs",
                    step,
                    num_steps,
                    t,
                    u_max,
                    p_max,
                    wall_time,
                )

            if callback is not None:
                callback(step, t, u_sub.x.array, p_sub.x.array, info)

            # Advance: w_{n} <- w_{n+1}
            self.wh_n.x.array[:] = self.wh.x.array[:]
            self.wh_n.x.scatter_forward()

        solver.destroy()
        A.destroy()
        b.destroy()

        return self.results

    # ------------------------------------------------------------------ #
    # Post-processing helpers
    # ------------------------------------------------------------------ #

    def extract_probe_line(
        self, x: float, y: float, n_points: int = 50
    ) -> dict:
        """Extract displacement and pressure along a vertical line at (x, y).

        Parameters
        ----------
        x, y : float
            Horizontal coordinates of the probe line.
        n_points : int
            Number of sample points along z.

        Returns
        -------
        dict
            ``{"z": [...], "ux": [...], "uy": [...], "uz": [...], "p": [...]}``.
        """
        lz = self.geom["lz"]
        z_vals = np.linspace(0.0, lz, n_points)
        points = np.zeros((3, n_points))
        points[0, :] = x
        points[1, :] = y
        points[2, :] = z_vals

        u_sub = self.wh.sub(0).collapse()
        p_sub = self.wh.sub(1).collapse()

        # Build bounding-box tree for point evaluation
        from dolfinx.geometry import bb_tree, compute_colliding_cells, compute_collisions_points

        bb = bb_tree(self.domain, self.tdim)
        cell_candidates = compute_collisions_points(bb, points.T)
        colliding = compute_colliding_cells(self.domain, cell_candidates, points.T)

        ux = np.full(n_points, np.nan)
        uy = np.full(n_points, np.nan)
        uz = np.full(n_points, np.nan)
        p_arr = np.full(n_points, np.nan)

        for i in range(n_points):
            cells = colliding.links(i)
            if len(cells) > 0:
                cell = cells[0]
                pt = points[:, i].reshape(1, 3)
                # eval() returns a 1-D array for a single point in
                # DOLFINx 0.9 — flatten to be shape-robust.
                u_val = np.asarray(u_sub.eval(pt, [cell])).reshape(-1)
                p_val = np.asarray(p_sub.eval(pt, [cell])).reshape(-1)
                ux[i] = u_val[0]
                uy[i] = u_val[1]
                uz[i] = u_val[2]
                p_arr[i] = p_val[0]

        return {
            "z": z_vals.tolist(),
            "ux": ux.tolist(),
            "uy": uy.tolist(),
            "uz": uz.tolist(),
            "p": p_arr.tolist(),
        }

    # ------------------------------------------------------------------ #
    # XDMF / HDF5 export
    # ------------------------------------------------------------------ #

    def export_results(self, filename: str = "results/biot") -> None:
        """Export the last computed solution to XDMF.

        Two files are written:
          - ``<filename>_displacement.xdmf``
          - ``<filename>_pressure.xdmf``
        """
        u_sub = self.wh.sub(0).collapse()
        p_sub = self.wh.sub(1).collapse()

        u_sub.name = "displacement"
        p_sub.name = "pressure"

        try:
            with io.XDMFFile(self.comm, f"{filename}_displacement.xdmf", "w") as xf:
                xf.write_mesh(self.domain)
                xf.write_function(u_sub)
        except RuntimeError:
            # XDMF requires the function degree to match the mesh geometry
            # (linear for create_box) — interpolate P2 onto vector P1.
            V1 = fem.functionspace(self.domain, ("Lagrange", 1, (3,)))
            u1 = fem.Function(V1)
            u1.name = "displacement"
            u1.interpolate(u_sub)
            with io.XDMFFile(self.comm, f"{filename}_displacement.xdmf", "w") as xf:
                xf.write_mesh(self.domain)
                xf.write_function(u1)

        with io.XDMFFile(self.comm, f"{filename}_pressure.xdmf", "w") as xf:
            xf.write_mesh(self.domain)
            xf.write_function(p_sub)

        if self.rank == 0:
            print(f"Results exported to {filename}_displacement.xdmf and {filename}_pressure.xdmf")

    # ------------------------------------------------------------------ #
    # Full pipeline convenience
    # ------------------------------------------------------------------ #

    def run_pipeline(self, callback=None) -> list[dict]:
        """Execute the full solve pipeline: mesh -> spaces -> BCs -> forms -> solve."""
        if self.rank == 0:
            print("=" * 60)
            print("Biot Poroelasticity Solver — FEniCSx")
            print("=" * 60)
            print(self.mat.summary())
            print(f"\nGeometry  : {self.geom}")
            print(f"Mesh      : {self.mesh_cfg}")
            print(f"Time      : T={self.time_cfg['T']}, "
                  f"steps={self.time_cfg['num_steps']}, "
                  f"dt={self.time_cfg['dt']:.4e}")
            print(f"Loading   : P0={self.loading['P0']:.4e} Pa")
            print("-" * 60)

        self.create_mesh()
        self.setup_function_spaces()
        self.apply_boundary_conditions()
        self.set_initial_conditions()
        self.assemble_system()

        if self.rank == 0:
            ndofs = self.W.dofmap.index_map.size_global * self.W.dofmap.index_map_bs
            print(f"Total DOFs: {ndofs}")
            print("-" * 60)

        results = self.solve(callback=callback)

        if self.rank == 0:
            print("-" * 60)
            print("Solver finished.")

        return results
