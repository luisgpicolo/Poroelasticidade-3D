"""
Analytical solution of Mandel's problem (2D consolidation, plane strain).

Pure numpy — importable without dolfinx.

Problem definition (classical Mandel geometry)
----------------------------------------------
A rectangular poroelastic sample occupying |x| <= a, |z| <= b (plane strain
in y) is compressed at t = 0 by two rigid, frictionless, impermeable plates
at z = +/-b with a constant force 2F per unit out-of-plane thickness
(mean vertical stress sigma_0 = F / a).  The lateral edges x = +/-a are
traction-free and fully drained (p = 0).

The pore pressure exhibits the non-monotonic Mandel-Cryer effect: shortly
after loading, p at the centre RISES above its initial (undrained) value
before decaying to zero.

Solution (Cheng & Detournay 1988; Abousleiman et al. 1996; Wang 2000,
Table 7.2; Verruijt 2013, Ch. 3; Cheng 2016, Sec. 7.10):

    p(x, t)  = (2 F B (1 + nu_u) / (3 a))
               * sum_n  [ sin(a_n) / (a_n - sin(a_n) cos(a_n)) ]
               * ( cos(a_n x / a) - cos(a_n) ) * exp(-a_n^2 c t / a^2)

    u_x(x,t) = [ F nu / (2 G a)
                 - (F nu_u / (G a)) * sum_n (sin a_n cos a_n / D_n) E_n(t) ] x
               + (F / G) * sum_n ( cos a_n / D_n ) sin(a_n x / a) E_n(t)

    u_z(z,t) = [ -F (1 - nu) / (2 G a)
                 + (F (1 - nu_u) / (G a)) * sum_n (sin a_n cos a_n / D_n)
                   E_n(t) ] z

with  D_n = a_n - sin(a_n) cos(a_n),  E_n(t) = exp(-a_n^2 c t / a^2),
and a_n the positive roots of the transcendental equation

    tan(a_n) = ((1 - nu) / (nu_u - nu)) * a_n .

Since (1 - nu) / (nu_u - nu) > 1, there is exactly one root in each interval
(n*pi, n*pi + pi/2), n = 0, 1, 2, ...  NOTE: the FIRST root lies in
(0, pi/2) and is the dominant (slowest-decaying) mode — it must not be
skipped.

Derived poroelastic constants (from lambda, G, alpha, M):
    K     = lambda + 2G/3                     (drained bulk modulus)
    nu    = lambda / (2 (lambda + G))          (drained Poisson ratio)
    K_u   = K + alpha^2 M                      (undrained bulk modulus)
    B     = alpha M / K_u                      (Skempton coefficient)
    nu_u  = (3 K_u - 2G) / (2 (3 K_u + G))     (undrained Poisson ratio)

Consolidation coefficient (two equivalent published forms, cross-checked
numerically at construction time):

    c = 2 kappa B^2 G (1 - nu) (1 + nu_u)^2 / (9 (1 - nu_u) (nu_u - nu))
        [Detournay & Cheng 1993, eq. (61); Cheng 2016]

    c = kappa M (lambda + 2G) / (lambda + 2G + alpha^2 M)
        [storage form, identical to the Terzaghi cv used in
         data/validation/validate_fem.py]

where kappa = k / mu_f is the hydraulic conductivity (m^2 / (Pa s)).
Dimensional check: [kappa]*[Pa] = m^2/s  — both forms are kappa times a
modulus, hence m^2/s.

Initial (undrained) response, used as the FEM initial condition:
    p(x, 0+)  = F B (1 + nu_u) / (3 a)                     (uniform)
    u_x(x,0+) = F nu_u x / (2 G a)
    u_z(z,0+) = -F (1 - nu_u) z / (2 G a)

Run this module directly for the self-tests:
    python backend/solver/benchmarks/mandel_analytical.py
"""

from __future__ import annotations

import numpy as np

__all__ = ["MandelAnalytical"]


class MandelAnalytical:
    """Normalized analytical solution of Mandel's problem.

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
    a : float
        Sample half-width in the drainage direction x (m).
    b : float
        Sample half-height in the loading direction z (m).
    F : float
        Applied force per unit out-of-plane thickness on EACH plate half,
        such that the mean vertical total stress is sigma_0 = F / a (Pa m).
    n_roots : int
        Number of series roots (default 200).
    """

    def __init__(
        self,
        lame_lambda: float,
        lame_mu: float,
        alpha: float,
        biot_modulus: float,
        hydraulic_conductivity: float,
        a: float,
        b: float,
        F: float,
        n_roots: int = 200,
    ) -> None:
        self.lame_lambda = float(lame_lambda)
        self.G = float(lame_mu)
        self.alpha = float(alpha)
        self.M = float(biot_modulus)
        self.kappa = float(hydraulic_conductivity)
        self.a = float(a)
        self.b = float(b)
        self.F = float(F)
        self.n_roots = int(n_roots)

        lam, G, al, M = self.lame_lambda, self.G, self.alpha, self.M

        # ---- derived elastic / poroelastic constants ------------------- #
        self.K = lam + 2.0 * G / 3.0
        self.nu = lam / (2.0 * (lam + G))
        self.K_u = self.K + al * al * M
        self.B = al * M / self.K_u
        self.nu_u = (3.0 * self.K_u - 2.0 * G) / (2.0 * (3.0 * self.K_u + G))

        if not (0.0 < self.nu < 0.5):
            raise ValueError(f"Drained Poisson ratio out of range: {self.nu}")
        if not (self.nu < self.nu_u < 0.5):
            raise ValueError(
                f"Undrained Poisson ratio must satisfy nu < nu_u < 0.5, "
                f"got nu={self.nu:.6f}, nu_u={self.nu_u:.6f}"
            )

        # Cross-check nu_u against the Skempton-based expression
        # nu_u = (3 nu + alpha B (1 - 2 nu)) / (3 - alpha B (1 - 2 nu))
        ab = al * self.B * (1.0 - 2.0 * self.nu)
        nu_u_alt = (3.0 * self.nu + ab) / (3.0 - ab)
        if abs(nu_u_alt - self.nu_u) > 1e-10 * abs(self.nu_u):
            raise ValueError(
                f"Inconsistent nu_u: {self.nu_u} vs {nu_u_alt} (internal error)"
            )

        # ---- consolidation coefficient (two published forms) ----------- #
        # Form 1: Detournay & Cheng (1993) / Cheng (2016)
        c_cd = (
            2.0 * self.kappa * self.B**2 * G
            * (1.0 - self.nu) * (1.0 + self.nu_u) ** 2
            / (9.0 * (1.0 - self.nu_u) * (self.nu_u - self.nu))
        )
        # Form 2: storage form (same cv as the Terzaghi validation)
        c_st = self.kappa * M * (lam + 2.0 * G) / (lam + 2.0 * G + al * al * M)
        if abs(c_cd - c_st) > 1e-8 * abs(c_st):
            raise ValueError(
                f"Consolidation coefficient forms disagree: "
                f"Cheng-Detournay c={c_cd:.12e} vs storage c={c_st:.12e}"
            )
        self.c = c_cd
        self.c_storage_form = c_st

        # ---- series roots ---------------------------------------------- #
        # tan(a_n) = c_f * a_n,  c_f = (1 - nu) / (nu_u - nu) > 1
        self.c_f = (1.0 - self.nu) / (self.nu_u - self.nu)
        self.roots = self._find_roots(self.n_roots)
        s = np.sin(self.roots)
        cs = np.cos(self.roots)
        self._D = self.roots - s * cs          # D_n
        self._A = s / self._D                  # sin(a_n) / D_n
        self._SC = s * cs / self._D            # sin(a_n) cos(a_n) / D_n
        self._C = cs / self._D                 # cos(a_n) / D_n

        # Initial undrained pressure
        self.p0 = self.F * self.B * (1.0 + self.nu_u) / (3.0 * self.a)

    # ------------------------------------------------------------------ #
    # Construction helpers
    # ------------------------------------------------------------------ #

    @classmethod
    def from_material(
        cls, material, a: float, b: float, F: float, n_roots: int = 200
    ) -> MandelAnalytical:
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
            a=a,
            b=b,
            F=F,
            n_roots=n_roots,
        )

    def _find_roots(self, n_roots: int) -> np.ndarray:
        """Positive roots of tan(x) = c_f * x by vectorized bisection.

        One root per interval (n*pi, n*pi + pi/2), n = 0 .. n_roots-1.
        On each interval f(x) = tan(x) - c_f x starts negative and ends at
        +inf, crossing zero exactly once (tan is increasing and convex
        there), so bisection on the sign of f is safe.

        Unlike the helper in backend/tests/validation/
        test_mandel_convergence.py (which scans ((n-0.5)pi, (n+0.5)pi) for
        n >= 1), this includes the FIRST root in (0, pi/2): the dominant,
        slowest-decaying mode of the series.
        """
        n = np.arange(n_roots, dtype=float)
        lo = n * np.pi
        lo[0] = 1e-9  # skip the trivial root x = 0
        hi = n * np.pi + 0.5 * np.pi - 1e-9

        for _ in range(120):
            mid = 0.5 * (lo + hi)
            f = np.tan(mid) - self.c_f * mid
            neg = f < 0.0
            lo = np.where(neg, mid, lo)
            hi = np.where(neg, hi, mid)

        roots = 0.5 * (lo + hi)
        # Sanity check in root-space: |f(x)| / f'(x) is the Newton estimate of
        # the distance to the exact root (tan-space residuals are useless here
        # because f' = sec^2 - c_f grows like alpha^2 near the root).
        tan_r = np.tan(roots)
        newton_step = np.abs(tan_r - self.c_f * roots) / (
            1.0 + tan_r**2 - self.c_f
        )
        if np.max(newton_step / roots) > 1e-12:
            raise RuntimeError(
                f"Root finder failed: max relative root error "
                f"{np.max(newton_step / roots):.3e}"
            )
        return roots

    # ------------------------------------------------------------------ #
    # Characteristic quantities
    # ------------------------------------------------------------------ #

    @property
    def char_time(self) -> float:
        """Characteristic consolidation time a^2 / c (s)."""
        return self.a**2 / self.c

    def initial_pressure(self) -> float:
        """Undrained initial pore pressure p0 = F B (1 + nu_u) / (3 a)."""
        return self.p0

    def ux_undrained(self, x):
        """Undrained (t -> 0+) horizontal displacement: F nu_u x / (2 G a)."""
        return self.F * self.nu_u * np.asarray(x, float) / (2.0 * self.G * self.a)

    def ux_drained(self, x):
        """Drained (t -> inf) horizontal displacement: F nu x / (2 G a)."""
        return self.F * self.nu * np.asarray(x, float) / (2.0 * self.G * self.a)

    def uz_undrained(self, z):
        """Undrained (t -> 0+) vertical displacement: -F (1-nu_u) z / (2 G a)."""
        return -self.F * (1.0 - self.nu_u) * np.asarray(z, float) / (
            2.0 * self.G * self.a
        )

    def uz_drained(self, z):
        """Drained (t -> inf) vertical displacement: -F (1-nu) z / (2 G a)."""
        return -self.F * (1.0 - self.nu) * np.asarray(z, float) / (
            2.0 * self.G * self.a
        )

    # ------------------------------------------------------------------ #
    # Time-dependent fields
    # ------------------------------------------------------------------ #

    def _decay(self, t) -> np.ndarray:
        """E_n(t) = exp(-a_n^2 c t / a^2). Shape (nt, n_roots) or (n_roots,)."""
        t_arr = np.asarray(t, dtype=float)
        expo = -np.multiply.outer(t_arr, self.roots**2) * (self.c / self.a**2)
        return np.exp(expo)

    def pressure(self, x, t: float) -> np.ndarray:
        """Pore pressure p(x, t) for scalar time t and array-like x (Pa)."""
        x_arr = np.atleast_1d(np.asarray(x, dtype=float))
        E = self._decay(float(t))                        # (n_roots,)
        spatial = np.cos(np.outer(x_arr, self.roots) / self.a) - np.cos(
            self.roots
        )[None, :]                                       # (nx, n_roots)
        series = spatial @ (self._A * E)                 # (nx,)
        p = (2.0 * self.F * self.B * (1.0 + self.nu_u) / (3.0 * self.a)) * series
        if np.isscalar(x) or np.asarray(x).ndim == 0:
            return float(p[0])
        return p

    def pressure_center(self, t) -> np.ndarray:
        """Pore pressure at the centre x = 0 for scalar or array time t (Pa)."""
        E = self._decay(t)                               # (nt, n_roots) or (n_roots,)
        weights = self._A * (1.0 - np.cos(self.roots))   # (n_roots,)
        series = E @ weights
        p = (2.0 * self.F * self.B * (1.0 + self.nu_u) / (3.0 * self.a)) * series
        if np.isscalar(t) or np.asarray(t).ndim == 0:
            return float(p)
        return p

    def _plate_series(self, t) -> np.ndarray:
        """S(t) = sum_n (sin a_n cos a_n / D_n) E_n(t)."""
        return self._decay(t) @ self._SC

    def displacement_uz(self, t, z: float | None = None):
        """Vertical displacement u_z(z, t) (m). Default z = b (rigid plate).

        u_z(z,t) = [-F(1-nu)/(2Ga) + (F(1-nu_u)/(Ga)) S(t)] z
        Starts at the undrained elastic value and evolves to the drained one.
        """
        if z is None:
            z = self.b
        S = self._plate_series(t)
        coeff = (
            -self.F * (1.0 - self.nu) / (2.0 * self.G * self.a)
            + self.F * (1.0 - self.nu_u) / (self.G * self.a) * S
        )
        uz = coeff * z
        if np.isscalar(t) or np.asarray(t).ndim == 0:
            return float(uz)
        return uz

    def displacement_ux(self, x, t: float) -> np.ndarray:
        """Horizontal displacement u_x(x, t) for scalar t (m)."""
        x_arr = np.atleast_1d(np.asarray(x, dtype=float))
        E = self._decay(float(t))
        S = float(E @ self._SC)
        linear = (
            self.F * self.nu / (2.0 * self.G * self.a)
            - self.F * self.nu_u / (self.G * self.a) * S
        ) * x_arr
        sine = (self.F / self.G) * (
            np.sin(np.outer(x_arr, self.roots) / self.a) @ (self._C * E)
        )
        ux = linear + sine
        if np.isscalar(x) or np.asarray(x).ndim == 0:
            return float(ux[0])
        return ux

    # ------------------------------------------------------------------ #
    # Summary
    # ------------------------------------------------------------------ #

    def summary(self) -> str:
        return "\n".join(
            [
                "Mandel analytical model",
                "=======================",
                f"  a (half-width, drainage dir) = {self.a} m",
                f"  b (half-height, loading dir) = {self.b} m",
                f"  F (force / unit thickness)   = {self.F:.4e} Pa*m",
                f"  sigma_0 = F/a                = {self.F / self.a:.4e} Pa",
                f"  G     = {self.G:.4e} Pa",
                f"  K     = {self.K:.4e} Pa   K_u = {self.K_u:.4e} Pa",
                f"  nu    = {self.nu:.6f}      nu_u = {self.nu_u:.6f}",
                f"  B (Skempton)                 = {self.B:.6f}",
                f"  c (consolidation coeff.)     = {self.c:.6e} m^2/s",
                f"  a^2/c (char. time)           = {self.char_time:.6e} s",
                f"  p0 (undrained pressure)      = {self.p0:.6e} Pa",
                f"  n_roots = {self.n_roots}  (first root = {self.roots[0]:.8f})",
            ]
        )


# ====================================================================== #
# Self-tests
# ====================================================================== #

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

    a, b = 1.0, 0.5
    sigma0 = 5.0e6
    F = sigma0 * a

    model = MandelAnalytical(lam, G, alpha, M, kappa, a, b, F, n_roots=400)
    # High-resolution instance for t -> 0+ limits (slow series convergence)
    fine = MandelAnalytical(lam, G, alpha, M, kappa, a, b, F, n_roots=5000)

    print(model.summary())
    print()

    checks: list[tuple[str, bool, str]] = []

    def check(name: str, ok: bool, detail: str) -> None:
        checks.append((name, bool(ok), detail))
        print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {detail}")

    tc = model.char_time
    p0 = model.p0

    # (0) Consolidation coefficient: two published forms agree
    rel_c = abs(model.c - model.c_storage_form) / model.c
    check(
        "c consistency (Cheng-Detournay vs storage form)",
        rel_c < 1e-12,
        f"c_CD={model.c:.10e}, c_storage={model.c_storage_form:.10e}, "
        f"rel_diff={rel_c:.2e}",
    )

    # (0b) Roots: intervals and comparison with the existing test finder
    in_first = 0.0 < model.roots[0] < 0.5 * np.pi
    n_idx = np.arange(1, model.n_roots)
    in_intervals = np.all(
        (model.roots[1:] > n_idx * np.pi)
        & (model.roots[1:] < n_idx * np.pi + 0.5 * np.pi)
    )
    check(
        "roots located in (n*pi, n*pi + pi/2), incl. first in (0, pi/2)",
        in_first and bool(in_intervals),
        f"alpha_1={model.roots[0]:.8f} (in (0, pi/2)={in_first}), "
        f"alpha_2={model.roots[1]:.8f}, alpha_3={model.roots[2]:.8f}",
    )

    # (i) Drained boundary: p(a, t) = 0
    max_edge = max(
        abs(model.pressure(a, tv * tc)) for tv in (1e-4, 0.01, 0.1, 1.0)
    )
    check(
        "(i) p(a, t) = 0 (drained edge)",
        max_edge < 1e-9 * p0,
        f"max |p(a,t)|/p0 = {max_edge / p0:.2e}",
    )

    # (ii) Undrained limit: p(0, t->0+) -> p0 = F B (1+nu_u) / (3a)
    p00 = fine.pressure(0.0, 1e-12 * tc)
    rel_p00 = abs(p00 / p0 - 1.0)
    # Same statement as the series identity sum_n A_n (1 - cos a_n) = 1/2
    ident = float(np.sum(fine._A * (1.0 - np.cos(fine.roots))))
    ident_wo_first = float(np.sum(fine._A[1:] * (1.0 - np.cos(fine.roots[1:]))))
    check(
        "(ii) p(0, t->0+) -> p0 (undrained limit)",
        rel_p00 < 2e-3,
        f"p(0,0+)/p0 = {p00 / p0:.6f} (5000 roots); series identity "
        f"sum={ident:.6f} (target 0.5); without first root sum={ident_wo_first:.6f}"
        f" -> first root is essential",
    )

    # (iii) Mandel-Cryer effect: non-monotonic p(0, t) with peak > p0.
    # The peak height grows with the contrast nu_u - nu: it reaches the
    # often-quoted 1.05-1.3 band for strong contrasts (see the literature
    # anchor below); Berea (nu=0.20, nu_u=0.313) genuinely peaks at ~1.034.
    tv_grid = np.logspace(-4, 1, 4000)
    pc = model.pressure_center(tv_grid * tc)
    i_pk = int(np.argmax(pc))
    peak = pc[i_pk] / p0
    tv_pk = tv_grid[i_pk]
    check(
        "(iii) Mandel-Cryer effect: max_t p(0,t) > p0",
        peak > 1.02,
        f"peak p(0,t)/p0 = {peak:.6f} at c*t/a^2 = {tv_pk:.4f} "
        f"(Berea contrast nu_u-nu = {model.nu_u - model.nu:.4f})",
    )

    # (iii-b) Literature anchor: nu ~ 0, nu_u ~ 0.5 must peak at ~1.15
    # (Verruijt 2013, Mandel-Cryer figure; Cheng 2016). Synthetic material
    # built to hit those Poisson ratios exactly.
    nu_t, nu_u_t = 0.001, 0.499999
    G_t, al_t = 6.0e9, 1.0
    lam_t = 2.0 * G_t * nu_t / (1.0 - 2.0 * nu_t)
    Ku_t = 2.0 * G_t * (1.0 + nu_u_t) / (3.0 * (1.0 - 2.0 * nu_u_t))
    M_t = (Ku_t - (lam_t + 2.0 * G_t / 3.0)) / al_t**2
    anchor = MandelAnalytical(lam_t, G_t, al_t, M_t, 1e-10, a, b, F, n_roots=400)
    pc_anchor = anchor.pressure_center(tv_grid * anchor.char_time) / anchor.p0
    peak_anchor = float(np.max(pc_anchor))
    check(
        "(iii-b) literature anchor: peak ~ 1.15 for nu~0, nu_u~0.5",
        1.14 < peak_anchor < 1.17,
        f"peak p(0,t)/p0 = {peak_anchor:.4f} (published ~1.15)",
    )

    # (iv) Full drainage: p(x, t->inf) -> 0.  At Tv = 20 the slowest mode
    # has decayed by exp(-alpha_1^2 * 20) ~ 1e-19.
    x_grid = np.linspace(0.0, a, 21)
    p_late = np.max(np.abs(model.pressure(x_grid, 20.0 * tc)))
    check(
        "(iv) p(x, t->inf) -> 0",
        p_late < 1e-12 * p0,
        f"max |p(x, 20*a^2/c)|/p0 = {p_late / p0:.2e}",
    )

    # (v) Plate displacement limits (closed-form undrained / drained values)
    uz0 = fine.displacement_uz(1e-12 * tc)
    uz0_exact = float(fine.uz_undrained(b))
    uzinf = model.displacement_uz(50.0 * tc)
    uzinf_exact = float(model.uz_drained(b))
    rel_uz0 = abs(uz0 / uz0_exact - 1.0)
    rel_uzinf = abs(uzinf / uzinf_exact - 1.0)
    # Series identity S(0) = (nu_u - nu) / (2 (1 - nu_u))
    S0 = float(np.sum(fine._SC))
    S0_exact = (fine.nu_u - fine.nu) / (2.0 * (1.0 - fine.nu_u))
    rel_S0 = abs(S0 / S0_exact - 1.0)
    check(
        "(v) u_z(t->0+) = undrained and u_z(t->inf) = drained value",
        rel_uz0 < 1e-4 and rel_uzinf < 1e-12 and rel_S0 < 1e-4,
        f"u_z(0+)={uz0:.8e} vs {uz0_exact:.8e} (rel {rel_uz0:.2e}); "
        f"u_z(inf)={uzinf:.8e} vs {uzinf_exact:.8e} (rel {rel_uzinf:.2e}); "
        f"S(0)={S0:.8f} vs (nu_u-nu)/(2(1-nu_u))={S0_exact:.8f}",
    )

    # (v-b) u_x limits at interior points
    ux0 = fine.displacement_ux(np.array([0.3, 0.7]), 1e-12 * tc)
    ux0_exact = fine.ux_undrained(np.array([0.3, 0.7]))
    uxinf = model.displacement_ux(np.array([0.3, 0.7]), 50.0 * tc)
    uxinf_exact = model.ux_drained(np.array([0.3, 0.7]))
    rel_ux0 = float(np.max(np.abs(ux0 / ux0_exact - 1.0)))
    rel_uxinf = float(np.max(np.abs(uxinf / uxinf_exact - 1.0)))
    check(
        "(v-b) u_x(t->0+) undrained and u_x(t->inf) drained",
        rel_ux0 < 1e-3 and rel_uxinf < 1e-12,
        f"rel err undrained {rel_ux0:.2e}, drained {rel_uxinf:.2e} "
        f"(x = 0.3a, 0.7a)",
    )

    # (vi) Series convergence: doubling n_roots changes nothing (t > 0)
    m400 = MandelAnalytical(lam, G, alpha, M, kappa, a, b, F, n_roots=400)
    m800 = MandelAnalytical(lam, G, alpha, M, kappa, a, b, F, n_roots=800)
    diffs = []
    for tv in (1e-3, 0.01, 0.1):
        d = np.max(
            np.abs(m400.pressure(x_grid, tv * tc) - m800.pressure(x_grid, tv * tc))
        )
        diffs.append(d / p0)
    max_diff = max(diffs)
    check(
        "(vi) series convergence: 400 vs 800 roots (Tv >= 1e-3)",
        max_diff < 1e-10,
        f"max |delta p|/p0 = {max_diff:.2e}",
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
