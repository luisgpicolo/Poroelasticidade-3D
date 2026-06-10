#!/usr/bin/env python3
"""Bake an Eclipse corner-point grid (GRDECL) into a compact structural
heightmap JSON consumed by the frontend's analytical solver
(frontend/src/lib/terzaghi-solver.ts -> ReservoirHeightmap).

For every (i,j) column of the corner-point grid it extracts the REAL top-surface
depth, gross thickness and active footprint, then decimates those maps to a
small node grid (default <= 51x51) that ships with the app. This preserves the
field's measured structure (anticline relief, irregular outline, thickness
variation) at a resolution a browser can mesh interactively.

Usage:
  py scripts/bake_reservoir_grid.py --name norne --credit "Norne (Equinor/OPM, ODbL)" \
      --source-url https://github.com/OPM/opm-data \
      --out frontend/src/lib/reservoir-grids/norne.json \
      GRID_FILE [MORE_FILES ...]

Multiple input files are parsed in order (Eclipse models often split SPECGRID/
COORD/ZCORN/ACTNUM across INCLUDE files). Keywords handled: SPECGRID, DIMENS,
COORD, ZCORN, ACTNUM, MAPAXES (ignored), with `--` comments and N*value repeats.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path


def tokenize(path: Path):
    """Yield raw tokens from a GRDECL file, stripping `--` comments.

    Handles the Eclipse quirks of a value glued to the section terminator
    (`3361.3901/`) and of free text after a terminating `/` on the same line
    (legal Eclipse comment — the rest of the line is ignored).
    """
    with open(path, "r", errors="replace") as fh:
        for line in fh:
            comment = line.find("--")
            if comment >= 0:
                line = line[:comment]
            stop_line = False
            for tok in line.split():
                if stop_line:
                    break
                if tok != "/" and "/" in tok:
                    head, _, _ = tok.partition("/")
                    if head:
                        yield head
                    yield "/"
                    stop_line = True
                    continue
                yield tok
                if tok == "/":
                    stop_line = True


def parse_files(paths):
    """Parse keywords of interest from a list of GRDECL files."""
    data = {"SPECGRID": None, "DIMENS": None, "COORD": None, "ZCORN": None, "ACTNUM": None}
    numeric_kw = {"COORD", "ZCORN", "ACTNUM"}
    dims_kw = {"SPECGRID", "DIMENS"}
    skip_kw_value_pattern = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")

    for path in paths:
        toks = tokenize(Path(path))
        current = None
        buf = None
        for tok in toks:
            if current is None:
                kw = tok.upper()
                if kw in numeric_kw or kw in dims_kw:
                    current = kw
                    buf = []
                continue
            if tok == "/":
                if current in dims_kw:
                    data[current] = [int(float(x)) for x in buf[:3]]
                else:
                    data[current] = buf
                current, buf = None, None
                continue
            # Expand N*value repeats
            if "*" in tok:
                n_s, _, v_s = tok.partition("*")
                try:
                    n = int(n_s)
                    v = float(v_s) if v_s else 0.0
                    buf.extend([v] * n)
                    continue
                except ValueError:
                    pass
            try:
                buf.append(float(tok))
            except ValueError:
                # Stray alpha token inside a numeric section (unexpected) —
                # tolerate single keywords like NOECHO between sections.
                if not skip_kw_value_pattern.match(tok):
                    raise
    return data


def bake(data, max_nodes=51, active_threshold=0.25):
    dims = data["SPECGRID"] or data["DIMENS"]
    if not dims:
        sys.exit("ERROR: no SPECGRID/DIMENS found")
    nx, ny, nz = dims
    coord = data["COORD"]
    zcorn = data["ZCORN"]
    if coord is None or zcorn is None:
        sys.exit("ERROR: COORD/ZCORN not found in the input files")
    if len(zcorn) != 8 * nx * ny * nz:
        sys.exit(f"ERROR: ZCORN size {len(zcorn)} != 8*{nx}*{ny}*{nz}")
    actnum = data["ACTNUM"]
    if actnum is None:
        actnum = [1.0] * (nx * ny * nz)

    # Pillar (x, y) from COORD top points -> areal footprint.
    xs, ys = [], []
    for p in range((nx + 1) * (ny + 1)):
        xs.append(coord[6 * p])
        ys.append(coord[6 * p + 1])
    length_m = max(xs) - min(xs)
    width_m = max(ys) - min(ys)

    # ZCORN index: i2 + 2*nx*j2 + 4*nx*ny*k2  (i2<2nx, j2<2ny, k2<2nz)
    def zc(i2, j2, k2):
        return zcorn[i2 + 2 * nx * j2 + 4 * nx * ny * k2]

    NaN = float("nan")
    top = [[NaN] * nx for _ in range(ny)]
    bot = [[NaN] * nx for _ in range(ny)]
    act = [[0] * nx for _ in range(ny)]

    for j in range(ny):
        for i in range(nx):
            col_top = math.inf
            col_bot = -math.inf
            col_act = False
            for k in range(nz):
                if actnum[i + nx * j + nx * ny * k] <= 0:
                    continue
                col_act = True
                for di in (0, 1):
                    for dj in (0, 1):
                        zt = zc(2 * i + di, 2 * j + dj, 2 * k)
                        zb = zc(2 * i + di, 2 * j + dj, 2 * k + 1)
                        if zt < col_top:
                            col_top = zt
                        if zb > col_bot:
                            col_bot = zb
            if col_act and col_bot > col_top:
                top[j][i] = col_top
                bot[j][i] = col_bot
                act[j][i] = 1

    n_active = sum(sum(r) for r in act)
    if n_active == 0:
        sys.exit("ERROR: no active columns found")

    # Decimate to <= max_nodes per axis (block average over active columns).
    scale = max(nx, ny) / float(max_nodes - 1)
    nu = max(2, min(max_nodes, int(round(nx / scale)) + 1)) if scale > 1 else nx + 1
    nv = max(2, min(max_nodes, int(round(ny / scale)) + 1)) if scale > 1 else ny + 1

    def block_stats(u0, u1, v0, v1):
        ssum_t = ssum_b = 0.0
        n = 0
        n_total = 0
        for j in range(v0, v1):
            for i in range(u0, u1):
                n_total += 1
                if act[j][i]:
                    ssum_t += top[j][i]
                    ssum_b += bot[j][i]
                    n += 1
        return n, n_total, ssum_t, ssum_b

    top_d = [[NaN] * (nu) for _ in range(nv)]
    thick_d = [[NaN] * (nu) for _ in range(nv)]
    act_d = [[0] * (nu - 1) for _ in range(nv - 1)]

    # Node maps: average around each node position; cell mask per decimated cell.
    for jv in range(nv):
        for iu in range(nu):
            ci = iu / (nu - 1) * nx
            cj = jv / (nv - 1) * ny
            half = max(1.0, nx / (nu - 1) / 2.0, ny / (nv - 1) / 2.0)
            u0 = max(0, int(math.floor(ci - half)))
            u1 = min(nx, max(u0 + 1, int(math.ceil(ci + half))))
            v0 = max(0, int(math.floor(cj - half)))
            v1 = min(ny, max(v0 + 1, int(math.ceil(cj + half))))
            n, _, st, sb = block_stats(u0, u1, v0, v1)
            if n > 0:
                t = st / n
                b = sb / n
                top_d[jv][iu] = t
                thick_d[jv][iu] = max(0.0, b - t)

    for jv in range(nv - 1):
        for iu in range(nu - 1):
            u0 = int(math.floor(iu / (nu - 1) * nx))
            u1 = max(u0 + 1, int(math.ceil((iu + 1) / (nu - 1) * nx)))
            v0 = int(math.floor(jv / (nv - 1) * ny))
            v1 = max(v0 + 1, int(math.ceil((jv + 1) / (nv - 1) * ny)))
            n, n_total, _, _ = block_stats(u0, u1, v0, v1)
            act_d[jv][iu] = 1 if (n_total > 0 and n / n_total >= active_threshold) else 0

    # Fill NaN holes by repeated nearest-neighbour dilation so the frontend's
    # bilinear sampling never sees NaN (inactive areas are masked anyway).
    def fill(grid):
        for _ in range(nu + nv):
            holes = 0
            for j in range(nv):
                for i in range(nu):
                    if not math.isnan(grid[j][i]):
                        continue
                    vals = []
                    for dj, di in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                        jj, ii = j + dj, i + di
                        if 0 <= jj < nv and 0 <= ii < nu and not math.isnan(grid[jj][ii]):
                            vals.append(grid[jj][ii])
                    if vals:
                        grid[j][i] = sum(vals) / len(vals)
                    else:
                        holes += 1
            if holes == 0:
                break
        for j in range(nv):
            for i in range(nu):
                if math.isnan(grid[j][i]):
                    grid[j][i] = 0.0

    fill(top_d)
    fill(thick_d)

    # Convert top DEPTH (positive down) to structural ELEVATION (higher = shallower).
    max_depth = max(max(r) for r in top_d)
    elev = [[round(max_depth - top_d[j][i], 1) for i in range(nu)] for j in range(nv)]
    thick = [[round(thick_d[j][i], 1) for i in range(nu)] for j in range(nv)]

    thick_vals = [thick[j][i] for j in range(nv) for i in range(nu)
                  if jv_cell_active(act_d, j, i, nu, nv)]
    mean_thick = sum(thick_vals) / len(thick_vals) if thick_vals else 0.0
    max_thick = max(thick_vals) if thick_vals else 0.0
    relief = max(max(r) for r in elev)

    return {
        "grid_dims": f"{nx}x{ny}x{nz}",
        "nu": nu,
        "nv": nv,
        "length_m": round(length_m, 1),
        "width_m": round(width_m, 1),
        "mean_thickness_m": round(mean_thick, 1),
        "max_thickness_m": round(max_thick, 1),
        "relief_m": round(relief, 1),
        "active_fraction": round(n_active / (nx * ny), 3),
        "top": elev,
        "thickness": thick,
        "active": act_d,
    }


def jv_cell_active(act_d, j, i, nu, nv):
    """Is node (j,i) adjacent to at least one active decimated cell?"""
    for dj in (-1, 0):
        for di in (-1, 0):
            jj, ii = j + dj, i + di
            if 0 <= jj < nv - 1 and 0 <= ii < nu - 1 and act_d[jj][ii]:
                return True
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+", help="GRDECL file(s) with SPECGRID/COORD/ZCORN[/ACTNUM]")
    ap.add_argument("--name", required=True)
    ap.add_argument("--credit", required=True, help="attribution string shown in the UI")
    ap.add_argument("--source-url", required=True)
    ap.add_argument("--license", dest="license_str", default="")
    ap.add_argument("--out", required=True)
    ap.add_argument("--max-nodes", type=int, default=51)
    args = ap.parse_args()

    data = parse_files(args.files)
    baked = bake(data, max_nodes=args.max_nodes)
    baked = {
        "name": args.name,
        "credit": args.credit,
        "source_url": args.source_url,
        "license": args.license_str,
        **baked,
    }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w") as fh:
        json.dump(baked, fh, separators=(",", ":"))
    size_kb = out.stat().st_size / 1024
    print(f"OK {args.name}: grid {baked['grid_dims']} -> {baked['nu']}x{baked['nv']} nodes, "
          f"{baked['length_m']/1000:.1f} x {baked['width_m']/1000:.1f} km, "
          f"thickness mean {baked['mean_thickness_m']} m / max {baked['max_thickness_m']} m, "
          f"relief {baked['relief_m']} m, active {baked['active_fraction']*100:.0f}%, "
          f"{size_kb:.0f} KB -> {out}")


if __name__ == "__main__":
    main()
