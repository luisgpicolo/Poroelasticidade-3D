// Rock types database with poroelastic properties from scientific literature
// All SI units unless otherwise noted

export interface PropertyRange {
  value: number;
  min: number;
  max: number;
  unit: string;
}

export interface RockType {
  id: string;
  name: string;
  category: 'sandstone' | 'carbonate' | 'shale' | 'crystalline' | 'evaporite';
  description: string;
  geological_context: string;
  color_hex: string;
  icon: string; // lucide icon name
  properties: {
    youngs_modulus: PropertyRange;
    poissons_ratio: PropertyRange;
    permeability: PropertyRange;
    biot_coefficient: PropertyRange;
    porosity: PropertyRange;
    solid_density: PropertyRange;
    grain_bulk_modulus: PropertyRange;
  };
  references: string[];
}

export const ROCK_TYPES: RockType[] = [
  {
    id: 'berea-sandstone',
    name: 'Berea Sandstone',
    category: 'sandstone',
    description:
      'A well-sorted, medium-grained quartz sandstone from Ohio, USA. It is one of the most widely studied rocks in geomechanics and serves as a benchmark material for laboratory experiments.',
    geological_context:
      'Mississippian age (Early Carboniferous), deposited in a deltaic to shallow marine environment. Found in the Berea Formation of the Appalachian Basin.',
    color_hex: '#C2A878',
    icon: 'layers',
    properties: {
      youngs_modulus: { value: 14.4e9, min: 12.0e9, max: 17.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.20, min: 0.16, max: 0.23, unit: '-' },
      permeability: { value: 190e-15, min: 50e-15, max: 500e-15, unit: 'm²' },
      biot_coefficient: { value: 0.79, min: 0.72, max: 0.85, unit: '-' },
      porosity: { value: 0.21, min: 0.18, max: 0.24, unit: '-' },
      solid_density: { value: 2650, min: 2600, max: 2700, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 36.0e9, min: 33.0e9, max: 39.0e9, unit: 'Pa' },
    },
    references: [
      'Hart & Wang (1995) - "Laboratory measurements of a complete set of poroelastic moduli for Berea sandstone and Indiana limestone", Journal of Geophysical Research',
      'Detournay & Cheng (1993) - "Fundamentals of Poroelasticity", Chapter 5 in Comprehensive Rock Engineering',
      'Zimmerman (1991) - "Compressibility of Sandstones", Elsevier',
    ],
  },
  {
    id: 'indiana-limestone',
    name: 'Indiana Limestone',
    category: 'carbonate',
    description:
      'A Salem Limestone from south-central Indiana, USA, composed primarily of fossil fragments (bioclastic). It is a standard reference carbonate rock in geomechanics.',
    geological_context:
      'Mississippian age, deposited in a warm, shallow marine environment. Part of the Salem Limestone formation in the Illinois Basin.',
    color_hex: '#E8DCC8',
    icon: 'shell',
    properties: {
      youngs_modulus: { value: 16.1e9, min: 14.0e9, max: 29.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.15, min: 0.12, max: 0.20, unit: '-' },
      permeability: { value: 15e-15, min: 5e-15, max: 50e-15, unit: 'm²' },
      biot_coefficient: { value: 0.75, min: 0.65, max: 0.82, unit: '-' },
      porosity: { value: 0.138, min: 0.10, max: 0.18, unit: '-' },
      solid_density: { value: 2710, min: 2680, max: 2750, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 70.0e9, min: 65.0e9, max: 77.0e9, unit: 'Pa' },
    },
    references: [
      'Hart & Wang (1995) - "Laboratory measurements of a complete set of poroelastic moduli for Berea sandstone and Indiana limestone", Journal of Geophysical Research',
      'Lingle & Jones (2014) - "Comparison of log and laboratory measured poroelastic properties"',
      'Makhnenko & Labuz (2016) - "Elastic and inelastic deformation of fluid-saturated rock", Philosophical Transactions A',
    ],
  },
  {
    id: 'castlegate-sandstone',
    name: 'Castlegate Sandstone',
    category: 'sandstone',
    description:
      'A high-porosity, weakly cemented fluvial sandstone from Utah, USA. Its high permeability and relatively low stiffness make it an excellent analog for unconsolidated reservoir sands.',
    geological_context:
      'Late Cretaceous (Campanian) age, deposited as part of the Castlegate Formation in the Book Cliffs, a braided fluvial system in the Western Interior Seaway.',
    color_hex: '#D4B896',
    icon: 'mountain',
    properties: {
      youngs_modulus: { value: 5.0e9, min: 3.5e9, max: 7.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.25, min: 0.20, max: 0.30, unit: '-' },
      permeability: { value: 1000e-15, min: 500e-15, max: 2000e-15, unit: 'm²' },
      biot_coefficient: { value: 0.90, min: 0.85, max: 0.95, unit: '-' },
      porosity: { value: 0.28, min: 0.25, max: 0.32, unit: '-' },
      solid_density: { value: 2650, min: 2620, max: 2680, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 36.0e9, min: 33.0e9, max: 39.0e9, unit: 'Pa' },
    },
    references: [
      'DiGiovanni et al. (2007) - "Micromechanics of compaction in an analogue reservoir sandstone", Journal of Structural Geology',
      'Baud et al. (2004) - "Mechanical compaction and strain localization in Bleurswiller and Castlegate sandstone"',
      'Wong & Baud (2012) - "The brittle-ductile transition in porous rock: A review"',
    ],
  },
  {
    id: 'tight-sandstone',
    name: 'Tight Sandstone',
    category: 'sandstone',
    description:
      'A low-porosity, low-permeability sandstone representative of tight gas reservoirs. Cementation and compaction have drastically reduced its pore space.',
    geological_context:
      'Typically found in deep basins (>3000 m) where diagenesis has reduced porosity. Common in formations such as the Mesaverde Group (Piceance Basin) and the Cotton Valley Group (East Texas).',
    color_hex: '#8B7D6B',
    icon: 'lock',
    properties: {
      youngs_modulus: { value: 25.0e9, min: 18.0e9, max: 35.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.22, min: 0.18, max: 0.26, unit: '-' },
      permeability: { value: 0.1e-15, min: 0.01e-15, max: 1.0e-15, unit: 'm²' },
      biot_coefficient: { value: 0.65, min: 0.55, max: 0.75, unit: '-' },
      porosity: { value: 0.06, min: 0.03, max: 0.10, unit: '-' },
      solid_density: { value: 2660, min: 2630, max: 2700, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 37.0e9, min: 34.0e9, max: 40.0e9, unit: 'Pa' },
    },
    references: [
      'Jizba (1991) - "Mechanical and acoustical properties of sandstones and shales", PhD Thesis, Stanford University',
      'Yale & Jamieson (1994) - "Static and dynamic rock mechanical properties in the Hugoton and Panoma fields, Kansas"',
      'Sayers (2005) - "Seismic anisotropy of shales and tight gas sandstones"',
    ],
  },
  {
    id: 'pré-salt-carbonate',
    name: 'Pre-Salt Carbonate',
    category: 'carbonate',
    description:
      'A lacustrine carbonate (coquina and microbialite) from the Brazilian pre-salt province. These rocks are the reservoir for some of the largest offshore oil discoveries of the 21st century.',
    geological_context:
      'Early Cretaceous (Aptian) age, deposited in saline lakes during the rifting phase of the South Atlantic opening. Found in the Santos and Campos Basins, offshore Brazil, beneath a thick evaporite layer.',
    color_hex: '#B8A99A',
    icon: 'droplets',
    properties: {
      youngs_modulus: { value: 30.0e9, min: 15.0e9, max: 55.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.25, min: 0.20, max: 0.30, unit: '-' },
      permeability: { value: 100e-15, min: 1e-15, max: 1000e-15, unit: 'm²' },
      biot_coefficient: { value: 0.70, min: 0.50, max: 0.85, unit: '-' },
      porosity: { value: 0.12, min: 0.05, max: 0.25, unit: '-' },
      solid_density: { value: 2710, min: 2680, max: 2750, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 70.0e9, min: 60.0e9, max: 77.0e9, unit: 'Pa' },
    },
    references: [
      'Freire et al. (2017) - "Geomechanical characterization of pre-salt carbonate rocks from Santos Basin, Brazil"',
      'Cunha (2017) - "Poroelastic characterization of pre-salt carbonates from the Santos Basin"',
      'Vasquez et al. (2019) - "Rock physics of the Santos Basin pre-salt carbonate reservoir analogs"',
    ],
  },
  {
    id: 'westerly-granite',
    name: 'Westerly Granite',
    category: 'crystalline',
    description:
      'A fine-grained, low-porosity granite from Rhode Island, USA. It is arguably the most studied crystalline rock in geomechanics, serving as the canonical example for tight, stiff rock behavior.',
    geological_context:
      'Late Paleozoic intrusive igneous rock from the Westerly pluton in Rhode Island. Part of the Narragansett Pier Granite complex.',
    color_hex: '#9E9E9E',
    icon: 'gem',
    properties: {
      youngs_modulus: { value: 37.5e9, min: 30.0e9, max: 50.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.25, min: 0.20, max: 0.30, unit: '-' },
      permeability: { value: 4e-19, min: 1e-20, max: 1e-18, unit: 'm²' },
      biot_coefficient: { value: 0.47, min: 0.30, max: 0.55, unit: '-' },
      porosity: { value: 0.01, min: 0.005, max: 0.02, unit: '-' },
      solid_density: { value: 2630, min: 2600, max: 2660, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 45.0e9, min: 40.0e9, max: 55.0e9, unit: 'Pa' },
    },
    references: [
      'Brace (1965) - "Some new measurements of linear compressibility of rocks", Journal of Geophysical Research',
      'Rice & Cleary (1976) - "Some basic stress diffusion solutions for fluid-saturated elastic porous media with compressible constituents"',
      'Selvadurai & Najari (2017) - "Laboratory-scale hydraulic pulse testing: influence of air fraction in the fluid-filled cavity"',
    ],
  },
  {
    id: 'pierre-shale',
    name: 'Pierre Shale',
    category: 'shale',
    description:
      'A soft, clay-rich marine shale from South Dakota, USA. With its very low permeability and high Biot coefficient, it represents a compliant, nearly incompressible-solid shale end-member.',
    geological_context:
      'Late Cretaceous (Campanian-Maastrichtian) age, deposited in the Western Interior Seaway. The Pierre Shale extends across the Great Plains from Montana to Kansas.',
    color_hex: '#5C5C5C',
    icon: 'layers-2',
    properties: {
      youngs_modulus: { value: 1.5e9, min: 0.8e9, max: 3.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.30, min: 0.25, max: 0.38, unit: '-' },
      permeability: { value: 1e-19, min: 1e-21, max: 1e-18, unit: 'm²' },
      biot_coefficient: { value: 0.95, min: 0.90, max: 0.99, unit: '-' },
      porosity: { value: 0.15, min: 0.10, max: 0.25, unit: '-' },
      solid_density: { value: 2700, min: 2650, max: 2750, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 21.0e9, min: 15.0e9, max: 30.0e9, unit: 'Pa' },
    },
    references: [
      'Lingle & Jones (2014) - "Comparison of log and laboratory measured poroelastic properties of Pierre shale"',
      'Detournay & Cheng (1993) - "Fundamentals of Poroelasticity", Chapter 5 in Comprehensive Rock Engineering',
      'Skempton (1954) - "The pore-pressure coefficients A and B", Geotechnique',
    ],
  },
  {
    id: 'boise-sandstone',
    name: 'Boise Sandstone',
    category: 'sandstone',
    description:
      'A high-porosity, feldspar-rich sandstone from Idaho, USA. Its high permeability and moderate cementation make it a popular analog for high-quality reservoir sands.',
    geological_context:
      'Pliocene age, deposited as part of the Idaho Group in a lacustrine/fluvial setting near Boise, Idaho. Contains both quartz and feldspar grains with clay cement.',
    color_hex: '#C9B98A',
    icon: 'warehouse',
    properties: {
      youngs_modulus: { value: 6.7e9, min: 4.5e9, max: 9.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.28, min: 0.22, max: 0.32, unit: '-' },
      permeability: { value: 800e-15, min: 400e-15, max: 1500e-15, unit: 'm²' },
      biot_coefficient: { value: 0.85, min: 0.78, max: 0.92, unit: '-' },
      porosity: { value: 0.25, min: 0.22, max: 0.30, unit: '-' },
      solid_density: { value: 2640, min: 2600, max: 2680, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 35.0e9, min: 30.0e9, max: 40.0e9, unit: 'Pa' },
    },
    references: [
      'Hart & Wang (2001) - "A single test method for determination of poroelastic constants and flow parameters in rocks with low hydraulic conductivities"',
      'Fatt (1958) - "Pore volume compressibilities of sandstone reservoir rocks"',
      'Zimmerman (1991) - "Compressibility of Sandstones", Elsevier',
    ],
  },
  {
    id: 'north-sea-chalk',
    name: 'North Sea Chalk',
    category: 'carbonate',
    description:
      'A high-porosity, low-permeability pelagic chalk from the North Sea. Its unusual combination of very high porosity and low stiffness leads to significant compaction-drive production and subsidence.',
    geological_context:
      'Late Cretaceous to Danian age, deposited in a deep marine setting as accumulations of coccolithophore skeletal debris. Found in the Ekofisk and Valhall fields of the Norwegian North Sea.',
    color_hex: '#F5F0E1',
    icon: 'cloud',
    properties: {
      youngs_modulus: { value: 2.5e9, min: 0.5e9, max: 5.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.30, min: 0.25, max: 0.35, unit: '-' },
      permeability: { value: 2e-15, min: 0.5e-15, max: 5e-15, unit: 'm²' },
      biot_coefficient: { value: 0.93, min: 0.88, max: 0.98, unit: '-' },
      porosity: { value: 0.40, min: 0.30, max: 0.50, unit: '-' },
      solid_density: { value: 2710, min: 2690, max: 2730, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 70.0e9, min: 65.0e9, max: 77.0e9, unit: 'Pa' },
    },
    references: [
      'Risnes et al. (2005) - "Chalk-fluid interactions with glycol and brines", Tectonophysics',
      'Andersen (1995) - "Petroleum Research in North Sea Chalk", Joint Chalk Research Program',
      'Hickman (2004) - "Mechanics of compaction in North Sea chalk", PhD Thesis, University of London',
    ],
  },
  {
    id: 'vosges-sandstone',
    name: 'Vosges Sandstone',
    category: 'sandstone',
    description:
      'A Triassic red sandstone from the Vosges Mountains in northeastern France. Widely used in European geomechanics research as a benchmark porous rock with moderate properties.',
    geological_context:
      'Early Triassic (Buntsandstein) age, deposited in continental fluvial/aeolian environments. Found in the Vosges massif in Alsace, France, and correlates with the Bunter Sandstone of the North Sea.',
    color_hex: '#C4836B',
    icon: 'triangle',
    properties: {
      youngs_modulus: { value: 12.0e9, min: 8.0e9, max: 18.0e9, unit: 'Pa' },
      poissons_ratio: { value: 0.24, min: 0.19, max: 0.29, unit: '-' },
      permeability: { value: 50e-15, min: 20e-15, max: 200e-15, unit: 'm²' },
      biot_coefficient: { value: 0.80, min: 0.73, max: 0.87, unit: '-' },
      porosity: { value: 0.20, min: 0.17, max: 0.25, unit: '-' },
      solid_density: { value: 2650, min: 2620, max: 2680, unit: 'kg/m³' },
      grain_bulk_modulus: { value: 36.0e9, min: 33.0e9, max: 39.0e9, unit: 'Pa' },
    },
    references: [
      'Baud et al. (2006) - "Mechanical compaction and strain localization in Bleurswiller and Vosges sandstones"',
      'Fortin et al. (2005) - "Acoustic emission and velocities during uniaxial compaction of sandstone"',
      'Wong & Baud (2012) - "The brittle-ductile transition in porous rock: A review"',
    ],
  },
];

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/** Look up a rock type by its unique id. */
export function getRockById(id: string): RockType | undefined {
  return ROCK_TYPES.find((rock) => rock.id === id);
}

/** Return all rock types that belong to the given category. */
export function getRocksByCategory(category: string): RockType[] {
  return ROCK_TYPES.filter((rock) => rock.category === category);
}

/**
 * Convert permeability in m² to millidarcy.
 * 1 millidarcy = 9.869233e-16 m²
 */
export function permeabilityToMillidarcy(m2: number): number {
  return m2 / 9.869233e-16;
}

/**
 * Convert millidarcy to permeability in m².
 * 1 millidarcy = 9.869233e-16 m²
 */
export function millidarcyToPermeability(mD: number): number {
  return mD * 9.869233e-16;
}
