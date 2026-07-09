"""
Sphere-octant mesh generation for the Cryer benchmark (gmsh + DOLFINx).

Builds one octant (1/8th, x, y, z >= 0) of a sphere of radius R with the
gmsh OCC Python API — ``addSphere`` + boolean intersection with a box, the
standard DOLFINx 0.9 demo pattern — and imports it through
``dolfinx.io.gmshio.model_to_mesh``.

Physical facet groups (used as Dirichlet/Neumann markers by the FEM
solver):

    1 : curved spherical surface   (drained, traction -P0*n)
    2 : symmetry plane x = 0       (u_x = 0, impermeable/natural)
    3 : symmetry plane y = 0       (u_y = 0, impermeable/natural)
    4 : symmetry plane z = 0       (u_z = 0, impermeable/natural)

The gmsh import happens lazily inside :func:`build_octant_mesh` so this
module stays importable (e.g. for py_compile / unit collection) on
machines without gmsh; a clear error message suggests ``pip install
gmsh`` if it is missing at run time (the dolfinx/dolfinx:v0.9.0 image
normally ships it).
"""

from __future__ import annotations

import numpy as np

__all__ = [
    "SURFACE_TAG",
    "SYMMETRY_X_TAG",
    "SYMMETRY_Y_TAG",
    "SYMMETRY_Z_TAG",
    "build_octant_mesh",
    "check_octant_surface_areas",
]

SURFACE_TAG = 1     # curved spherical surface
SYMMETRY_X_TAG = 2  # plane x = 0
SYMMETRY_Y_TAG = 3  # plane y = 0
SYMMETRY_Z_TAG = 4  # plane z = 0
_VOLUME_TAG = 1


def build_octant_mesh(
    R: float,
    h: float,
    comm=None,
    model_rank: int = 0,
    verbose: bool = False,
):
    """Generate the sphere-octant mesh and import it into DOLFINx.

    Parameters
    ----------
    R : float
        Sphere radius (m).
    h : float
        Characteristic mesh size (m).
    comm : MPI communicator, optional
        Defaults to ``MPI.COMM_WORLD``.  The gmsh model is built on
        ``model_rank`` and distributed by ``model_to_mesh``.
    model_rank : int
        Rank on which the gmsh model is built.
    verbose : bool
        Enable gmsh terminal output.

    Returns
    -------
    (domain, cell_tags, facet_tags)
        ``dolfinx.mesh.Mesh`` plus the cell/facet ``MeshTags`` carrying
        the physical groups listed in the module docstring.  Facet-to-cell
        connectivity is already created.
    """
    try:
        import gmsh
    except ImportError as exc:  # pragma: no cover - environment dependent
        raise RuntimeError(
            "The gmsh Python API is required to build the Cryer sphere-"
            "octant mesh but could not be imported. Inside the "
            "dolfinx/dolfinx:v0.9.0 container it is normally available; "
            "otherwise install it with:  pip install gmsh"
        ) from exc

    from dolfinx.io import gmshio
    from mpi4py import MPI

    if comm is None:
        comm = MPI.COMM_WORLD

    R = float(R)
    h = float(h)
    if R <= 0.0 or h <= 0.0:
        raise ValueError(f"R and h must be positive, got R={R}, h={h}")

    gmsh.initialize()
    try:
        gmsh.option.setNumber("General.Terminal", 1 if verbose else 0)

        if comm.rank == model_rank:
            gmsh.model.add("cryer_octant")

            # Octant = sphere INTERSECT box [0, R]^3 (boolean, OCC kernel)
            sphere = gmsh.model.occ.addSphere(0.0, 0.0, 0.0, R)
            box = gmsh.model.occ.addBox(0.0, 0.0, 0.0, R, R, R)
            out, _ = gmsh.model.occ.intersect(
                [(3, sphere)], [(3, box)], removeObject=True, removeTool=True
            )
            gmsh.model.occ.synchronize()

            volumes = gmsh.model.getEntities(3)
            if len(volumes) != 1:
                raise RuntimeError(
                    f"Octant boolean intersection produced {len(volumes)} "
                    "volumes (expected 1)"
                )
            vol_tag = volumes[0][1]

            # Classify the 4 boundary surfaces by their center of mass:
            # each flat quarter-disc has exactly one coordinate ~ 0, the
            # curved patch has center of mass (R/2, R/2, R/2).
            surfaces = gmsh.model.getBoundary(
                [(3, vol_tag)], oriented=False, recursive=False
            )
            tol = 1.0e-6 * R
            curved = []
            planes = {SYMMETRY_X_TAG: [], SYMMETRY_Y_TAG: [], SYMMETRY_Z_TAG: []}
            for dim, tag in surfaces:
                com = gmsh.model.occ.getCenterOfMass(dim, tag)
                if abs(com[0]) < tol:
                    planes[SYMMETRY_X_TAG].append(tag)
                elif abs(com[1]) < tol:
                    planes[SYMMETRY_Y_TAG].append(tag)
                elif abs(com[2]) < tol:
                    planes[SYMMETRY_Z_TAG].append(tag)
                else:
                    curved.append(tag)
            if len(curved) != 1 or any(len(v) != 1 for v in planes.values()):
                raise RuntimeError(
                    "Octant surface classification failed: "
                    f"curved={curved}, planes={planes}"
                )

            gmsh.model.addPhysicalGroup(2, curved, SURFACE_TAG)
            gmsh.model.setPhysicalName(2, SURFACE_TAG, "curved_surface")
            for ptag, name in (
                (SYMMETRY_X_TAG, "symmetry_x0"),
                (SYMMETRY_Y_TAG, "symmetry_y0"),
                (SYMMETRY_Z_TAG, "symmetry_z0"),
            ):
                gmsh.model.addPhysicalGroup(2, planes[ptag], ptag)
                gmsh.model.setPhysicalName(2, ptag, name)
            gmsh.model.addPhysicalGroup(3, [vol_tag], _VOLUME_TAG)
            gmsh.model.setPhysicalName(3, _VOLUME_TAG, "octant")

            # Uniform characteristic size h
            gmsh.model.mesh.setSize(gmsh.model.getEntities(0), h)
            gmsh.option.setNumber("Mesh.MeshSizeMax", h)
            gmsh.option.setNumber("Mesh.MeshSizeMin", 0.0)

            gmsh.model.mesh.generate(3)

        result = gmshio.model_to_mesh(gmsh.model, comm, model_rank, gdim=3)
    finally:
        gmsh.finalize()

    # dolfinx <= 0.9 returns a (mesh, cell_tags, facet_tags) tuple; newer
    # versions return a MeshData named tuple. Support both.
    if hasattr(result, "mesh"):
        domain = result.mesh
        cell_tags = result.cell_tags
        facet_tags = result.facet_tags
    else:
        domain, cell_tags, facet_tags = result

    tdim = domain.topology.dim
    domain.topology.create_connectivity(tdim - 1, tdim)

    # Sanity: all four facet groups must be present somewhere globally
    for tag, name in (
        (SURFACE_TAG, "curved surface"),
        (SYMMETRY_X_TAG, "x=0 plane"),
        (SYMMETRY_Y_TAG, "y=0 plane"),
        (SYMMETRY_Z_TAG, "z=0 plane"),
    ):
        n_local = len(facet_tags.find(tag))
        n_global = comm.allreduce(n_local, op=MPI.SUM)
        if n_global == 0:
            raise RuntimeError(
                f"Octant mesh is missing facet tag {tag} ({name})"
            )

    return domain, cell_tags, facet_tags


def check_octant_surface_areas(domain, facet_tags, R: float, rtol: float = 0.05) -> dict:
    """Verify the tagged boundary areas against the exact octant geometry.

    Curved patch: pi R^2 / 2; each symmetry quarter-disc: pi R^2 / 4.
    The faceted (straight-sided) discretisation slightly underestimates
    the curved area, hence the loose default tolerance.  Returns the
    computed areas; raises ``RuntimeError`` on mismatch.
    """
    import ufl
    from dolfinx import default_scalar_type, fem
    from mpi4py import MPI

    comm = domain.comm
    ds = ufl.Measure("ds", domain=domain, subdomain_data=facet_tags)
    one = fem.Constant(domain, default_scalar_type(1.0))
    expected = {
        SURFACE_TAG: 0.5 * np.pi * R**2,
        SYMMETRY_X_TAG: 0.25 * np.pi * R**2,
        SYMMETRY_Y_TAG: 0.25 * np.pi * R**2,
        SYMMETRY_Z_TAG: 0.25 * np.pi * R**2,
    }
    areas = {}
    for tag, exact in expected.items():
        local = fem.assemble_scalar(fem.form(one * ds(tag)))
        area = comm.allreduce(local, op=MPI.SUM)
        areas[tag] = float(area)
        if abs(area - exact) > rtol * exact:
            raise RuntimeError(
                f"Facet tag {tag}: area {area:.6e} deviates from the exact "
                f"{exact:.6e} by more than {rtol:.0%} — mesh tagging is "
                "wrong or the mesh is far too coarse."
            )
    return areas
