#!/usr/bin/env python3
"""Bake the REAL Groningen field structure into the frontend heightmap JSON.

Inputs (TNO/NAM via Zenodo record 17232638, CC BY 4.0):
  - Top_Rotliegend_depth.csv      X,Y,depth  (~50 m posting, m TVD, RD New)
  - ReservoirModel_thickness.csv  X,Y,thickness (~500 m posting, m)
  - Groningen_field_outline.csv   x,y polygon (field outline)

Output: same JSON shape as bake_reservoir_grid.py (top elevation / thickness /
active mask node grids + footprint), masked by the real field outline.

Usage:
  py scripts/bake_groningen_csv.py TOP.csv THICK.csv OUTLINE.csv --out OUT.json
"""

from __future__ import annotations

import argparse
import csv
import json
import math
from pathlib import Path


def read_xyv(path, vcol):
    pts = []
    with open(path, "r", encoding="utf-8-sig", newline="") as fh:
        rd = csv.reader(fh)
        header = next(rd)
        for row in rd:
            if len(row) < 3:
                continue
            try:
                pts.append((float(row[0]), float(row[1]), float(row[2])))
            except ValueError:
                continue
    return pts


def read_poly(path):
    poly = []
    with open(path, "r", encoding="utf-8-sig", newline="") as fh:
        rd = csv.reader(fh)
        next(rd)
        for row in rd:
            if len(row) < 2:
                continue
            try:
                poly.append((float(row[0]), float(row[1])))
            except ValueError:
                continue
    return poly


def point_in_poly(x, y, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def bin_to_nodes(pts, x0, y0, dx, dy, nu, nv):
    """Average point values into node bins (node i,j covers a dx x dy cell)."""
    ssum = [[0.0] * nu for _ in range(nv)]
    cnt = [[0] * nu for _ in range(nv)]
    for (x, y, v) in pts:
        i = int(round((x - x0) / dx))
        j = int(round((y - y0) / dy))
        if 0 <= i < nu and 0 <= j < nv:
            ssum[j][i] += v
            cnt[j][i] += 1
    NaN = float("nan")
    out = [[(ssum[j][i] / cnt[j][i]) if cnt[j][i] else NaN for i in range(nu)]
           for j in range(nv)]
    return out


def fill(grid, nu, nv):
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("top_csv")
    ap.add_argument("thick_csv")
    ap.add_argument("outline_csv")
    ap.add_argument("--out", required=True)
    ap.add_argument("--max-nodes", type=int, default=51)
    args = ap.parse_args()

    top_pts = read_xyv(args.top_csv, "depth")
    thick_pts = read_xyv(args.thick_csv, "thickness")
    poly = read_poly(args.outline_csv)
    # Decimate the outline polygon for the in-polygon tests (it is ~50 m dense).
    poly_d = poly[:: max(1, len(poly) // 2000)]

    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    margin = 1000.0
    x0, x1 = min(xs) - margin, max(xs) + margin
    y0, y1 = min(ys) - margin, max(ys) + margin
    length_m = x1 - x0
    width_m = y1 - y0

    n = args.max_nodes
    if length_m >= width_m:
        nu = n
        nv = max(2, int(round(n * width_m / length_m)))
    else:
        nv = n
        nu = max(2, int(round(n * length_m / width_m)))
    dx = length_m / (nu - 1)
    dy = width_m / (nv - 1)

    top_d = bin_to_nodes(top_pts, x0, y0, dx, dy, nu, nv)
    thick_d = bin_to_nodes(thick_pts, x0, y0, dx, dy, nu, nv)
    fill(top_d, nu, nv)
    fill(thick_d, nu, nv)

    # Active cells: cell centre inside the real field outline.
    act = [[0] * (nu - 1) for _ in range(nv - 1)]
    n_act = 0
    for j in range(nv - 1):
        for i in range(nu - 1):
            cx = x0 + (i + 0.5) * dx
            cy = y0 + (j + 0.5) * dy
            if point_in_poly(cx, cy, poly_d):
                act[j][i] = 1
                n_act += 1

    max_depth = max(max(r) for r in top_d)
    elev = [[round(max_depth - top_d[j][i], 1) for i in range(nu)] for j in range(nv)]
    thick = [[round(thick_d[j][i], 1) for i in range(nu)] for j in range(nv)]

    thick_vals = []
    for j in range(nv - 1):
        for i in range(nu - 1):
            if act[j][i]:
                thick_vals.append(thick[j][i])
    mean_thick = sum(thick_vals) / len(thick_vals) if thick_vals else 0.0

    baked = {
        "name": "Groningen",
        "credit": "Groningen (NAM/TNO, Zenodo 17232638, CC BY 4.0)",
        "source_url": "https://zenodo.org/records/17232638",
        "license": "CC BY 4.0",
        "grid_dims": f"csv {len(top_pts)} pts top / {len(thick_pts)} pts thickness",
        "nu": nu,
        "nv": nv,
        "length_m": round(length_m, 1),
        "width_m": round(width_m, 1),
        "mean_thickness_m": round(mean_thick, 1),
        "max_thickness_m": round(max(thick_vals) if thick_vals else 0.0, 1),
        "relief_m": round(max(max(r) for r in elev), 1),
        "active_fraction": round(n_act / ((nu - 1) * (nv - 1)), 3),
        "top": elev,
        "thickness": thick,
        "active": act,
    }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w") as fh:
        json.dump(baked, fh, separators=(",", ":"))
    print(f"OK Groningen: {nu}x{nv} nodes, {length_m/1000:.1f} x {width_m/1000:.1f} km, "
          f"thickness mean {baked['mean_thickness_m']} m, relief {baked['relief_m']} m, "
          f"active {baked['active_fraction']*100:.0f}%, {out.stat().st_size/1024:.0f} KB")


if __name__ == "__main__":
    main()
