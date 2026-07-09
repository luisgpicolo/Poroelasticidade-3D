"""
Analytical solution of Cryer's problem (3-D consolidation of a sphere).

Pure numpy — importable without dolfinx.

Problem definition
------------------
A poroelastic sphere of radius R is loaded at t = 0 by a suddenly applied
uniform radial compression P0 on its outer surface r = R, which is
simultaneously fully drained (p = 0).  The instantaneous (undrained)
response is spatially uniform:

    p(r, 0+)   = p0 = B * P0                (Skempton effect)
    u_r(r, 0+) = -P0 * r / (3 * K_u)        (uniform undrained contraction)

As drainage proceeds from the surface, the outer shell consolidates and
transfers load to the still-undrained core: the pore pressure at the
CENTER first RISES above B*P0 (the Mandel-Cryer effect, the 3-D and
strongest incarnation of the non-monotonic pressure response) before
decaying to zero.

Solution
--------
References: Cryer (1963); Verruijt (2013/2016) "Theory and Problems of
Poroelasticity", Cryer's problem chapter; Wang (2000); Detournay & Cheng
(1993).  The series below is (re)derived from first principles by Laplace
transform of the spherically symmetric Biot equations and residue
summation; the derivation is summarised here because published forms use
many different parametrisations.

Spherical symmetry reduces Biot's equations to

    (lambda + 2G) d(eps)/dr = alpha dp/dr          (equilibrium)
    S dp/dt + [alpha/(lambda+2G)] A'(t) = kappa lap(p)   (storage/diffusion)

with eps = div u, (lambda+2G) eps = alpha p + A(t), and the storage
coefficient S = 1/M + alpha^2/(lambda + 2G), i.e. the consolidation
coefficient is the SAME storage form used by the Terzaghi and Mandel
validations:

    c = kappa / S = kappa M (lambda + 2G) / (lambda + 2G + alpha^2 M).

The boundary conditions p(R,t) = 0 and sigma_rr(R,t) = -P0 lead to the
characteristic (transcendental) equation for the series roots zeta_n:

    tan(zeta) = zeta / (1 - zeta^2 / eta)

    eta = 4 G alpha^2 M / ((lambda + 2G) K_u)
        = 6 (nu_u - nu) / ((1 - nu)(1 + nu_u))
        = 2 alpha B (1 - 2 nu) / (1 - nu)               (equivalent forms)

which reduces to Cryer's classical incompressible-constituent equation
tan(zeta) = 2(1-2nu) zeta / (2(1-2nu) - (1-nu) zeta^2) when alpha*B -> 1.
The three eta forms are cross-checked numerically at construction time.

Residue summation of the inverse Laplace transform gives the NORMALIZED
pressure field (T = c t / R^2, xi = r / R):

    p(xi, T)/p0 = 2 eta * sum_n  [ sin(zeta_n xi)/(xi sin zeta_n) - 1 ]
                  / (zeta_n^2 + eta^2 - 3 eta) * exp(-zeta_n^2 T)

    p_c(T)/p0   = 2 eta * sum_n  [ zeta_n/sin(zeta_n) - 1 ]
                  / (zeta_n^2 + eta^2 - 3 eta) * exp(-zeta_n^2 T)

with p0 = B*P0.  Built-in checks (run this module for the full report):
the series reproduces the Skempton limit p_c -> p0 as T -> 0+, vanishes
at the drained surface and as T -> inf, and matches an independent
finite-difference solution of the radial integro-differential system to
< 1%.  For incompressible constituents and nu = 0 the center-pressure
peak is ~1.58 (Cryer 1963); for Berea Sandstone it is ~1.10.

NOTE on backend/tests/validation/test_cryer_convergence.py
----------------------------------------------------------
The repository test file defines the SAME transcendental form
tan(zeta) = zeta/(1 - zeta^2/eta) but with

    eta_test = 2 (1-2 nu)(1+nu_u) / (3 (1-nu)(nu_u - nu)),

which does NOT reduce to Cryer's classical equation in the incompressible
limit (it does only at nu = 0) and whose series is explicitly documented
there as "unnormalized ... used to verify that the root finder works".
The physically derived eta above is therefore used for the benchmark
physics, while self-test (v) validates this module's root finder against
the repository implementation feeding BOTH the same eta value (roots agree
to < 1e-10) and documents the parametrisation difference.

Run this module directly for the self-tests:
    python backend/solver/benchmarks/cryer_analytical.py
"""

from __future__ import annotations

import numpy as np

__all__ = ["CryerAnalytical", "find_cryer_roots", "eta_repo_test_form"]


def eta_repo_test_form(nu: float, nu_u: float) -> float:
    """Eta as defined in backend/tests/validation/test_cryer_convergence.py.

    Kept only for cross-validation of the root-finding machinery (see the
    module docstring); it is NOT the parameter of the physical Cryer
    characteristic equation, which is :func:`eta_physical`.
    """
    return 2.0 * (1.0 - 2.0 * nu) * (1.0 + nu_u) / (
        3.0 * (1.0 - nu) * (nu_u - nu)
    )


def eta_physical(nu: float, nu_u: float) -> float:
    """Physical Cryer characteristic-equation parameter (Poisson form).

    eta = 6 (nu_u - nu) / ((1 - nu)(1 + nu_u)); equals
    4 G alpha^2 M / ((lambda+2G) K_u) and 2 alpha B (1-2nu)/(1-nu).
    """
    return 6.0 * (nu_u - nu) / ((1.0 - nu) * (1.0 + nu_u))


def find_cryer_roots(eta: float, n_roots: int, extra_intervals: int = 16) -> np.ndarray:
    """Positive roots of tan(zeta) = zeta / (1 - zeta^2/eta).

    Same transcendental form as the root finder in
    backend/tests/validation/test_cryer_convergence.py (self-test (v)
    checks both produce identical roots for the same eta), but bisection
    is performed on the singularity-free polynomial-trigonometric form

        g(zeta) = (eta - zeta^2) sin(zeta) - eta zeta cos(zeta) = 0

    over the intervals (n*pi, (n+1)*pi), which avoids the tan poles and
    the RHS singularity at zeta = sqrt(eta) entirely.  Intervals without
    a sign change are skipped (for eta < 2.739 — which covers the whole
    physically admissible range eta = 2 alpha B (1-2nu)/(1-nu) <= 2 —
    every interval holds exactly one root).  The lower end of the first
    interval is 0.3 to stay clear of the catastrophic cancellation of
    g ~ (eta/3 - 1) zeta^3 near zeta = 0; no physical root lies below it.
    """
    eta = float(eta)
    if eta <= 0.0:
        raise ValueError(f"eta must be positive, got {eta}")
    n_roots = int(n_roots)

    def g(z: np.ndarray) -> np.ndarray:
        return (eta - z * z) * np.sin(z) - eta * z * np.cos(z)

    n = np.arange(n_roots + extra_intervals, dtype=float)
    lo = n * np.pi + 1.0e-9
    lo[0] = 0.3
    hi = (n + 1.0) * np.pi - 1.0e-9

    g_lo = g(lo)
    g_hi = g(hi)
    has_root = g_lo * g_hi < 0.0
    lo, hi, g_lo = lo[has_root], hi[has_root], g_lo[has_root]

    for _ in range(120):
        mid = 0.5 * (lo + hi)
        g_mid = g(mid)
        same = np.sign(g_mid) == np.sign(g_lo)
        lo = np.where(same, mid, lo)
        g_lo = np.where(same, g_mid, g_lo)
        hi = np.where(same, hi, mid)

    roots = 0.5 * (lo + hi)
    if len(roots) < n_roots:
        raise RuntimeError(
            f"Cryer root finder: found only {len(roots)} of {n_roots} "
            f"requested roots (eta={eta}); increase extra_intervals."
        )
    roots = roots[:n_roots]

    # Newton-step residual check in root space: |g| / |g'| is the estimated
    # distance to the exact root (raw |g| grows ~ zeta^2 and is meaningless).
    gp = -(roots**2) * np.cos(roots) + (eta - 2.0) * roots * np.sin(roots)
    newton = np.abs(g(roots)) / np.maximum(np.abs(gp), 1e-300)
    if np.max(newton / roots) > 1e-12:
        raise RuntimeError(
            f"Cryer root finder failed: max relative root error "
            f"{np.max(newton / roots):.3e}"
        )
    if not np.all(np.diff(roots) > 0.0):
        raise RuntimeError("Cryer root finder produced non-monotonic roots")
    return roots


class CryerAnalytical:
    """Normalized analytical solution of Cryer's sphere problem.

    Parameters
    ----------
    lame_lambda : float
        Drained first Lame parameter (Pa).
    lame_mu : float
        Shear modulus G (Pa).
    alpha : float
        Biot coefficient (-).
    biot_modulus : float
        Biot modulus M (Pa).
    hydraulic_conductivity : float
        kappa = k / mu_f  (m^2 / (Pa s)).
    R : float
        Sphere radius (m).
    P0 : float
        Suddenly applied uniform surface compression (Pa).
    n_roots : int
        Number of series roots (default 2000; the undrained limit T -> 0+
        converges slowly, use more roots for T < 1e-6).
    """

    def __init__(
        self,
        lame_lambda: float,
        lame_mu: float,
        alpha: float,
        biot_modulus: float,
        hydraulic_conductivity: float,
        R: float,
        P0: float,
        n_roots: int = 2000,
    ) -> None:
        self.lame_lambda = float(lame_lambda)
        self.G = float(lame_mu)
        self.alpha = float(alpha)
        self.M = float(biot_modulus)
        self.kappa = float(hydraulic_conductivity)
        self.R = float(R)
        self.P0 = float(P0)
        self.n_roots = int(n_roots)

        lam, G, al, M = self.lame_lambda, self.G, self.alpha, self.M

        # ---- derived elastic / poroelastic constants ------------------- #
        self.K = lam + 2.0 * G / 3.0
        self.nu = lam / (2.0 * (lam + G))
        self.K_u = self.K + al * al * M
        self.B = al * M / self.K_u
        self.nu_u = (3.0 * self.K_u - 2.0 * G) / (2.0 * (3.0 * self.K_u + G))

        if not (0.0 <= self.nu < 0.5):
            raise ValueError(f"Drained Poisson ratio out of range: {self.nu}")
        if not (self.nu < self.nu_u < 0.5):
            raise ValueError(
                f"Undrained Poisson ratio must satisfy nu < nu_u < 0.5, "
                f"got nu={self.nu:.6f}, nu_u={self.nu_u:.6f}"
            )

        # ---- characteristic-equation parameter (three equivalent forms) #
        eta_1 = 4.0 * G * al * al * M / ((lam + 2.0 * G) * self.K_u)
        eta_2 = eta_physical(self.nu, self.nu_u)
        eta_3 = 2.0 * al * self.B * (1.0 - 2.0 * self.nu) / (1.0 - self.nu)
        if abs(eta_2 - eta_1) > 1e-10 * eta_1 or abs(eta_3 - eta_1) > 1e-10 * eta_1:
            raise ValueError(
                f"Inconsistent eta forms: {eta_1} vs {eta_2} vs {eta_3} "
                "(internal error)"
            )
        self.eta = eta_1
        if not (0.0 < self.eta <= 2.5):
            # eta = 2 alpha B (1-2nu)/(1-nu) <= 2 for any physical material
            raise ValueError(f"eta out of physical range (0, 2.5]: {self.eta}")

        # Repo-test parametrisation, stored only for documentation /
        # cross-validation (see module docstring).
        self.eta_repo_form = eta_repo_test_form(self.nu, self.nu_u)

        # ---- consolidation coefficient (two published forms) ----------- #
        # Storage form (same cv as the Terzaghi / Mandel validations)
        c_st = self.kappa * M * (lam + 2.0 * G) / (lam + 2.0 * G + al * al * M)
        # Detournay & Cheng (1993) / Cheng (2016) form
        c_cd = (
            2.0 * self.kappa * self.B**2 * G
            * (1.0 - self.nu) * (1.0 + self.nu_u) ** 2
            / (9.0 * (1.0 - self.nu_u) * (self.nu_u - self.nu))
        )
        if abs(c_cd - c_st) > 1e-8 * abs(c_st):
            raise ValueError(
                f"Consolidation coefficient forms disagree: "
                f"storage c={c_st:.12e} vs Cheng-Detournay c={c_cd:.12e}"
            )
        self.c = c_st
        self.c_cheng_detournay_form = c_cd

        # ---- series roots and coefficients ------------------------------ #
        self.roots = find_cryer_roots(self.eta, self.n_roots)
        zeta = self.roots
        # Residue denominator zeta^2 + eta^2 - 3 eta (never ~0: for
        # eta <= 2.5, 3 eta - eta^2 <= 2.25 < zeta_1^2).
        self._denom = zeta**2 + self.eta**2 - 3.0 * self.eta
        # Center-mode amplitudes: 2 eta (zeta/sin zeta - 1) / denom
        self._amp_center = (
            2.0 * self.eta * (zeta / np.sin(zeta) - 1.0) / self._denom
        )

        # Initial undrained pressure (Skempton)
        self.p0 = self.B * self.P0

    # ------------------------------------------------------------------ #
    # Construction helpers
    # ------------------------------------------------------------------ #

    @classmethod
    def from_material(
        cls, material, R: float, P0: float, n_roots: int = 2000
    ) -> CryerAnalytical:
        """Build from a PoroelasticMaterial-like object (duck-typed).

        Reads: lame_lambda, lame_mu, alpha, biot_modulus,
        hydraulic_conductivity.
        """
        return cls(
            lame_lambda=material.lame_lambda,
            lame_mu=material.lame_mu,
            alpha=material.alpha,
            biot_modulus=material.biot_modulus,
            hydraulic_conductivity=material.hydraulic_conductivity,
            R=R,
            P0=P0,
            n_roots=n_roots,
        )

    # ------------------------------------------------------------------ #
    # Characteristic quantities
    # ------------------------------------------------------------------ #

    @property
    def char_time(self) -> float:
        """Characteristic consolidation time R^2 / c (s)."""
        return self.R**2 / self.c

    def initial_pressure(self) -> float:
        """Undrained initial pore pressure p0 = B * P0 (Pa)."""
        return self.p0

    def ur_undrained(self, r):
        """Undrained (t -> 0+) radial displacement u_r = -P0 r / (3 K_u)."""
        return -self.P0 * np.asarray(r, dtype=float) / (3.0 * self.K_u)

    # ------------------------------------------------------------------ #
    # Time-dependent fields
    # ------------------------------------------------------------------ #

    def _decay(self, t) -> np.ndarray:
        """exp(-zeta_n^2 c t / R^2). Shape (nt, n_roots) or (n_roots,)."""
        t_arr = np.asarray(t, dtype=float)
        expo = -np.multiply.outer(t_arr, self.roots**2) * (self.c / self.R**2)
        return np.exp(expo)

    def pressure_center(self, t) -> np.ndarray:
        """Pore pressure at the center r = 0 for scalar or array time t (Pa)."""
        E = self._decay(t)                       # (nt, n_roots) or (n_roots,)
        p = self.p0 * (E @ self._amp_center)
        if np.isscalar(t) or np.asarray(t).ndim == 0:
            return float(p)
        return p

    def pressure_radial(self, r, t: float) -> np.ndarray:
        """Pore pressure p(r, t) for scalar time t and array-like r (Pa).

        Uses sin(zeta xi)/(zeta xi) = sinc(zeta xi / pi), exact at r = 0.
        """
        r_arr = np.atleast_1d(np.asarray(r, dtype=float))
        xi = r_arr / self.R
        zeta = self.roots
        E = self._decay(float(t))                              # (n_roots,)
        # sin(zeta xi)/(xi sin zeta) = zeta sinc(zeta xi / pi) / sin(zeta)
        shape = (
            zeta[None, :] * np.sinc(np.outer(xi, zeta) / np.pi)
            / np.sin(zeta)[None, :]
            - 1.0
        )                                                       # (nr, n_roots)
        weights = 2.0 * self.eta * E / self._denom              # (n_roots,)
        p = self.p0 * (shape @ weights)
        if np.isscalar(r) or np.asarray(r).ndim == 0:
            return float(p[0])
        return p

    # ------------------------------------------------------------------ #
    # Summary
    # ------------------------------------------------------------------ #

    def summary(self) -> str:
        return "\n".join(
            [
                "Cryer analytical model (sphere, drained surface)",
                "================================================",
                f"  R (sphere radius)            = {self.R} m",
                f"  P0 (surface compression)     = {self.P0:.4e} Pa",
                f"  G     = {self.G:.4e} Pa",
                f"  K     = {self.K:.4e} Pa   K_u = {self.K_u:.4e} Pa",
                f"  nu    = {self.nu:.6f}      nu_u = {self.nu_u:.6f}",
                f"  B (Skempton)                 = {self.B:.6f}",
                f"  eta (char. equation)         = {self.eta:.6f}",
                f"  eta (repo test-file formula) = {self.eta_repo_form:.6f}"
                "  [differs by design, see docstring]",
                f"  c (consolidation coeff.)     = {self.c:.6e} m^2/s",
                f"  R^2/c (char. time)           = {self.char_time:.6e} s",
                f"  p0 = B*P0 (undrained)        = {self.p0:.6e} Pa",
                f"  u_r(R, 0+) = -P0 R/(3 K_u)   = {self.ur_undrained(self.R):.6e} m",
                f"  n_roots = {self.n_roots}  (first root = {self.roots[0]:.8f})",
            ]
        )


# ====================================================================== #
# Independent finite-difference reference solution (self-test only)
# ====================================================================== #

def _fd_reference(
    model: CryerAnalytical,
    n_nodes: int = 301,
    stages: tuple = ((0.002, 400), (0.018, 360), (0.08, 320), (0.4, 320), (0.5, 100)),
):
    """Backward-Euler finite differences on the radial Cryer system.

    Solves, in dimensionless form (xi = r/R, T = c t/R^2, p normalized by
    p0 so p(xi, 0) = 1):

        dp/dT + theta dI/dT = lap_xi(p),   I(T) = 3 int_0^1 p xi^2 dxi

    with p(1, T) = 0 and theta = chi/S, chi = 4 G alpha^2/(3(lambda+2G) K),
    which results from eliminating A'(t) through the constant-load surface
    stress condition.  Completely independent of the series solution
    (different unknowns, no roots/residues) — used to cross-validate it.

    Returns (T_hist, p_center_hist, xi_grid, p_profile_at_marks, marks).
    """
    lam, G, al, M = model.lame_lambda, model.G, model.alpha, model.M
    S = 1.0 / M + al * al / (lam + 2.0 * G)
    chi = 4.0 * G * al * al / (3.0 * (lam + 2.0 * G) * model.K)
    theta = chi / S

    N = n_nodes - 1
    dxi = 1.0 / N
    xi = np.linspace(0.0, 1.0, n_nodes)

    # Spherical Laplacian (second-order FD); center: lap p = 6(p1-p0)/dxi^2
    L = np.zeros((n_nodes, n_nodes))
    L[0, 0] = -6.0 / dxi**2
    L[0, 1] = 6.0 / dxi**2
    for i in range(1, N):
        L[i, i - 1] = 1.0 / dxi**2 - 1.0 / (xi[i] * dxi)
        L[i, i] = -2.0 / dxi**2
        L[i, i + 1] = 1.0 / dxi**2 + 1.0 / (xi[i] * dxi)

    # Quadrature weights for I = 3 int_0^1 p xi^2 dxi (trapezoid)
    w = 3.0 * xi**2 * dxi
    w[0] *= 0.5
    w[-1] *= 0.5

    Mass = np.eye(n_nodes) + theta * np.outer(np.ones(n_nodes), w)

    p = np.ones(n_nodes)
    p[-1] = 0.0  # drained surface from t = 0+

    T = 0.0
    T_hist = [0.0]
    pc_hist = [p[0]]
    marks = (0.02, 0.05, 0.1, 0.2, 0.5)
    profiles = {}

    for dT_total, nsteps in stages:
        dT = dT_total / nsteps
        A_sys = Mass - dT * L
        A_sys[-1, :] = 0.0
        A_sys[-1, -1] = 1.0
        A_inv = np.linalg.inv(A_sys)
        for _ in range(nsteps):
            rhs = Mass @ p
            rhs[-1] = 0.0
            p = A_inv @ rhs
            T += dT
            T_hist.append(T)
            pc_hist.append(p[0])
            for m in marks:
                if m not in profiles and T >= m - 1e-12:
                    profiles[m] = p.copy()

    return np.asarray(T_hist), np.asarray(pc_hist), xi, profiles, marks


# ====================================================================== #
# Self-tests
# ====================================================================== #

def _load_repo_root_finder():
    """Load _cryer_roots from the repository test file by source extraction.

    backend/tests/validation/test_cryer_convergence.py imports pytest and
    application fixtures at module scope, so importing it directly is not
    possible on a machine without the full test stack.  The _cryer_roots
    helper itself only needs ``math``: extract and exec just that function
    so self-test (v) validates against the ACTUAL repository code.
    """
    import math
    from pathlib import Path

    path = (
        Path(__file__).resolve().parents[2]
        / "tests" / "validation" / "test_cryer_convergence.py"
    )
    src = path.read_text(encoding="utf-8")
    start = src.index("def _cryer_roots(")
    end = src.index("\ndef ", start)
    func_src = src[start:end]
    ns: dict = {"math": math}
    exec(compile(func_src, str(path), "exec"), ns)  # noqa: S102
    return ns["_cryer_roots"]


def _self_test() -> int:  # noqa: C901 (benchmark script, sequential checks)
    """Run analytical self-tests and print a PASS/FAIL report."""
    # Berea Sandstone — mirrors backend/solver/presets.py::BEREA_SANDSTONE
    E, nu = 14.4e9, 0.20
    k, alpha, phi, mu_f = 1.9e-13, 0.79, 0.19, 1.0e-3
    K_f, K_s = 2.2e9, 36.0e9

    lam = E * nu / ((1.0 + nu) * (1.0 - 2.0 * nu))
    G = E / (2.0 * (1.0 + nu))
    M = 1.0 / (phi / K_f + (alpha - phi) / K_s)
    kappa = k / mu_f

    R, P0 = 0.5, 1.0e6

    model = CryerAnalytical(lam, G, alpha, M, kappa, R, P0, n_roots=2000)
    # High-resolution instance for t -> 0+ limits (slow series convergence)
    fine = CryerAnalytical(lam, G, alpha, M, kappa, R, P0, n_roots=20000)

    print(model.summary())
    print()

    checks: list[tuple[str, bool, str]] = []

    def check(name: str, ok: bool, detail: str) -> None:
        checks.append((name, bool(ok), detail))
        print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {detail}")

    tc = model.char_time
    p0 = model.p0

    # (0) Parameter identities: eta forms and c forms already cross-checked
    # in __init__ (would raise); report values here.
    check(
        "(0) eta / c internal cross-checks (3 eta forms, 2 c forms)",
        True,
        f"eta={model.eta:.8f}, c={model.c:.6e} m^2/s, tc={tc:.6e} s, "
        f"B={model.B:.6f}, nu_u={model.nu_u:.6f}",
    )

    # (i) Undrained limit: p_c(t -> 0+) -> p0 = B*P0 (Skempton)
    pc00 = fine.pressure_center(1e-7 * tc) / p0
    check(
        "(i) p_c(t->0+)/p0 -> 1 (Skempton undrained limit)",
        abs(pc00 - 1.0) < 2e-3,
        f"p_c(T=1e-7)/p0 = {pc00:.6f} (20000 roots)",
    )

    # (ii) Mandel-Cryer effect: non-monotonic p_c(t) with peak > p0
    tv_grid = np.logspace(-4, 0.5, 6000)
    pc = model.pressure_center(tv_grid * tc) / p0
    i_pk = int(np.argmax(pc))
    peak = float(pc[i_pk])
    tv_pk = float(tv_grid[i_pk])
    check(
        "(ii) Mandel-Cryer effect: max_t p_c(t)/p0 > 1",
        1.05 < peak < 1.30,
        f"peak p_c/p0 = {peak:.6f} at c*t/R^2 = {tv_pk:.4f} "
        f"(Berea: nu={model.nu:.3f}, nu_u={model.nu_u:.4f}; published "
        f"sphere peaks span ~1.1-1.6 with the nu_u-nu contrast)",
    )

    # (ii-b) Literature anchor: incompressible constituents (alpha*B -> 1)
    # and nu ~ 0 must peak at ~1.58 (Cryer 1963; Verruijt's Cryer figure).
    nu_t, nu_u_t = 1.0e-6, 0.499999
    G_t, al_t = 6.0e9, 1.0
    lam_t = 2.0 * G_t * nu_t / (1.0 - 2.0 * nu_t)
    Ku_t = 2.0 * G_t * (1.0 + nu_u_t) / (3.0 * (1.0 - 2.0 * nu_u_t))
    M_t = (Ku_t - (lam_t + 2.0 * G_t / 3.0)) / al_t**2
    anchor = CryerAnalytical(lam_t, G_t, al_t, M_t, 1e-10, R, P0, n_roots=2000)
    pc_anchor = anchor.pressure_center(tv_grid * anchor.char_time) / anchor.p0
    ia = int(np.argmax(pc_anchor))
    peak_anchor = float(pc_anchor[ia])
    check(
        "(ii-b) literature anchor: peak ~1.58 for nu~0, incompressible",
        1.45 < peak_anchor < 1.70,
        f"peak p_c/p0 = {peak_anchor:.4f} at c*t/R^2 = {tv_grid[ia]:.4f} "
        f"(eta={anchor.eta:.6f} -> classical 2(1-2nu)/(1-nu)={2.0:.1f} "
        f"limit; Cryer 1963 reports ~1.58 for nu=0)",
    )

    # (iii) Full drainage: p_c(t -> inf) -> 0
    pc_late = abs(model.pressure_center(20.0 * tc)) / p0
    check(
        "(iii) p_c(t->inf) -> 0",
        pc_late < 1e-12,
        f"|p_c(20 R^2/c)|/p0 = {pc_late:.2e}",
    )

    # (iv) Series convergence and radial-profile consistency
    m4000 = CryerAnalytical(lam, G, alpha, M, kappa, R, P0, n_roots=4000)
    r_grid = np.linspace(0.0, R, 41)
    diffs = []
    for tv in (1e-3, 0.01, 0.05, 0.2):
        d = np.max(
            np.abs(
                model.pressure_radial(r_grid, tv * tc)
                - m4000.pressure_radial(r_grid, tv * tc)
            )
        )
        diffs.append(d / p0)
    max_diff = max(diffs)
    p_surf = max(
        abs(model.pressure_radial(R, tv * tc)) for tv in (1e-3, 0.05, 0.5)
    )
    pc_from_radial = model.pressure_radial(0.0, 0.05 * tc)
    pc_direct = model.pressure_center(0.05 * tc)
    rel_c0 = abs(pc_from_radial / pc_direct - 1.0)
    check(
        "(iv) series convergence (2000 vs 4000 roots) + profile consistency",
        max_diff < 1e-10 and p_surf < 1e-9 * p0 and rel_c0 < 1e-12,
        f"max |delta p|/p0 = {max_diff:.2e} (Tv >= 1e-3); "
        f"|p(R,t)|/p0 = {p_surf / p0:.2e}; "
        f"center-vs-radial rel diff = {rel_c0:.2e}",
    )

    # (v) Root finder vs the repository implementation (same eta input).
    try:
        repo_roots_fn = _load_repo_root_finder()
        repo_cases = [(0.2, 0.44), (0.1, 0.3), (0.3, 0.49), (0.15, 0.35)]
        max_dev = 0.0
        n_matched = 0
        for nu_c, nu_u_c in repo_cases:
            eta_c = eta_repo_test_form(nu_c, nu_u_c)
            repo_roots = repo_roots_fn(nu_c, nu_u_c, 10)
            mine = find_cryer_roots(eta_c, len(repo_roots) + 8)
            for rr in repo_roots:
                dev = float(np.min(np.abs(mine - rr)))
                max_dev = max(max_dev, dev)
                n_matched += 1
        check(
            "(v) roots identical to the repo root finder (same eta input)",
            max_dev < 1e-10 and n_matched >= 40,
            f"{n_matched} roots matched across {len(repo_cases)} (nu, nu_u) "
            f"cases, max |dev| = {max_dev:.2e}",
        )
    except (OSError, ValueError) as exc:  # pragma: no cover
        check(
            "(v) roots identical to the repo root finder (same eta input)",
            False,
            f"could not load repo root finder: {exc}",
        )

    # (v-b) Informational: the repo test-file eta differs from the physical
    # one; show that its roots do NOT reproduce the Skempton limit.
    eta_repo = model.eta_repo_form
    roots_repo = find_cryer_roots(eta_repo, 20000)
    denom_r = roots_repo**2 + eta_repo**2 - 3.0 * eta_repo
    amp_r = 2.0 * eta_repo * (roots_repo / np.sin(roots_repo) - 1.0) / denom_r
    limit_repo = float(
        np.exp(-(roots_repo**2) * 1e-7) @ amp_r
    )
    print(
        f"  [INFO] (v-b) eta mismatch documented: physical eta = "
        f"{model.eta:.6f}, repo test-file eta = {eta_repo:.6f}; series with "
        f"repo eta gives p_c(0+)/p0 = {limit_repo:.4f} (should be 1) -> the "
        f"repo formula is the test file's 'unnormalized' helper, not the "
        f"physical parameter."
    )

    # (vi) Independent finite-difference cross-check (physics clincher)
    T_fd, pc_fd, xi_fd, profs_fd, marks = _fd_reference(model)
    t_checks = np.array([0.01, 0.02, 0.05, 0.1, 0.2, 0.5])
    pc_fd_at = np.interp(t_checks, T_fd, pc_fd)
    pc_an_at = model.pressure_center(t_checks * tc) / p0
    dev_center = float(np.max(np.abs(pc_fd_at - pc_an_at)))
    # Radial profile at T = 0.05
    p_an_prof = model.pressure_radial(xi_fd * R, 0.05 * tc) / p0
    dev_prof = float(np.max(np.abs(profs_fd[0.05] - p_an_prof)))
    # FD peak
    ipk_fd = int(np.argmax(pc_fd))
    check(
        "(vi) independent FD solution of the radial Biot system matches",
        dev_center < 7.5e-3 and dev_prof < 1e-2,
        f"max |p_c dev| = {dev_center:.2e} (T in {t_checks.tolist()}), "
        f"max |profile dev| at T=0.05 = {dev_prof:.2e}; FD peak "
        f"{pc_fd[ipk_fd]:.4f} at T={T_fd[ipk_fd]:.4f} vs series "
        f"{peak:.4f} at T={tv_pk:.4f}",
    )

    n_fail = sum(1 for _, ok, _ in checks if not ok)
    print()
    print(
        f"Self-test summary: {len(checks) - n_fail}/{len(checks)} passed"
        + ("" if n_fail == 0 else f"  ({n_fail} FAILED)")
    )
    return 1 if n_fail else 0


if __name__ == "__main__":
    import sys

    sys.exit(_self_test())
