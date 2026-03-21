"""
Pre-configured simulation presets for common poroelastic benchmarks.

Each preset is a dictionary containing:
  - material : PoroelasticMaterial instance
  - geometry : dict with keys lx, ly, lz (domain size in metres)
  - mesh     : dict with element_type and n_elements per direction
  - time     : dict with T (total time), num_steps, dt
  - loading  : dict with P0 (applied traction in Pa)
  - name / description : human-readable identifiers
"""

from __future__ import annotations

from solver.material import PoroelasticMaterial

# -----------------------------------------------------------------------
# Materials
# -----------------------------------------------------------------------

BEREA_SANDSTONE = PoroelasticMaterial(
    E=14.4e9,          # 14.4 GPa
    nu=0.20,
    k=1.9e-13,         # ~190 mD
    alpha=0.79,
    phi=0.19,
    mu_f=1.0e-3,       # water at 20 C
    rho_s=2650.0,
    rho_f=1000.0,
    K_f=2.2e9,
    K_s=36.0e9,
)

INDIANA_LIMESTONE = PoroelasticMaterial(
    E=28.5e9,          # 28.5 GPa
    nu=0.29,
    k=5.0e-15,         # ~5 mD
    alpha=0.64,
    phi=0.12,
    mu_f=1.0e-3,
    rho_s=2710.0,
    rho_f=1000.0,
    K_f=2.2e9,
    K_s=70.0e9,        # calcite grains
)

# -----------------------------------------------------------------------
# Presets
# -----------------------------------------------------------------------


def _build_preset(
    name: str,
    description: str,
    material: PoroelasticMaterial,
    lx: float,
    ly: float,
    lz: float,
    n_elements: list[int],
    element_type: str,
    T: float,
    num_steps: int,
    P0: float,
) -> dict:
    return {
        "name": name,
        "description": description,
        "material": material,
        "geometry": {"lx": lx, "ly": ly, "lz": lz},
        "mesh": {"element_type": element_type, "n_elements": n_elements},
        "time": {"T": T, "num_steps": num_steps, "dt": T / num_steps},
        "loading": {"P0": P0},
    }


def get_preset(name: str, element_type: str = "tet4") -> dict:
    """Return a preset configuration by name.

    Parameters
    ----------
    name : str
        One of ``"terzaghi"`` or ``"mandel"`` (case-insensitive).
    element_type : str
        Element type: ``"tet4"``, ``"tet10"``, ``"hex8"``, or ``"hex27"``.

    Returns
    -------
    dict
        Full configuration dictionary ready for ``BiotSolver``.
    """
    key = name.strip().lower()

    if key == "terzaghi":
        return _build_preset(
            name="Terzaghi Consolidation",
            description=(
                "1D consolidation of a 1x1x1 m Berea Sandstone cube. "
                "Drained bottom, fixed top, roller laterals."
            ),
            material=BEREA_SANDSTONE,
            lx=1.0,
            ly=1.0,
            lz=1.0,
            n_elements=[4, 4, 10],
            element_type=element_type,
            T=10.0,
            num_steps=100,
            P0=1.0e6,  # 1 MPa
        )

    if key == "mandel":
        return _build_preset(
            name="Mandel Problem",
            description=(
                "2D Mandel consolidation of a 10x1x5 m Indiana Limestone block. "
                "Drained bottom, fixed top, roller laterals."
            ),
            material=INDIANA_LIMESTONE,
            lx=10.0,
            ly=1.0,
            lz=5.0,
            n_elements=[10, 2, 10],
            element_type=element_type,
            T=50.0,
            num_steps=200,
            P0=5.0e6,  # 5 MPa
        )

    available = ["terzaghi", "mandel"]
    raise ValueError(f"Unknown preset '{name}'. Available: {available}")


def list_presets() -> list[str]:
    """Return names of available presets."""
    return ["terzaghi", "mandel"]
