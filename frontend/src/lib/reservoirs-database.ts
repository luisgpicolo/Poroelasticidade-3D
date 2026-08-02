// Real oil & gas reservoir examples — box-approximated geometry + petrophysical
// and geomechanical properties, for use as ready-made simulation presets.
//
// Data was researched from public sources (operators, regulators, SPE/peer-
// reviewed papers, energy agencies) and adversarially cross-checked. Geometry is
// a rectangular-box idealization that preserves the real areal footprint and net
// thickness. Field-specific values are sourced; some geomechanical parameters
// (E, nu, Biot) are representative of the lithology where field-specific lab data
// is not published — see `dataConfidence` and `sources` on each entry.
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
    country: "Países Baixos",
    basin: "Bacia Permiana do Sul (NE da Holanda)",
    operator: "NAM (Shell / ExxonMobil)",
    discoveryYear: "1959",
    reservoirType: "Arenito eólico/fluvial (Slochteren, Rotliegend, Permiano)",
    lithology: "sandstone",
    depth_m: 2875,
    reservoirPressure_pa: 35e6,
    fluidType: "Gás natural (~81% metano)",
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
      "Um dos maiores campos de gás do mundo, no arenito Slochteren (~2875 m). Modelado como uma caixa de 35,8 × 46,3 km e 219 m de espessura média — o envelope do contorno do campo (TNO/Zenodo), cuja área produtiva é ~900 km². Pressão inicial ~35 MPa.",
    poroelasticRelevance:
      "Caso clássico mundial de poroelasticidade: a produção reduziu a pressão de poros de ~35 para ~7-9.5 MPa em ~55 anos, aumentando a tensão efetiva e compactando o arenito — gerando subsidência e sismicidade induzida. Referência para simuladores de consolidação de Biot.",
    dataConfidence:
      "GEOMETRIA REAL: topo Rotliegend, espessura do modelo de reservatório da NAM e contorno do campo (TNO/Zenodo 17232638, CC BY 4.0), reamostrados para um mapa 39×51 (scripts/bake_groningen_csv.py). Profundidade, pressão, porosidade e permeabilidade de fontes (NLOG/NS Energy; 200 mD = 1.97e-13 m²). E=10 GPa é caso-base (faixa 3-22 GPa; estático de laboratório ~4-6 GPa). Biot 0.9 e viscosidade 2e-5 são típicos da litologia/fluido.",
    sources: [
      { title: "TNO — Groningen seismic source model input data (Zenodo 17232638, CC BY 4.0)", url: "https://zenodo.org/records/17232638" },
      { title: "Geology of the Groningen field — Netherlands Journal of Geosciences", url: "https://www.cambridge.org/core/journals/netherlands-journal-of-geosciences/article/geology-of-the-groningen-field-an-overview/9947C006B646623624ADF30D3C6C8CC5" },
      { title: "Groningen gasfield — NLOG (regulador holandês)", url: "https://www.nlog.nl/en/groningen-gasfield" },
      { title: "Pijnenburg et al. (2019) — Inelastic Deformation of the Slochteren Sandstone, JGR", url: "https://agupubs.onlinelibrary.wiley.com/doi/abs/10.1029/2019JB017366" },
    ],
  },
  {
    id: "ekofisk",
    name: "Ekofisk",
    country: "Noruega",
    basin: "Mar do Norte (Central Graben)",
    operator: "ConocoPhillips Skandinavia",
    discoveryYear: "1969",
    reservoirType: "Carbonato (giz/chalk, Fm. Ekofisk/Tor) naturalmente fraturado",
    lithology: "carbonate",
    depth_m: 3000,
    reservoirPressure_pa: 48.3e6,
    fluidType: "Óleo leve (~36 API)",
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
      "Reservatório gigante de giz (chalk) de altíssima porosidade (30-48%) num anticlinal de ~11.2×5.4 km a ~3000 m. Em produção desde 1971; o caso clássico mundial de compactação de carbonato e subsidência do leito marinho.",
    poroelasticRelevance:
      "Referência internacional em consolidação: a depleção causou colapso de poros e enfraquecimento por água (water weakening), gerando ~9-10 m de subsidência do leito marinho (exigindo elevação das plataformas). Ideal para validar acoplamento pressão→deformação→deslocamento.",
    dataConfidence:
      "Geometria corrigida para anticlinal ~11.2×5.4 km, coluna de HC 305 m (Sodir/Wikipedia). Profundidade, pressão (~48.3 MPa) e porosidade (~0.375) com fonte. E=1.5 GPa (giz mole, faixa 0.5-5 GPa), Biot 0.9, viscosidade 0.01 Pa.s são típicos/estimados; k~10 mD efetivo (com fraturas).",
    sources: [
      { title: "Norwegian Petroleum (Sodir/NPD) — Field: Ekofisk", url: "https://www.norskpetroleum.no/en/facts/field/ekofisk/" },
      { title: "Frontiers in Physics — Compaction of North-Sea Chalk (Ekofisk)", url: "https://www.frontiersin.org/articles/10.3389/fphy.2016.00004/full" },
      { title: "Ekofisk oil field — Wikipedia", url: "https://en.wikipedia.org/wiki/Ekofisk_oil_field" },
    ],
  },
  {
    id: "lula-tupi",
    name: "Lula (Tupi)",
    country: "Brasil",
    basin: "Bacia de Santos (pré-sal)",
    operator: "Petrobras",
    discoveryYear: "2006",
    reservoirType: "Carbonato microbial (Fm. Barra Velha, Aptiano)",
    lithology: "carbonate",
    depth_m: 5000,
    reservoirPressure_pa: 56.9e6,
    fluidType: "Óleo leve-médio (28-30 API), alto CO2",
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
      "Campo gigante do pré-sal na Bacia de Santos, descoberto em 2006. Reservatório de carbonato microbial (Barra Velha) a ~5000 m TVDSS, sob ~2000 m de água e ~2000 m de sal. Área ~50×32 km, óleo leve-médio com alto CO2.",
    poroelasticRelevance:
      "Carbonato rígido (E~30 GPa) naturalmente fraturado e sob alta pressão (frequentemente sobrepressurizado sob o sal). A depleção gera variações de tensão efetiva relevantes para compactação, reativação de falhas e integridade do selo de sal — parâmetros poroelásticos (α, módulos) são chave.",
    dataConfidence:
      "E=30 GPa e ν=0.22 de estudo geomecânico da Barra Velha (UCS~43 MPa). Área ~1600 km², pressão 56.9 MPa e API com fonte. Porosidade 0.12, k=100 mD (9.869e-14 m²), Biot 0.8 e viscosidade ~1 cP são representativos da litologia/óleo vivo do pré-sal, não medições publicadas de Lula.",
    sources: [
      { title: "Fault reactivation in a carbonate field in Brazil — ScienceDirect (E=30 GPa, ν=0.22)", url: "https://www.sciencedirect.com/science/article/abs/pii/S0264817223000375" },
      { title: "EOR with CO2 geosequestration: Pre-salt Brazil — JPEPT (28-30 API, ~56.9 MPa)", url: "https://link.springer.com/article/10.1007/s13202-021-01102-8" },
      { title: "Pre-salt Aptian carbonate reservoirs, Santos Basin — Petroleum Geoscience (φ 5-15%, k 1-100 mD)", url: "https://www.earthdoc.org/content/journals/10.1144/petgeo2023-045" },
    ],
  },
  {
    id: "ghawar-arab-d",
    name: "Ghawar (Arab-D)",
    country: "Arábia Saudita",
    basin: "Plataforma arábica oriental",
    operator: "Saudi Aramco",
    discoveryYear: "1948",
    reservoirType: "Carbonato (Arab-D, Jurássico Superior)",
    lithology: "carbonate",
    depth_m: 1900,
    reservoirPressure_pa: 22.18e6,
    fluidType: "Óleo leve (~33-34 API, Arabian Light)",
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
      "O maior campo de petróleo convencional do mundo (descoberto em 1948), no carbonato Arab-D. ~280 km de comprimento por até ~30 km de largura, espessura útil ~75 m, a ~1900 m. Produz Arabian Light.",
    poroelasticRelevance:
      "Carbonato rígido (E alto) e de alta permeabilidade, com escala gigantesca e longos históricos de pressão com injeção de água. Por ser rígido, a compactação tende a ser modesta vs. Ekofisk, mas a heterogeneidade (zonas super-k) e a escala tornam o acoplamento fluido-mecânico importante.",
    dataConfidence:
      "Dimensões areais 280×30 km, espessura >60 m, profundidade e pressão (~22.18 MPa a 6100 ft) com fonte; k=600 mD (5.92e-13 m²) verificado. E=40 GPa está na envoltória medida (correlação de Ameen 2009 dá ~33 GPa estático a 18% φ); ν=0.28 e Biot 0.7 são típicos de carbonato rígido. Viscosidade ~0.6 cP estimada.",
    sources: [
      { title: "Ghawar Field — Wikipedia (280×30 km, espessura ~85 m)", url: "https://en.wikipedia.org/wiki/Ghawar_Field" },
      { title: "Ameen et al. (2009) — Rock mechanical properties of carbonates (Arab-D, Ghawar)", url: "https://www.sciencedirect.com/science/article/abs/pii/S0264817209000269" },
      { title: "Tilted OWC in the Arab-D reservoir, Ghawar — GeoArabia (pressão ~3215 psi, ~215 F)", url: "https://pubs.geoscienceworld.org/gpl/geoarabia/article/8/1/9/566879/Tilted-original-oil-water-contact-in-the-Arab-D" },
    ],
  },
  {
    id: "prudhoe-bay",
    name: "Prudhoe Bay",
    country: "EUA (Alasca)",
    basin: "North Slope (Bacia do Colville)",
    operator: "Hilcorp (antes BP / ARCO)",
    discoveryYear: "1968",
    reservoirType: "Arenito/conglomerado (Fm. Ivishak, Permo-Triássico)",
    lithology: "sandstone",
    depth_m: 2650,
    reservoirPressure_pa: 29.9e6,
    fluidType: "Óleo leve-médio (~27.6 API) com capa de gás",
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
      "O maior campo de petróleo da América do Norte (descoberto em 1968), no arenito Ivishak a ~2650 m. ~52×19 km, porosidade 20-27% e permeabilidade muito heterogênea (dezenas de mD a vários Darcy).",
    poroelasticRelevance:
      "Reservatório arenoso espesso e extenso sob forte depleção (de ~4300 para ~3300 psi nos primeiros 10 Gbbl) — condição clássica de consolidação de Biot. A grande razão área/espessura (52×19 km vs ~110 m) favorece deformação predominantemente uniaxial (vertical).",
    dataConfidence:
      "Área 52×19 km, profundidade, pressão (~4335 psi → 29.9 MPa) e API com fonte; k~265 mD (2.615e-13 m²). E=15 GPa, ν=0.25, Biot 0.8 são típicos de arenito (sem ensaios do Ivishak publicados); espessura 110 m é net-pay representativo; viscosidade ~1.1 cP estimada.",
    sources: [
      { title: "Prudhoe Bay field — AAPG Wiki", url: "https://wiki.aapg.org/Prudhoe_Bay_field" },
      { title: "Prudhoe Bay Oil Field — Wikipedia", url: "https://en.wikipedia.org/wiki/Prudhoe_Bay_Oil_Field" },
      { title: "Sadlerochit Reservoir at Prudhoe Bay — AAPG Bulletin", url: "https://pubs.geoscienceworld.org/aapg/aapgbull/article-abstract/54/12/2500/555283/Sadlerochit-Reservoir-at-Prudhoe-Bay-Alaska" },
    ],
  },
  {
    id: "forties",
    name: "Forties",
    country: "Reino Unido",
    basin: "Mar do Norte (Central Graben)",
    operator: "APA (Apache North Sea); antes BP",
    discoveryYear: "1970",
    reservoirType: "Arenito turbidítico (Forties Sandstone Mb., Paleoceno)",
    lithology: "sandstone",
    depth_m: 2130,
    reservoirPressure_pa: 22.2e6,
    fluidType: "Óleo leve (37 API)",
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
      "Campo gigante de óleo no setor britânico do Mar do Norte (descoberto em 1970), em arenitos turbidíticos a ~2130 m. Corpo alongado de ~15.5×5.8 km (~90 km²), excelente qualidade: porosidade ~25% e permeabilidade ~400 mD.",
    poroelasticRelevance:
      "Arenitos turbidíticos de alta porosidade e fraca/moderada cimentação são suscetíveis a compactação durante a depleção (com redução de porosidade/permeabilidade e subsidência). O alto coeficiente de Biot (~0.9) indica forte acoplamento poroelástico — caso representativo de consolidação 3D.",
    dataConfidence:
      "Profundidade, porosidade (~0.25), k (~400 mD → 3.95e-13 m²), API (37), pressão (~22.2 MPa) e área (~90 km²) com fonte; geometria ajustada para ~15.5×5.8 km. E=3 GPa, ν=0.25, Biot 0.9 são típicos de arenito turbidítico pouco consolidado (não medidos em Forties); espessura 90 m é net-pay representativo.",
    sources: [
      { title: "Forties Oil Field — Wikipedia", url: "https://en.wikipedia.org/wiki/Forties_Oil_Field" },
      { title: "The Forties Field, UK North Sea — Geological Society, London, Memoirs", url: "https://www.lyellcollection.org/doi/abs/10.1144/m52-2017-41" },
      { title: "Forties Field, North Sea — AAPG Bulletin", url: "https://pubs.geoscienceworld.org/aapg/aapgbull/article/58/3/396/104219/Forties-Field-North-Sea1" },
    ],
  },

  /* ── Campos com GEOMETRIA REAL baixada de modelos públicos ───────────── */

  {
    id: "norne",
    name: "Norne (geometria real)",
    country: "Noruega",
    basin: "Mar da Noruega (Nordland II)",
    operator: "Equinor",
    discoveryYear: "1992",
    reservoirType: "Arenitos jurássicos (Garn/Ile/Tofte/Tilje, Fm. Fangst/Båt)",
    lithology: "sandstone",
    depth_m: 2650,
    reservoirPressure_pa: 27.3e6,
    fluidType: "Óleo (~32.7 API) com capa de gás",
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
      "Campo real do Mar da Noruega cujo modelo de simulação completo foi liberado publicamente (benchmark Norne/OPM). A geometria exibida é o grid corner-point REAL do campo (46×112×22, ~45 mil células ativas), reamostrado para um mapa estrutural 22×51.",
    poroelasticRelevance:
      "Arenitos jurássicos produzindo desde 1997 com injeção de água/gás. O modelo público torna o Norne o caso de referência mundial para validação de simuladores — aqui a estrutura real (horst inclinado com flancos falhados) mostra a consolidação variando com a espessura local.",
    dataConfidence:
      "GEOMETRIA REAL: corner-point COORD/ZCORN do benchmark público (OPM opm-data, ODbL 1.0), assada por scripts/bake_reservoir_grid.py — footprint 12.5×15.3 km, espessura média 208 m, contorno ativo 44%. Propriedades de material/fluido representativas da litologia (E, ν, Biot não publicados como medições de campo); pressão inicial ~27.3 MPa citada na literatura do benchmark.",
    sources: [
      { title: "OPM opm-data — Norne (grid corner-point real, ODbL 1.0)", url: "https://github.com/OPM/opm-data" },
      { title: "OPM opm-tests — Norne (cópia mantida + variantes)", url: "https://github.com/OPM/opm-tests" },
      { title: "Norne oil field — Wikipedia (contexto do campo)", url: "https://en.wikipedia.org/wiki/Norne_oil_field" },
    ],
  },
  {
    id: "volve",
    name: "Volve (geometria real)",
    country: "Noruega",
    basin: "Mar do Norte (graben de Åsta, perto de Sleipner)",
    operator: "Equinor (2008-2016, descomissionado)",
    discoveryYear: "1993",
    reservoirType: "Arenito jurássico (Fm. Hugin)",
    lithology: "sandstone",
    depth_m: 3000,
    reservoirPressure_pa: 34e6,
    fluidType: "Óleo (~29 API)",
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
      "O primeiro conjunto de dados completo de um campo real liberado abertamente pela Equinor (2018). A geometria exibida é o grid de simulação REAL (108×100×63, ~509 mil células ativas), reamostrado para um mapa 51×47 — um pequeno campo falhado em forma de cunha a ~2750-3120 m.",
    poroelasticRelevance:
      "Reservatório Hugin com forte compartimentação por falhas e produção 2008-2016 com injeção de água. O dataset aberto (incl. todo o histórico) o tornou o campo-laboratório da indústria para ciência de dados e geomecânica.",
    dataConfidence:
      "GEOMETRIA REAL: corner-point do modelo Eclipse do dataset aberto Volve (Equinor Open Data Licence — atribuição: Equinor + ex-parceiros; sem revenda), via espelho público Volve2OPM, assada por scripts/bake_reservoir_grid.py — 5.4×5.0 km, espessura média 108 m (máx 436 m), contorno ativo 36%. Propriedades de material representativas da litologia; pressão inicial ~34 MPa é estimativa de literatura.",
    sources: [
      { title: "Equinor — Volve data sharing (dataset aberto oficial)", url: "https://www.equinor.com/energy/volve-data-sharing" },
      { title: "Volve2OPM — modelo Eclipse do Volve para OPM (espelho público)", url: "https://github.com/dabiged/Volve2OPM" },
      { title: "Equinor — Termos da licença Volve (PDF)", url: "https://www.equinor.com/content/dam/statoil/documents/what-we-do/Equinor-HRS-Terms-and-conditions-for-licence-to-data-Volve.pdf" },
    ],
  },
  {
    id: "namorado-unisim",
    name: "Namorado / UNISIM-I (geometria real)",
    country: "Brasil",
    basin: "Bacia de Campos",
    operator: "Petrobras (Campo Escola ANP)",
    discoveryYear: "1975",
    reservoirType: "Arenito turbidítico albiano (Arenito Namorado, Gp. Macaé)",
    lithology: "sandstone",
    depth_m: 3100,
    reservoirPressure_pa: 31e6,
    fluidType: "Óleo (~28 API)",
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
      "Campo pioneiro do pós-sal da Bacia de Campos (dados públicos via ANP Campo Escola). A geometria exibida é a do modelo UNISIM-I-H da UNICAMP (81×58×20, ~37 mil células ativas), construído a partir dos horizontes sísmicos e 56 poços REAIS do Namorado, reamostrada para um mapa 51×37.",
    poroelasticRelevance:
      "Turbiditos albianos a ~3000-3400 m com rede de 195 falhas mapeadas. Caso brasileiro de referência: a estrutura real (mergulho para SE com calhas deposicionais) controla a espessura local e, portanto, o tempo de consolidação coluna a coluna.",
    dataConfidence:
      "GEOMETRIA REAL: corner-point do UNISIM-I-H (UNICAMP/CEPETRO, ODbL 1.0), cuja estrutura (horizontes/falhas/poços) vem do dataset público REAL do Namorado (ANP); propriedades petrofísicas do benchmark são geoestatísticas. Assada por scripts/bake_reservoir_grid.py — 8.1×5.8 km, espessura média 137 m, contorno ativo 50%. Material/fluido representativos da litologia; pressão ~31 MPa ≈ hidrostática na profundidade (estimativa). Citar Avansi & Schiozer (2015).",
    sources: [
      { title: "UNISIM-I-H — UNICAMP/CEPETRO (download público, ODbL)", url: "https://www.unisim.cepetro.unicamp.br/benchmarks/en/unisim-i/unisim-i-h" },
      { title: "UNISIM-I — visão geral (base: campo de Namorado real)", url: "https://www.unisim.cepetro.unicamp.br/benchmarks/en/unisim-i/overview" },
      { title: "UNISIM-I-D — descrição do caso (PDF, UNICAMP)", url: "https://www.unisim.cepetro.unicamp.br/benchmarks/files/UNISIM-I-D.pdf" },
    ],
  },
  {
    id: "johansen",
    name: "Johansen (geometria real, CO2)",
    country: "Noruega",
    basin: "Mar do Norte (offshore SW da Noruega, sob Troll)",
    operator: "— (formação salina; estudo MatMoRA/SINTEF p/ armazenamento de CO2)",
    discoveryYear: "—",
    reservoirType: "Arenito jurássico inferior (Fm. Johansen) — aquífero salino",
    lithology: "sandstone",
    depth_m: 3100,
    reservoirPressure_pa: 31.31e6,
    fluidType: "Água salina (armazenamento de CO2; T=94 °C)",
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
      "Formação REAL candidata a armazenamento geológico de CO2 na margem norueguesa, com dataset público (SINTEF/MatMoRA). A geometria exibida é o grid NPD5 REAL (100×100×11), reamostrado para um mapa 51×51 — uma lâmina arenosa gigante (54×54 km) mergulhante, com ~1190 m de relevo estrutural.",
    poroelasticRelevance:
      "Caso inverso ao de produção: a INJEÇÃO de CO2 aumenta a pressão de poros, reduzindo a tensão efetiva (risco de reativação de falhas e soerguimento). Pressão inicial 313.1 bar a 3100 m e T=94 °C documentadas no dataset — excelente para estudar o acoplamento poroelástico em escala regional.",
    dataConfidence:
      "GEOMETRIA REAL: corner-point NPD5 do dataset público Johansen (SINTEF/MatMoRA, ODbL 1.0), assada por scripts/bake_reservoir_grid.py — 53.9×54.2 km, espessura média 368 m, contorno ativo 81%. Pressão inicial (313.1 bar @ 3100 m) e temperatura (94 °C) são DADOS do dataset; E, ν e Biot representativos de arenito; permeabilidade ~500 mD na faixa publicada do modelo.",
    sources: [
      { title: "SINTEF/MatMoRA — Johansen dataset (download público, ODbL)", url: "https://www.sintef.no/projectweb/matmora/downloads/johansen/" },
      { title: "Eigestad et al. (2009) — Geological modeling and simulation of CO2 injection in the Johansen formation", url: "https://www.sintef.no/globalassets/upload/ikt/9011/simoslo/matmora/papers/johansen_final_ver1.pdf" },
    ],
  },
];
