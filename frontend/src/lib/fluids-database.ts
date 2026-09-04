export interface FluidPropertyRange {
  value: number;
  min: number;
  max: number;
  unit: string;
}

export interface FluidType {
  id: string;
  name: string;
  category: 'water' | 'oil' | 'gas' | 'special';
  description: string;
  reservoir_context: string;
  color_hex: string;
  icon: string;
  properties: {
    viscosity: FluidPropertyRange;
    density: FluidPropertyRange;
    bulk_modulus: FluidPropertyRange;
    compressibility: FluidPropertyRange;
  };
  reference_conditions: {
    temperature_C: number;
    pressure_MPa: number;
  };
  references: string[];
}

export const FLUID_TYPES: FluidType[] = [
  {
    id: 'formation-brine-50k',
    name: 'Formation Brine 50,000 ppm',
    category: 'water',
    description:
      'Typical formation brine with 50,000 ppm total dissolved solids (TDS), predominantly NaCl. Common in sedimentary basins worldwide.',
    reservoir_context:
      'Found in most conventional sandstone and carbonate reservoirs. Salinity affects fluid density, viscosity, and compressibility, influencing pore pressure diffusion and poroelastic coupling.',
    color_hex: '#2196F3',
    icon: 'droplets',
    properties: {
      viscosity: {
        value: 0.8e-3,
        min: 0.5e-3,
        max: 1.2e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 1040,
        min: 1020,
        max: 1080,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 2.2e9,
        min: 2.0e9,
        max: 2.4e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 4.5e-10,
        min: 4.0e-10,
        max: 5.0e-10,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 60,
      pressure_MPa: 20,
    },
    references: [
      'Batzle, M. & Wang, Z. (1992). Seismic properties of pore fluids. Geophysics, 57(11), 1396-1408.',
      'McCain, W.D. (1990). The Properties of Petroleum Fluids. PennWell Books.',
    ],
  },
  {
    id: 'pure-water',
    name: 'Pure Water (Reference)',
    category: 'water',
    description:
      'Deionized pure water used as a baseline reference fluid. Properties correspond to standard laboratory conditions.',
    reservoir_context:
      'Used as a reference baseline for calibrating poroelastic models and comparing relative effects of salinity, temperature, and pressure on fluid behavior.',
    color_hex: '#03A9F4',
    icon: 'droplet',
    properties: {
      viscosity: {
        value: 1.0e-3,
        min: 0.28e-3,
        max: 1.79e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 998,
        min: 958,
        max: 1000,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 2.2e9,
        min: 2.0e9,
        max: 2.4e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 4.5e-10,
        min: 4.0e-10,
        max: 5.0e-10,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 20,
      pressure_MPa: 0.1,
    },
    references: [
      'Wagner, W. & Pruss, A. (2002). The IAPWS Formulation 1995 for the Thermodynamic Properties of Ordinary Water Substance. J. Phys. Chem. Ref. Data, 31(2), 387-535.',
      'Kestin, J., Sokolov, M. & Wakeham, W.A. (1978). Viscosity of liquid water in the range -8 to 150 C. J. Phys. Chem. Ref. Data, 7(3), 941-948.',
    ],
  },
  {
    id: 'light-crude-oil',
    name: 'Light Crude Oil (35-45 API)',
    category: 'oil',
    description:
      'Light crude oil with API gravity between 35 and 45 degrees. Low viscosity, high mobility fluid typical of prolific reservoirs.',
    reservoir_context:
      'Common in high-productivity reservoirs such as the North Sea, Permian Basin, and offshore Brazil. Low viscosity leads to rapid pore pressure diffusion and strong poroelastic coupling.',
    color_hex: '#FFB300',
    icon: 'flame',
    properties: {
      viscosity: {
        value: 1.5e-3,
        min: 0.5e-3,
        max: 5.0e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 830,
        min: 800,
        max: 870,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 1.3e9,
        min: 1.0e9,
        max: 1.5e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 1.5e-9,
        min: 1.0e-9,
        max: 2.0e-9,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 80,
      pressure_MPa: 25,
    },
    references: [
      'Standing, M.B. (1947). A Pressure-Volume-Temperature Correlation for Mixtures of California Oils and Gases. Drilling and Production Practice, API.',
      'Batzle, M. & Wang, Z. (1992). Seismic properties of pore fluids. Geophysics, 57(11), 1396-1408.',
    ],
  },
  {
    id: 'medium-crude-oil',
    name: 'Medium Crude Oil (20-35 API)',
    category: 'oil',
    description:
      'Medium crude oil with API gravity between 20 and 35 degrees. Moderate viscosity fluid representing a large fraction of global reserves.',
    reservoir_context:
      'Found in many conventional reservoirs worldwide, including the Middle East, West Africa, and Gulf of Mexico. Intermediate mobility affects pore pressure equilibration timescales.',
    color_hex: '#F57C00',
    icon: 'fuel',
    properties: {
      viscosity: {
        value: 10.0e-3,
        min: 3.0e-3,
        max: 50.0e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 900,
        min: 870,
        max: 935,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 1.5e9,
        min: 1.2e9,
        max: 1.8e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 1.0e-9,
        min: 0.7e-9,
        max: 1.5e-9,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 70,
      pressure_MPa: 25,
    },
    references: [
      'Beggs, H.D. & Robinson, J.R. (1975). Estimating the Viscosity of Crude Oil Systems. JPT, 27(9), 1140-1141.',
      'De Ghetto, G., Paone, F. & Villa, M. (1995). Pressure-Volume-Temperature Correlations for Heavy and Extra Heavy Oils. SPE-30316.',
    ],
  },
  {
    id: 'heavy-crude-oil',
    name: 'Heavy Crude Oil (10-20 API)',
    category: 'oil',
    description:
      'Heavy crude oil with API gravity between 10 and 20 degrees. High viscosity fluid requiring thermal or chemical enhanced recovery methods.',
    reservoir_context:
      'Typical of heavy oil belts such as the Orinoco Belt (Venezuela), Athabasca (Canada), and Campos Basin deep formations. High viscosity significantly retards pore pressure diffusion and weakens short-term poroelastic response.',
    color_hex: '#795548',
    icon: 'circle',
    properties: {
      viscosity: {
        value: 500.0e-3,
        min: 50.0e-3,
        max: 10000.0e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 960,
        min: 935,
        max: 1000,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 1.8e9,
        min: 1.5e9,
        max: 2.2e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 0.7e-9,
        min: 0.5e-9,
        max: 1.0e-9,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 50,
      pressure_MPa: 15,
    },
    references: [
      'De Ghetto, G., Paone, F. & Villa, M. (1995). Pressure-Volume-Temperature Correlations for Heavy and Extra Heavy Oils. SPE-30316.',
      'Hasan, S.W., Ghannam, M.T. & Esmail, N. (2010). Heavy crude oil viscosity reduction and rheology for pipeline transportation. Fuel, 89(5), 1095-1100.',
    ],
  },
  {
    id: 'gas-condensate',
    name: 'Gas Condensate',
    category: 'gas',
    description:
      'Light hydrocarbon mixture existing as gas at reservoir conditions but condensing to liquid at surface. Very low viscosity and density.',
    reservoir_context:
      'Found in deep, high-pressure, high-temperature reservoirs. Extremely high fluid mobility leads to near-instantaneous pore pressure equilibration and strong drained-to-undrained transitions in poroelastic analysis.',
    color_hex: '#66BB6A',
    icon: 'wind',
    properties: {
      viscosity: {
        value: 0.03e-3,
        min: 0.01e-3,
        max: 0.05e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 250,
        min: 150,
        max: 400,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 0.05e9,
        min: 0.02e9,
        max: 0.1e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 50.0e-9,
        min: 10.0e-9,
        max: 100.0e-9,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 120,
      pressure_MPa: 35,
    },
    references: [
      'Lee, A.L., Gonzalez, M.H. & Eakin, B.E. (1966). The Viscosity of Natural Gases. JPT, 18(8), 997-1000.',
      'Standing, M.B. & Katz, D.L. (1942). Density of Natural Gases. Trans. AIME, 146, 140-149.',
    ],
  },
  {
    id: 'supercritical-co2',
    name: 'Supercritical CO2',
    category: 'special',
    description:
      'Carbon dioxide above its critical point (31.1 C, 7.38 MPa). Exhibits intermediate properties between liquid and gas phases, with liquid-like density and gas-like viscosity.',
    reservoir_context:
      'Used in carbon capture and storage (CCS) and CO2-enhanced oil recovery (CO2-EOR). Critical for modeling geomechanical integrity of storage formations and caprock sealing under injection-induced poroelastic stress changes.',
    color_hex: '#78909C',
    icon: 'cloud',
    properties: {
      viscosity: {
        value: 0.05e-3,
        min: 0.03e-3,
        max: 0.08e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 700,
        min: 400,
        max: 900,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 0.04e9,
        min: 0.02e9,
        max: 0.08e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 80.0e-9,
        min: 20.0e-9,
        max: 200.0e-9,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 50,
      pressure_MPa: 15,
    },
    references: [
      'Span, R. & Wagner, W. (1996). A New Equation of State for Carbon Dioxide Covering the Fluid Region from the Triple-Point Temperature to 1100 K at Pressures up to 800 MPa. J. Phys. Chem. Ref. Data, 25(6), 1509-1596.',
      'Fenghour, A., Wakeham, W.A. & Vesovic, V. (1998). The Viscosity of Carbon Dioxide. J. Phys. Chem. Ref. Data, 27(1), 31-44.',
    ],
  },
  {
    id: 'high-salinity-brine-200k',
    name: 'High-Salinity Brine 200,000 ppm',
    category: 'water',
    description:
      'Highly concentrated brine with 200,000 ppm TDS. Found in deep evaporite-associated formations and salt dome environments.',
    reservoir_context:
      'Encountered in pre-salt reservoirs (e.g., Santos Basin, Brazil), salt-flanking formations, and deep sedimentary basins. High salinity significantly increases density and bulk modulus, altering poroelastic response and Skempton coefficient.',
    color_hex: '#5C6BC0',
    icon: 'flask-conical',
    properties: {
      viscosity: {
        value: 1.5e-3,
        min: 1.0e-3,
        max: 2.5e-3,
        unit: 'Pa.s',
      },
      density: {
        value: 1150,
        min: 1100,
        max: 1200,
        unit: 'kg/m3',
      },
      bulk_modulus: {
        value: 2.7e9,
        min: 2.4e9,
        max: 3.0e9,
        unit: 'Pa',
      },
      compressibility: {
        value: 3.5e-10,
        min: 3.0e-10,
        max: 4.0e-10,
        unit: '1/Pa',
      },
    },
    reference_conditions: {
      temperature_C: 80,
      pressure_MPa: 30,
    },
    references: [
      'Batzle, M. & Wang, Z. (1992). Seismic properties of pore fluids. Geophysics, 57(11), 1396-1408.',
      'Adams, J.J. & Bachu, S. (2002). Equations of state for basin geofluids: algorithm review and intercomparison for brines. Geofluids, 2(4), 257-271.',
    ],
  },
];

export function getFluidById(id: string): FluidType | undefined {
  return FLUID_TYPES.find((fluid) => fluid.id === id);
}

export function getFluidsByCategory(category: string): FluidType[] {
  return FLUID_TYPES.filter((fluid) => fluid.category === category);
}

export function viscosityToCentipoise(pas: number): number {
  return pas / 1e-3;
}

export function centipoiseToViscosity(cP: number): number {
  return cP * 1e-3;
}
