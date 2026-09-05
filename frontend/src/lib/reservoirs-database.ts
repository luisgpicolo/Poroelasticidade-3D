import utsiraGrid from "@/lib/reservoir-grids/utsira.json";
import skadeGrid from "@/lib/reservoir-grids/skade.json";
import gassumGrid from "@/lib/reservoir-grids/gassum.json";
import statfjordGrid from "@/lib/reservoir-grids/statfjord.json";
// Reservoir examples: nine published structural grids and five explicitly
// parametric field illustrations. Open CO2 Atlas entries are regional saline
// formations, not complete producing-field simulation models. Material values
// can be representative: check each entry's assumptions and source attribution.
//
// All values in SI units (m, Pa, m^2, Pa.s).

import type { ReservoirStructure } from "@/lib/terzaghi-solver";

// REAL structural geometry baked from published reservoir grids/maps
// (scripts/bake_reservoir_grid.py and scripts/bake_groningen_csv.py).
// Each JSON holds node grids of top elevation + thickness and the field's
// real active outline, decimated from the original corner-point/CSV data.
import groningenGrid from "@/lib/reservoir-grids/groningen.json";
import norneGrid from "@/lib/reservoir-grids/norne.json";
import volveGrid from "@/lib/reservoir-grids/volve.json";
import namoradoGrid from "@/lib/reservoir-grids/namorado.json";
import johansenGrid from "@/lib/reservoir-grids/johansen.json";

/** Adapt a baked grid JSON to the solver's heightmap structure. */
function realStructure(g: {
  top: number[][];
  thickness: number[][];
  active?: number[][];
  credit: string;
}): ReservoirStructure {
  return {
    heightmap: {
      top: g.top,
      thickness: g.thickness,
      active: g.active,
      credit: g.credit,
    },
  };
}

export interface ReservoirSource {
  title: string;
  url: string;
}

export interface ReservoirExample {
  id: string;
  name: string;
  country: string;
  basin: string;
  operator: string;
  discoveryYear: string;
  reservoirType: string;
  lithology: "sandstone" | "carbonate";
  depth_m: number;
  reservoirPressure_pa: number;
  fluidType: string;
  color_hex: string;
  /** Box idealization of the field, meters. */
  geometry: { length: number; width: number; height: number };
  /** Structural shape (anticline relief, undulations, flank thinning) so the
   *  3D view shows a geological geometry instead of a flat slab. Relief values
   *  anchored on documented closures where available. */
  structure: ReservoirStructure;
  /** Material / poroelastic properties, SI. */
  material: {
    young_modulus: number; // Pa
    poisson_ratio: number; // -
    permeability: number; // m^2
    biot_coefficient: number; // -
    porosity: number; // fraction
    fluid_viscosity: number; // Pa.s
  };
  description: string;
  poroelasticRelevance: string;
  dataConfidence: string;
  sources: ReservoirSource[];
}

export const RESERVOIR_EXAMPLES: ReservoirExample[] = [
  {
    id: "groningen",
    name: "Groningen",
    country: "Netherlands",
    basin: "Southern Permian Basin (northeastern Netherlands)",
    operator: "NAM (Shell / ExxonMobil)",
    discoveryYear: "1959",
    reservoirType: "Aeolian/fluvial sandstone (Slochteren, Rotliegend, Permian)",
    lithology: "sandstone",
    depth_m: 2875,
    reservoirPressure_pa: 35e6,
    fluidType: "Natural gas (~81% methane)",
    color_hex: "#6aa84f",
    // REAL geometry: NAM/TNO Top Rotliegend depth + reservoir thickness +
    // field outline (Zenodo 17232638, CC BY 4.0), baked to a 39x51 map.
    geometry: { length: 35800, width: 46300, height: 219 },
    structure: realStructure(groningenGrid),
    material: {
      young_modulus: 10e9,
      poisson_ratio: 0.2,
      permeability: 1.97e-13,
      biot_coefficient: 0.9,
      porosity: 0.18,
      fluid_viscosity: 2e-5,
    },
    description:
      "One of the world's largest gas fields, in Slochteren sandstone (~2,875 m). Modeled as a 35.8 × 46.3 km box with 219 m average thickness: the field-outline envelope (TNO/Zenodo), with a productive area of ~900 km². Initial pressure ~35 MPa.",
    poroelasticRelevance:
      "A classic global poroelasticity case: production reduced pore pressure from ~35 to ~7–9.5 MPa over ~55 years, increasing effective stress and compacting the sandstone, causing subsidence and induced seismicity. A reference case for Biot consolidation simulators.",
    dataConfidence:
      "REAL GEOMETRY: Rotliegend top, NAM reservoir-model thickness, and field outline (TNO/Zenodo 17232638, CC BY 4.0), resampled to a 39×51 map (scripts/bake_groningen_csv.py). Depth, pressure, porosity, and permeability are sourced (NLOG/NS Energy; 200 mD = 1.97e-13 m²). E = 10 GPa is a base case (range 3–22 GPa; laboratory static ~4–6 GPa). Biot 0.9 and viscosity 2e-5 are typical of the lithology/fluid.",
    sources: [
      { title: "TNO — Groningen seismic source model input data (Zenodo 17232638, CC BY 4.0)", url: "https://zenodo.org/records/17232638" },
      { title: "Geology of the Groningen field — Netherlands Journal of Geosciences", url: "https://www.cambridge.org/core/journals/netherlands-journal-of-geosciences/article/geology-of-the-groningen-field-an-overview/9947C006B646623624ADF30D3C6C8CC5" },
      { title: "Groningen gas field — NLOG (Dutch regulator)", url: "https://www.nlog.nl/en/groningen-gasfield" },
      { title: "Pijnenburg et al. (2019) — Inelastic Deformation of the Slochteren Sandstone, JGR", url: "https://agupubs.onlinelibrary.wiley.com/doi/abs/10.1029/2019JB017366" },
    ],
  },
  {
    id: "ekofisk",
    name: "Ekofisk",
    country: "Norway",
    basin: "North Sea (Central Graben)",
    operator: "ConocoPhillips Skandinavia",
    discoveryYear: "1969",
    reservoirType: "Naturally fractured carbonate (chalk, Ekofisk/Tor Formation)",
    lithology: "carbonate",
    depth_m: 3000,
    reservoirPressure_pa: 48.3e6,
    fluidType: "Light oil (~36 API)",
    color_hex: "#e8dcc8",
    geometry: { length: 11200, width: 5400, height: 305 },
    // Vertical closure ~244 m documented (Wikipedia/Sodir) — salt-induced dome.
    structure: { relief_m: 244, undulation_m: 35, flank_thinning: 0.5, seed: 22 },
    material: {
      young_modulus: 1.5e9,
      poisson_ratio: 0.25,
      permeability: 9.869e-15,
      biot_coefficient: 0.9,
      porosity: 0.375,
      fluid_viscosity: 0.01,
    },
    description:
      "Giant, very-high-porosity chalk reservoir (30–48%) in an ~11.2 × 5.4 km anticline at ~3,000 m. Producing since 1971; a classic global case of carbonate compaction and seabed subsidence.",
    poroelasticRelevance:
      "An international consolidation reference: depletion caused pore collapse and water weakening, producing ~9–10 m of seabed subsidence and requiring platform elevation. Ideal for validating pressure-to-deformation-to-displacement coupling.",
    dataConfidence:
      "Geometry corrected to an ~11.2 × 5.4 km anticline with a 305 m hydrocarbon column (Sodir/Wikipedia). Depth, pressure (~48.3 MPa), and porosity (~0.375) are sourced. E = 1.5 GPa (soft chalk, range 0.5–5 GPa), Biot 0.9, and viscosity 0.01 Pa.s are typical/estimated; effective k ~10 mD (with fractures).",
    sources: [
      { title: "Norwegian Petroleum (Sodir/NPD) — Field: Ekofisk", url: "https://www.norskpetroleum.no/en/facts/field/ekofisk/" },
      { title: "Frontiers in Physics — Compaction of North-Sea Chalk (Ekofisk)", url: "https://www.frontiersin.org/articles/10.3389/fphy.2016.00004/full" },
      { title: "Ekofisk oil field — Wikipedia", url: "https://en.wikipedia.org/wiki/Ekofisk_oil_field" },
    ],
  },
  {
    id: "lula-tupi",
    name: "Lula (Tupi)",
    country: "Brazil",
    basin: "Santos Basin (pre-salt)",
    operator: "Petrobras",
    discoveryYear: "2006",
    reservoirType: "Microbial carbonate (Barra Velha Formation, Aptian)",
    lithology: "carbonate",
    depth_m: 5000,
    reservoirPressure_pa: 56.9e6,
    fluidType: "Light-to-medium oil (28–30 API), high CO2",
    color_hex: "#2a9d8f",
    geometry: { length: 50000, width: 32000, height: 250 },
    // Microbial carbonate buildups → stronger local undulation (mounds).
    structure: { relief_m: 300, undulation_m: 90, flank_thinning: 0.45, seed: 33 },
    material: {
      young_modulus: 30e9,
      poisson_ratio: 0.22,
      permeability: 9.869e-14,
      biot_coefficient: 0.8,
      porosity: 0.12,
      fluid_viscosity: 0.001,
    },
    description:
      "Giant pre-salt field in the Santos Basin, discovered in 2006. A microbial carbonate reservoir (Barra Velha) at ~5,000 m TVDSS, beneath ~2,000 m of water and ~2,000 m of salt. Area ~50 × 32 km, with light-to-medium, high-CO2 oil.",
    poroelasticRelevance:
      "A stiff (E ~30 GPa), naturally fractured carbonate under high pressure, often overpressured beneath salt. Depletion causes effective-stress changes relevant to compaction, fault reactivation, and salt-seal integrity; poroelastic parameters (α and moduli) are central.",
    dataConfidence:
      "E = 30 GPa and ν = 0.22 come from a Barra Velha geomechanical study (UCS ~43 MPa). Area ~1,600 km², pressure 56.9 MPa, and API gravity are sourced. Porosity 0.12, k = 100 mD (9.869e-14 m²), Biot 0.8, and viscosity ~1 cP represent pre-salt lithology/live oil, not published Lula measurements.",
    sources: [
      { title: "Fault reactivation in a carbonate field in Brazil — ScienceDirect (E=30 GPa, ν=0.22)", url: "https://www.sciencedirect.com/science/article/abs/pii/S0264817223000375" },
      { title: "EOR with CO2 geosequestration: Pre-salt Brazil — JPEPT (28-30 API, ~56.9 MPa)", url: "https://link.springer.com/article/10.1007/s13202-021-01102-8" },
      { title: "Pre-salt Aptian carbonate reservoirs, Santos Basin — Petroleum Geoscience (φ 5-15%, k 1-100 mD)", url: "https://www.earthdoc.org/content/journals/10.1144/petgeo2023-045" },
    ],
  },
  {
    id: "ghawar-arab-d",
    name: "Ghawar (Arab-D)",
    country: "Saudi Arabia",
    basin: "Eastern Arabian Platform",
    operator: "Saudi Aramco",
    discoveryYear: "1948",
    reservoirType: "Carbonate (Arab-D, Upper Jurassic)",
    lithology: "carbonate",
    depth_m: 1900,
    reservoirPressure_pa: 22.18e6,
    fluidType: "Light oil (~33–34 API, Arabian Light)",
    color_hex: "#e9c46a",
    geometry: { length: 280000, width: 25000, height: 75 },
    // Elongated N-S anticline (~400 ft oil column → relief of a few hundred m).
    structure: { relief_m: 350, undulation_m: 60, flank_thinning: 0.4, seed: 44 },
    material: {
      young_modulus: 40e9,
      poisson_ratio: 0.28,
      permeability: 5.92e-13,
      biot_coefficient: 0.7,
      porosity: 0.18,
      fluid_viscosity: 6e-4,
    },
    description:
      "The world's largest conventional oil field (discovered in 1948), in the Arab-D carbonate. ~280 km long by up to ~30 km wide, with ~75 m of net thickness at ~1,900 m. Produces Arabian Light.",
    poroelasticRelevance:
      "A stiff, highly permeable carbonate with enormous scale and long pressure histories involving water injection. Its stiffness makes compaction modest relative to Ekofisk, but heterogeneity (super-k zones) and scale make fluid-mechanical coupling important.",
    dataConfidence:
      "Areal dimensions 280 × 30 km, thickness >60 m, depth, and pressure (~22.18 MPa at 6,100 ft) are sourced; k = 600 mD (5.92e-13 m²) is verified. E = 40 GPa lies within the measured envelope (Ameen 2009 correlation gives ~33 GPa static at 18% φ); ν = 0.28 and Biot 0.7 are typical of stiff carbonate. Viscosity ~0.6 cP is estimated.",
    sources: [
      { title: "Ghawar Field — Wikipedia (280×30 km, espessura ~85 m)", url: "https://en.wikipedia.org/wiki/Ghawar_Field" },
      { title: "Ameen et al. (2009) — Rock mechanical properties of carbonates (Arab-D, Ghawar)", url: "https://www.sciencedirect.com/science/article/abs/pii/S0264817209000269" },
      { title: "Tilted OWC in the Arab-D reservoir, Ghawar — GeoArabia (pressure ~3,215 psi, ~215 F)", url: "https://pubs.geoscienceworld.org/gpl/geoarabia/article/8/1/9/566879/Tilted-original-oil-water-contact-in-the-Arab-D" },
    ],
  },
  {
    id: "prudhoe-bay",
    name: "Prudhoe Bay",
    country: "United States (Alaska)",
    basin: "North Slope (Colville Basin)",
    operator: "Hilcorp (antes BP / ARCO)",
    discoveryYear: "1968",
    reservoirType: "Sandstone/conglomerate (Ivishak Formation, Permian–Triassic)",
    lithology: "sandstone",
    depth_m: 2650,
    reservoirPressure_pa: 29.9e6,
    fluidType: "Light-to-medium oil (~27.6 API) with gas cap",
    color_hex: "#5b8fb9",
    geometry: { length: 52000, width: 19000, height: 110 },
    // Gently dipping truncated anticline.
    structure: { relief_m: 200, undulation_m: 50, flank_thinning: 0.35, seed: 55 },
    material: {
      young_modulus: 15e9,
      poisson_ratio: 0.25,
      permeability: 2.615e-13,
      biot_coefficient: 0.8,
      porosity: 0.22,
      fluid_viscosity: 1.1e-3,
    },
    description:
      "North America's largest oil field (discovered in 1968), in Ivishak sandstone at ~2,650 m. ~52 × 19 km, with 20–27% porosity and strongly heterogeneous permeability (tens of mD to several Darcy).",
    poroelasticRelevance:
      "A thick, extensive sandstone reservoir under strong depletion (~4,300 to ~3,300 psi in the first 10 Gbbl): a classic Biot-consolidation condition. Its large area-to-thickness ratio (52 × 19 km versus ~110 m) favors predominantly uniaxial vertical deformation.",
    dataConfidence:
      "The 52 × 19 km area, depth, pressure (~4,335 psi → 29.9 MPa), and API gravity are sourced; k ~265 mD (2.615e-13 m²). E = 15 GPa, ν = 0.25, and Biot 0.8 are typical sandstone values (no published Ivishak tests); 110 m thickness is representative net pay; viscosity ~1.1 cP is estimated.",
    sources: [
      { title: "Prudhoe Bay field — AAPG Wiki", url: "https://wiki.aapg.org/Prudhoe_Bay_field" },
      { title: "Prudhoe Bay Oil Field — Wikipedia", url: "https://en.wikipedia.org/wiki/Prudhoe_Bay_Oil_Field" },
      { title: "Sadlerochit Reservoir at Prudhoe Bay — AAPG Bulletin", url: "https://pubs.geoscienceworld.org/aapg/aapgbull/article-abstract/54/12/2500/555283/Sadlerochit-Reservoir-at-Prudhoe-Bay-Alaska" },
    ],
  },
  {
    id: "forties",
    name: "Forties",
    country: "United Kingdom",
    basin: "North Sea (Central Graben)",
    operator: "APA (Apache North Sea); antes BP",
    discoveryYear: "1970",
    reservoirType: "Turbidite sandstone (Forties Sandstone Member, Paleocene)",
    lithology: "sandstone",
    depth_m: 2130,
    reservoirPressure_pa: 22.2e6,
    fluidType: "Light oil (37 API)",
    color_hex: "#c2855b",
    geometry: { length: 15500, width: 5800, height: 90 },
    // 4-way dip closure; max oil column ~155 m documented.
    structure: { relief_m: 155, undulation_m: 45, flank_thinning: 0.4, seed: 66 },
    material: {
      young_modulus: 3e9,
      poisson_ratio: 0.25,
      permeability: 3.95e-13,
      biot_coefficient: 0.9,
      porosity: 0.25,
      fluid_viscosity: 8e-4,
    },
    description:
      "Giant oil field in the British North Sea sector (discovered in 1970), in turbidite sandstones at ~2,130 m. An elongated ~15.5 × 5.8 km body (~90 km²) with excellent quality: ~25% porosity and ~400 mD permeability.",
    poroelasticRelevance:
      "High-porosity turbidite sandstones with weak-to-moderate cementation are susceptible to compaction during depletion, reducing porosity/permeability and causing subsidence. The high Biot coefficient (~0.9) indicates strong poroelastic coupling: a representative 3D consolidation case.",
    dataConfidence:
      "Depth, porosity (~0.25), k (~400 mD → 3.95e-13 m²), API gravity (37), pressure (~22.2 MPa), and area (~90 km²) are sourced; geometry is adjusted to ~15.5 × 5.8 km. E = 3 GPa, ν = 0.25, and Biot 0.9 are typical of weakly consolidated turbidite sandstone (not measured at Forties); 90 m is representative net pay.",
    sources: [
      { title: "Forties Oil Field — Wikipedia", url: "https://en.wikipedia.org/wiki/Forties_Oil_Field" },
      { title: "The Forties Field, UK North Sea — Geological Society, London, Memoirs", url: "https://www.lyellcollection.org/doi/abs/10.1144/m52-2017-41" },
      { title: "Forties Field, North Sea — AAPG Bulletin", url: "https://pubs.geoscienceworld.org/aapg/aapgbull/article/58/3/396/104219/Forties-Field-North-Sea1" },
    ],
  },

  /* ── Campos com GEOMETRIA REAL baixada de modelos públicos ───────────── */

  {
    id: "norne",
    name: "Norne (real geometry)",
    country: "Norway",
    basin: "Norwegian Sea (Nordland II)",
    operator: "Equinor",
    discoveryYear: "1992",
    reservoirType: "Jurassic sandstones (Garn/Ile/Tofte/Tilje, Fangst/Båt Formation)",
    lithology: "sandstone",
    depth_m: 2650,
    reservoirPressure_pa: 27.3e6,
    fluidType: "Oil (~32.7 API) with gas cap",
    color_hex: "#d35f5f",
    geometry: { length: 12500, width: 15300, height: 208 },
    structure: realStructure(norneGrid),
    material: {
      young_modulus: 8e9,
      poisson_ratio: 0.25,
      permeability: 3.95e-13,
      biot_coefficient: 0.85,
      porosity: 0.25,
      fluid_viscosity: 1.2e-3,
    },
    description:
      "A real Norwegian Sea field whose full simulation model was released publicly (Norne/OPM benchmark). The displayed geometry is the field's REAL corner-point grid (46 × 112 × 22, ~45,000 active cells), resampled to a 22 × 51 structural map.",
    poroelasticRelevance:
      "Jurassic sandstones producing since 1997 with water/gas injection. The public model makes Norne a global reference case for simulator validation; here, its real structure (a tilted horst with faulted flanks) shows consolidation varying with local thickness.",
    dataConfidence:
      "REAL GEOMETRY: COORD/ZCORN corner-point data from the public benchmark (OPM opm-data, ODbL 1.0), baked by scripts/bake_reservoir_grid.py — 12.5 × 15.3 km footprint, 208 m average thickness, 44% active outline. Material/fluid properties are representative of the lithology (E, ν, and Biot are not published as field measurements); initial pressure ~27.3 MPa is reported in benchmark literature.",
    sources: [
      { title: "OPM opm-data — Norne (grid corner-point real, ODbL 1.0)", url: "https://github.com/OPM/opm-data" },
      { title: "OPM opm-tests — Norne (maintained copy and variants)", url: "https://github.com/OPM/opm-tests" },
      { title: "Norne oil field — Wikipedia (contexto do campo)", url: "https://en.wikipedia.org/wiki/Norne_oil_field" },
    ],
  },
  {
    id: "volve",
    name: "Volve (real geometry)",
    country: "Norway",
    basin: "North Sea (Åsta Graben, near Sleipner)",
    operator: "Equinor (2008-2016, descomissionado)",
    discoveryYear: "1993",
    reservoirType: "Jurassic sandstone (Hugin Formation)",
    lithology: "sandstone",
    depth_m: 3000,
    reservoirPressure_pa: 34e6,
    fluidType: "Oil (~29 API)",
    color_hex: "#7b6db0",
    geometry: { length: 5400, width: 5000, height: 108 },
    structure: realStructure(volveGrid),
    material: {
      young_modulus: 12e9,
      poisson_ratio: 0.22,
      permeability: 7.9e-13,
      biot_coefficient: 0.85,
      porosity: 0.2,
      fluid_viscosity: 1.1e-3,
    },
    description:
      "The first complete real-field dataset openly released by Equinor (2018). The displayed geometry is the REAL simulation grid (108 × 100 × 63, ~509,000 active cells), resampled to a 51 × 47 map: a small, faulted wedge-shaped field at ~2,750–3,120 m.",
    poroelasticRelevance:
      "A Hugin reservoir with strong fault compartmentalization, produced from 2008 to 2016 with water injection. The open dataset, including its full history, made it an industry laboratory field for data science and geomechanics.",
    dataConfidence:
      "REAL GEOMETRY: Eclipse-model corner-point data from the open Volve dataset (Equinor Open Data Licence — attribution: Equinor + former partners; no resale), via the public Volve2OPM mirror, baked by scripts/bake_reservoir_grid.py — 5.4 × 5.0 km, 108 m average thickness (max 436 m), 36% active outline. Material properties are representative of the lithology; initial pressure ~34 MPa is a literature estimate.",
    sources: [
      { title: "Equinor — Volve data sharing (official open dataset)", url: "https://www.equinor.com/energy/volve-data-sharing" },
      { title: "Volve2OPM — Volve Eclipse model for OPM (public mirror)", url: "https://github.com/dabiged/Volve2OPM" },
      { title: "Equinor — Volve license terms (PDF)", url: "https://www.equinor.com/content/dam/statoil/documents/what-we-do/Equinor-HRS-Terms-and-conditions-for-licence-to-data-Volve.pdf" },
    ],
  },
  {
    id: "namorado-unisim",
    name: "Namorado / UNISIM-I (real geometry)",
    country: "Brazil",
    basin: "Campos Basin",
    operator: "Petrobras (ANP School Field)",
    discoveryYear: "1975",
    reservoirType: "Albian turbidite sandstone (Namorado Sandstone, Macaé Group)",
    lithology: "sandstone",
    depth_m: 3100,
    reservoirPressure_pa: 31e6,
    fluidType: "Oil (~28 API)",
    color_hex: "#3aa17e",
    geometry: { length: 8100, width: 5800, height: 137 },
    structure: realStructure(namoradoGrid),
    material: {
      young_modulus: 12e9,
      poisson_ratio: 0.25,
      permeability: 3.95e-13,
      biot_coefficient: 0.85,
      porosity: 0.23,
      fluid_viscosity: 1e-3,
    },
    description:
      "A pioneering post-salt Campos Basin field (public data through the ANP School Field). The displayed geometry is UNICAMP's UNISIM-I-H model (81 × 58 × 20, ~37,000 active cells), built from Namorado's seismic horizons and 56 REAL wells, then resampled to a 51 × 37 map.",
    poroelasticRelevance:
      "Albian turbidites at ~3,000–3,400 m with a network of 195 mapped faults. This is a Brazilian reference case: the real structure, dipping southeast with depositional troughs, controls local thickness and therefore column-by-column consolidation time.",
    dataConfidence:
      "REAL GEOMETRY: UNISIM-I-H corner-point data (UNICAMP/CEPETRO, ODbL 1.0), whose structure (horizons, faults, and wells) comes from the REAL public Namorado dataset (ANP); the benchmark's petrophysical properties are geostatistical. Baked by scripts/bake_reservoir_grid.py — 8.1 × 5.8 km, 137 m average thickness, 50% active outline. Material/fluid properties are representative of the lithology; ~31 MPa pressure is approximately hydrostatic at depth (an estimate). Cite Avansi & Schiozer (2015).",
    sources: [
      { title: "UNISIM-I-H — UNICAMP/CEPETRO (public download, ODbL)", url: "https://www.unisim.cepetro.unicamp.br/benchmarks/en/unisim-i/unisim-i-h" },
      { title: "UNISIM-I — overview (based on the real Namorado field)", url: "https://www.unisim.cepetro.unicamp.br/benchmarks/en/unisim-i/overview" },
      { title: "UNISIM-I-D — case description (PDF, UNICAMP)", url: "https://www.unisim.cepetro.unicamp.br/benchmarks/files/UNISIM-I-D.pdf" },
    ],
  },
  {
    id: "johansen",
    name: "Johansen (real geometry, CO2)",
    country: "Norway",
    basin: "North Sea (offshore southwestern Norway, beneath Troll)",
    operator: "— (saline formation; MatMoRA/SINTEF CO2 storage study)",
    discoveryYear: "—",
    reservoirType: "Lower Jurassic sandstone (Johansen Formation) — saline aquifer",
    lithology: "sandstone",
    depth_m: 3100,
    reservoirPressure_pa: 31.31e6,
    fluidType: "Brine (CO2 storage; T = 94 °C)",
    color_hex: "#4a90d9",
    geometry: { length: 53900, width: 54200, height: 368 },
    structure: realStructure(johansenGrid),
    material: {
      young_modulus: 10e9,
      poisson_ratio: 0.25,
      permeability: 4.9e-13,
      biot_coefficient: 0.85,
      porosity: 0.22,
      fluid_viscosity: 4e-4,
    },
    description:
      "A REAL candidate formation for geological CO2 storage on the Norwegian margin, with a public SINTEF/MatMoRA dataset. The displayed geometry is the REAL NPD5 grid (100 × 100 × 11), resampled to a 51 × 51 map: a giant dipping sandstone sheet (54 × 54 km) with ~1,190 m of structural relief.",
    poroelasticRelevance:
      "The inverse of production: CO2 INJECTION increases pore pressure and reduces effective stress, risking fault reactivation and uplift. Initial pressure of 313.1 bar at 3,100 m and T = 94 °C are documented in the dataset, making it excellent for studying regional-scale poroelastic coupling.",
    dataConfidence:
      "REAL GEOMETRY: NPD5 corner-point data from the public Johansen dataset (SINTEF/MatMoRA, ODbL 1.0), baked by scripts/bake_reservoir_grid.py — 53.9 × 54.2 km, 368 m average thickness, 81% active outline. Initial pressure (313.1 bar at 3,100 m) and temperature (94 °C) are DATA from the dataset; E, ν, and Biot are representative sandstone values; permeability ~500 mD is within the model's published range.",
    sources: [
      { title: "SINTEF/MatMoRA — Johansen dataset (public download, ODbL)", url: "https://www.sintef.no/projectweb/matmora/downloads/johansen/" },
      { title: "Eigestad et al. (2009) — Geological modeling and simulation of CO2 injection in the Johansen formation", url: "https://www.sintef.no/globalassets/upload/ikt/9011/simoslo/matmora/papers/johansen_final_ver1.pdf" },
    ],
  },

  // Regional formations from the NPD/SODIR CO2 Atlas, not producing-field grids.
  ...[utsiraGrid, skadeGrid, gassumGrid, statfjordGrid].map((grid): ReservoirExample => ({
    id: grid.name.split(" ")[0].toLowerCase() + "-atlas",
    name: grid.name + " (Atlas)",
    country: "Norway",
    basin: "Norwegian North Sea — regional CO2 Storage Atlas",
    operator: "NPD / SODIR (public geological mapping)",
    discoveryYear: "—",
    reservoirType: "Sandstone formation — regional saline-aquifer model",
    lithology: "sandstone",
    depth_m: grid.mean_depth_m,
    reservoirPressure_pa: grid.mean_depth_m * 1000 * 9.81,
    fluidType: "Brine (representative single-phase fluid)",
    color_hex: "#2dd4bf",
    geometry: { length: grid.length_m, width: grid.width_m, height: grid.mean_thickness_m },
    structure: realStructure(grid),
    material: { young_modulus: 10e9, poisson_ratio: 0.25, permeability: 4.9e-13, biot_coefficient: 0.85, porosity: 0.22, fluid_viscosity: 1e-3 },
    description: `Regional ${grid.name} geometry from public top-elevation and thickness rasters in the Norwegian CO2 Storage Atlas. The active outline is the intersection of valid map samples, resampled to ${grid.nu} × ${grid.nv} nodes.`,
    poroelasticRelevance: "Explore the effect of measured regional relief and thickness on confined consolidation. This preset uses single-phase analytical poroelasticity; it does not simulate CO2 migration or injection operations.",
    dataConfidence: `REAL REGIONAL GEOMETRY: NPD/SODIR CO2 Storage Atlas, via SINTEF, NLOD 2.0. Source resolution: ${grid.source_cellsize_m} m. Top and thickness are matched by geographic coordinates. The coarse mask requires four valid corners; the displayed model omits unresolved edges. E, nu, permeability, Biot, porosity and fluid viscosity are illustrative sandstone/brine parameters, NOT field measurements. Depth is the mean of the overlapping source-map samples; pressure is a hydrostatic estimate (1000 kg/m3). The solver uses an incremental applied load, not the listed reservoir pressure.`,
    sources: [
      { title: grid.credit + " — source archive", url: grid.source_url },
      { title: "SODIR — open data and NLOD 2.0 attribution", url: grid.license_url },
      { title: "SINTEF MRST — public geological datasets", url: "https://www.sintef.no/projectweb/mrst/modules/mrst-core/data-sets/" },
    ],
  })),
];
