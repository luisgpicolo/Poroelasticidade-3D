"""Confined Biot consolidation, positive compression, drained z=0/fixed z=H.

Same model as frontend/src/lib/confined-consolidation.ts. Python uses libm erfc;
cross-runtime fixtures and a separate diffusion discretisation verify the fields.
"""

import math


def constants(E, nu, k, alpha, phi, mu_f, K_f=2.2e9, K_s=36e9):
    values = (E, nu, k, alpha, phi, mu_f, K_f, K_s)
    if not all(math.isfinite(v) for v in values):
        raise ValueError("Material parameters must be finite")
    if not (
        E > 0
        and -1 < nu < 0.5
        and k >= 0
        and 0 <= alpha <= 1
        and 0 < phi < 1
        and mu_f > 0
        and K_f > 0
        and K_s > 0
    ):
        raise ValueError("Material parameters outside physical ranges")
    G = E / (2 * (1 + nu))
    Kv = E * (1 - nu) / ((1 + nu) * (1 - 2 * nu))
    inverse_M = phi / K_f + (alpha - phi) / K_s
    if inverse_M <= 0:
        raise ValueError("Biot storage must be positive")
    storage = inverse_M + alpha**2 / Kv
    return dict(
        G=G,
        Kv=Kv,
        alpha=alpha,
        cv=k / (mu_f * storage),
        gamma=alpha / (Kv * inverse_M + alpha**2),
        K_f=K_f,
        K_s=K_s,
    )


def normalized(z, T):
    if not (math.isfinite(z) and math.isfinite(T) and T >= 0 and -1e-12 <= z <= 1 + 1e-12):
        raise ValueError("Point or time outside consolidation domain")
    z = min(1.0, max(0.0, z))
    if T == 0:
        return (0.0 if z == 0 else 1.0), 1 - z
    if T < 0.001:
        a = 2 * math.sqrt(T)

        def correction(s):
            return a / math.sqrt(math.pi) * math.exp(-((s / a) ** 2)) - s * math.erfc(s / a)

        return (
            0.0 if z == 0 else 1 - math.erfc(z / a) - math.erfc((2 - z) / a),
            1 - z + correction(2 - z) - correction(z),
        )
    p, integral = 0.0, 0.0
    for n in range(math.ceil(math.sqrt(40 / T) / math.pi) + 1):
        M = (n + 0.5) * math.pi
        decay = math.exp(-M * M * T)
        p += 2 / M * math.sin(M * z) * decay
        integral += 2 / (M * M) * math.cos(M * z) * decay
    return (0.0 if z == 0 else p), (0.0 if z == 1 else integral)


def point(c, load, H, z, time):
    ratio, integral = normalized(z, c["cv"] * time / (H * H))
    p0 = c["gamma"] * load
    p = p0 * ratio
    uz = H / c["Kv"] * (load * (1 - z) - c["alpha"] * p0 * integral)
    vm = 2 * c["G"] / c["Kv"] * abs(load - c["alpha"] * p)
    return p, uz, vm


def validate_fem_payload(payload):
    """Reject requests the production box/Taylor-Hood worker cannot honour."""
    if payload.get("structure"):
        raise ValueError(
            "Structural reservoir FEM meshing is not implemented. Select the explicitly labelled analytical column model."
        )
    if payload.get("element_type", "tet4") not in ("tet10", "hex27"):
        raise ValueError(
            "FEM uses quadratic displacement/linear pressure: select Tet10 or Hex27. Linear equal-order Biot elements are not implemented."
        )
    geo = payload.get("geometry", {})
    lengths = [geo.get(axis, 1.0) for axis in ("length", "width", "height")]
    sol = payload.get("solver", {})
    total, steps = sol.get("total_time", 10.0), sol.get("time_steps", 100)
    size = sol.get("element_size", 0.5)
    load = payload.get("load_magnitude", 1e6)
    if not all(math.isfinite(v) and v > 0 for v in (*lengths, total, size)):
        raise ValueError("Geometry, time and element size must be finite and positive")
    if not isinstance(steps, int) or isinstance(steps, bool) or not 1 <= steps <= 10000:
        raise ValueError("Time steps must be an integer between 1 and 10000")
    if not math.isfinite(load) or load < 0:
        raise ValueError("Compressive load must be finite and nonnegative")
    divisions = [max(1, math.ceil(L / size)) for L in lengths]
    if math.prod(divisions) > 100000:
        raise ValueError("Requested mesh exceeds 100000 box cells; increase element size")
    return divisions
