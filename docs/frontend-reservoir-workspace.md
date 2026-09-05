# Reservoir selection and simulation workspace

This revision replaces the empty new-simulation cube with a structural preview,
and replaces floating simulation instruments with measured layout slots.

## User-visible changes

- Searchable reservoir cards, source filters, keyboard navigation and explicit
  selection feedback. The preview uses the same top/thickness sampler as the
  analytical mesh, including the active footprint. Rotation, fit and labeled
  vertical exaggeration help inspect thin formations.
- Desktop: displacement Z, pore pressure and von Mises time histories on the
  left; profiles, space-time maps, tables, CSV and inspection on the right.
  The center retains approximately 60% of the usable width at 1440 px.
  Smaller viewports place readable panels below the stage.
- Pure black stage background, without scanlines or grain. Instrument panels
  and timeline occupy their own slots; large boundary-condition labels no
  longer cover the model. Conditions remain available in Details.
- One persistent WebGL canvas. The preview uses SVG; it does not create another
  WebGL context. The camera refits to the measured stage dimensions.

## Data and element consistency

The old demo recipes omitted `element_type`, and both the API and replay path
could fall back to Hex8. The selected type is now saved and legacy demo suffixes
are recovered. Analytical display meshes contain explicit 4/10/8/27-node
connectivity. Tet meshes include diagonals; hex meshes retain quadrangular
element edges. Quadratic meshes include shared midside nodes, plus face and
interior nodes for Hex27, displayed as node markers. Legacy surface payloads
retain their supplied edges instead of removing each triangle's longest edge.

The analytical API previously generated probe curves independently, including
a pressure-gradient proxy for von Mises. It now uses the same confined Biot /
Terzaghi implementation as the mesh. Existing FEM payloads take priority over
analytical generation; missing FEM results are not synthesized. Analytical
probe histories retain every solver time, independently of the animation's
frame budget. Charts use physical timestamps and preserve missing values.
Means and extrema describe line-probe samples, not reservoir volume averages.

Cache schema 3 regenerates replayable legacy analytical meshes with the new
topology. Quadratic meshes reserve budget for interpolation nodes; small
parametric examples remain cacheable, while large geometry is replayed from
its saved recipe without evicting neighboring runs.

The analytical path remains confined consolidation evaluated by column, not a
new general 3D FEM solver. True FEniCSx output is consumed as supplied; this
revision does not change the Python solver or certify its high-order export.

## Added open-data formations

The catalog now contains 14 examples: 9 with published structural geometry and
5 explicitly parametric illustrations. The four additions are regional saline
formations from the Norwegian CO2 Storage Atlas, not complete producing-field
simulation grids:

| Formation | Preview node grid | Active cells | Footprint envelope (km) |
| --- | ---: | ---: | ---: |
| Utsira | 14 × 51 | 301 | 105.5 × 421.5 |
| Skade | 18 × 51 | 385 | 94.5 × 272.5 |
| Gassum | 51 × 37 | 390 | 221.0 × 159.5 |
| Statfjord | 24 × 51 | 715 | 145.0 × 310.0 |

Sources: [SINTEF MRST datasets](https://www.sintef.no/projectweb/mrst/modules/mrst-core/data-sets/),
[CO2 Atlas archive](https://www.sintef.no/contentassets/124f261f170947a6bc51dd76aea66129/co2atlas.zip),
[SODIR open-data attribution / NLOD 2.0](https://www.sodir.no/fakta/data-og-analyser/apne-data/).

`scripts/bake_co2_atlas.py` reads ESRI ASCII rasters and matches top and thickness
by geographic coordinates: their origins and dimensions differ. It samples a
coarse grid and requires four valid corners per active cell. Nearest valid
values fill inactive nodes only. JSON assets retain source hashes, datum,
processing method and attribution. Reproduce with Python and NumPy:

```sh
python scripts/bake_co2_atlas.py path/to/extracted/co2atlas
```

The source grids supply geometry. Sandstone/brine properties are illustrative inputs, and reservoir pressure is a labeled hydrostatic estimate.
The UI explicitly states these limits; this is not a CO2 migration simulation.
