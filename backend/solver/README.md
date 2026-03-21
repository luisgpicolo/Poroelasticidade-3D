# FEniCSx Poroelastic Solver

3D Biot poroelasticity solver using FEniCSx/DOLFINx with Taylor-Hood P2-P1
mixed elements and monolithic backward-Euler time integration.

## Running with Docker (recommended)

```bash
docker build -t poroelastic-solver .
docker run -v ./results:/app/results poroelastic-solver --preset terzaghi
docker run -v ./results:/app/results poroelastic-solver --preset mandel --element hex8
```

## Running locally (requires FEniCSx installed)

```bash
python -m solver.run_simulation --preset terzaghi --element tet4
python -m solver.run_simulation --preset terzaghi --element tet10
python -m solver.run_simulation --preset terzaghi --element hex8
python -m solver.run_simulation --preset terzaghi --element hex27
```

## Running with a custom configuration

```bash
python -m solver.run_simulation --config config.json --element tet4
```

See `presets.py` for the expected configuration format.

## Output

Results are written to the `results/` directory:

- `<id>.json` — Frontend-compatible JSON with mesh, fields, and probe data
- `<id>_displacement.xdmf` / `<id>_pressure.xdmf` — XDMF files for ParaView

## Supported element types

| Key    | Description              |
|--------|--------------------------|
| tet4   | Linear tetrahedra        |
| tet10  | Quadratic tetrahedra     |
| hex8   | Trilinear hexahedra      |
| hex27  | Triquadratic hexahedra   |
