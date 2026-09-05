"""Export actual quadratic FEM nodes and evaluated fields, without zero fillers."""

import numpy as np
import ufl
from dolfinx import fem, geometry
from scipy.spatial import ConvexHull, Delaunay


def _cells_for_points(domain, points):
    tree = geometry.bb_tree(domain, domain.topology.dim)
    candidates = geometry.compute_collisions_points(tree, points)
    collisions = geometry.compute_colliding_cells(domain, candidates, points)
    cells = []
    for i in range(len(points)):
        matches = collisions.links(i)
        if not len(matches):
            raise ValueError(f"FEM sample {i} is outside the computed mesh")
        cells.append(matches[0])
    return np.asarray(cells, dtype=np.int32)


def _von_mises(u, mat):
    eps = ufl.sym(ufl.grad(u))
    stress = mat.lame_lambda * ufl.tr(eps) * ufl.Identity(3) + 2 * mat.lame_mu * eps
    dev = stress - ufl.tr(stress) / 3 * ufl.Identity(3)
    return ufl.sqrt(1.5 * ufl.inner(dev, dev))


def build_fem_payload(biot, records, element_type):
    """P2/Q2 displacement nodes; P1/Q1 pressure evaluated on those nodes.

    Stress is evaluated directly from grad(u) at each node and averaged only
    across incident cells (a documented nodal recovery). Probe stress is evaluated
    directly at the probe location in its containing cell, without nodal recovery.
    Serial export only: MPI partitions must be gathered explicitly before export.
    """
    domain = biot.domain
    if domain.comm.size != 1:
        raise ValueError(
            "JSON export requires one MPI rank; partition gathering is not implemented"
        )
    cell_name = domain.topology.cell_type.name
    V, _ = biot.W.sub(0).collapse()
    Q, _ = biot.W.sub(1).collapse()
    S = fem.functionspace(domain, ("Lagrange", 2))
    u, p = fem.Function(V), fem.Function(Q)
    points = np.asarray(S.tabulate_dof_coordinates())
    cells = np.asarray(
        [S.dofmap.cell_dofs(c) for c in range(domain.topology.index_map(3).size_local)]
    )
    if cells.shape[1] != (10 if element_type == "tet10" else 27):
        raise ValueError("Requested element type does not match FEM interpolation space")
    point_cells = _cells_for_points(domain, points)
    # A geometrically affine box can be displayed with planar triangles,
    # including every midside/face node on each exterior facet.
    surface, edges = [], set()
    scale = max(biot.geom.values())
    tol = max(scale * 1e-10, 1e-12)
    for nodes in cells:
        xyz = points[nodes]
        for axis, L in enumerate((biot.geom["lx"], biot.geom["ly"], biot.geom["lz"])):
            for boundary in (0.0, L):
                face = nodes[np.abs(xyz[:, axis] - boundary) < tol]
                if len(face) not in (6, 9):
                    continue
                uv = points[face][:, [d for d in range(3) if d != axis]]
                triangles = Delaunay(uv).simplices
                for triangle in triangles:
                    surface.extend([3, *face[triangle].tolist()])
        # Physical element edges: convex-hull facet intersections. Edge nodes
        # are collinear with a hull edge; coplanar triangulation diagonals are
        # excluded by detecting the adjacent facet normals.
        hull = ConvexHull(xyz)
        candidate_edges = {}
        for face_index, triangle in enumerate(hull.simplices):
            normal = hull.equations[face_index, :3]
            for a, b in (
                (triangle[0], triangle[1]),
                (triangle[1], triangle[2]),
                (triangle[2], triangle[0]),
            ):
                candidate_edges.setdefault(tuple(sorted((int(a), int(b)))), []).append(normal)
        for (a, b), normals in candidate_edges.items():
            if len(normals) < 2 or np.linalg.norm(np.cross(normals[0], normals[1])) < 1e-7:
                continue
            delta = xyz[b] - xyz[a]
            t = (xyz - xyz[a]) @ delta / (delta @ delta)
            on_line = np.linalg.norm(xyz - (xyz[a] + t[:, None] * delta), axis=1) < tol
            ids = np.where(on_line & (t >= -1e-10) & (t <= 1 + 1e-10))[0]
            ordered = ids[np.argsort(t[ids])]
            for a1, b1 in zip(ordered[:-1], ordered[1:]):
                edges.add(tuple(sorted((int(nodes[a1]), int(nodes[b1])))))
    node_stress = fem.Expression(_von_mises(u, biot.mat), S.element.interpolation_points())
    z = np.linspace(0.0, biot.geom["lz"], 50)
    probes = np.column_stack(
        (np.full(50, biot.geom["lx"] / 2), np.full(50, biot.geom["ly"] / 2), z)
    )
    probe_cells = _cells_for_points(domain, probes)
    reference_points = np.vstack(
        [
            domain.geometry.cmap.pull_back(
                probes[i : i + 1], domain.geometry.x[domain.geometry.dofmap[cell]]
            )
            for i, cell in enumerate(probe_cells)
        ]
    )
    probe_stress = fem.Expression(_von_mises(u, biot.mat), reference_points)
    times = [0.0]
    fields = {
        name: [np.zeros(len(points)).tolist()] for name in ("displacement", "pressure", "von_mises")
    }
    probe_steps = [
        dict(time=0.0, step=0, displacement_z=[0.0] * 50, pressure=[0.0] * 50, von_mises=[0.0] * 50)
    ]
    counts = np.bincount(cells.ravel(), minlength=len(points))
    if np.any(counts == 0):
        raise ValueError("Unconnected FEM nodes in export")
    for record in records:
        if record["info"]["converged_reason"] <= 0:
            raise ValueError("Unconverged FEM step cannot be exported")
        u.x.array[:] = record["u"]
        p.x.array[:] = record["p"]
        u.x.scatter_forward()
        p.x.scatter_forward()
        displacement = u.eval(points, point_cells)[:, 2]
        pressure = p.eval(points, point_cells).reshape(-1)
        vm_cells = node_stress.eval(domain, np.arange(len(cells), dtype=np.int32)).reshape(
            len(cells), -1
        )
        vm = np.bincount(cells.ravel(), weights=vm_cells.ravel(), minlength=len(points)) / counts
        pv = probe_stress.eval(domain, probe_cells).reshape(50, 50).diagonal()
        pu = u.eval(probes, probe_cells)[:, 2]
        pp = p.eval(probes, probe_cells).reshape(-1)
        if not all(np.isfinite(a).all() for a in (displacement, pressure, vm, pv, pu, pp)):
            raise ValueError("Non-finite FEM field cannot be exported")
        times.append(float(record["time"]))
        for name, arr in (
            ("displacement", displacement),
            ("pressure", pressure),
            ("von_mises", vm),
        ):
            fields[name].append(arr.tolist())
        probe_steps.append(
            dict(
                time=times[-1],
                step=record["step"],
                displacement_z=pu.tolist(),
                pressure=pp.tolist(),
                von_mises=pv.tolist(),
            )
        )
    return {
        "mesh": dict(
            vertices=points.ravel().tolist(),
            cells=surface,
            edges=[v for edge in sorted(edges) for v in edge],
            element_type=element_type,
            elements=cells.tolist(),
            node_indices=list(range(len(points))),
            time_steps=times,
            fields=fields,
        ),
        "probes": {
            "probe_lines": [
                dict(
                    id="center",
                    label="FEM centre line",
                    positions=z.tolist(),
                    timesteps=probe_steps,
                )
            ]
        },
        "provenance": {
            "model": "biot_3d",
            "displacement": "signed_z",
            "pressure_space": "P1" if cell_name == "tetrahedron" else "Q1",
            "displacement_space": "P2" if cell_name == "tetrahedron" else "Q2",
            "initial_state": "unloaded t=0-; load applied for t>0",
            "nodal_von_mises": "incident-cell average of stress evaluated from FEM gradients",
            "probe_von_mises": "stress evaluated from FEM gradients in containing cell",
        },
    }
