import type { Simulation } from "@/types/simulation";

/**
 * In-memory store using globalThis to persist across warm serverless invocations.
 * All demo simulations are pre-seeded as "completed" so they always have viewable results.
 */

const STORE_KEY = "__poroelastic_sim_store_v5__" as const;

const now = new Date().toISOString();

/* ─────────────────────────────────────────────────────────────────────────────
   Shared physical description for the drained consolidation problem
   ───────────────────────────────────────────────────────────────────────────── */

const CONSOLIDATION_DESCRIPTION =
  `Drained consolidation test of a fluid-saturated porous rock cube (Berea Sandstone), ` +
  `used to characterize reservoir rocks.\n\n` +
  `PHYSICAL SETUP:\n` +
  `• Compressive stress σ_zz = −1 MPa (P₀) applied to the BOTTOM face (z=0).\n` +
  `• TOP face (z=H): FIXED — zero displacement in all directions (u_x=u_y=u_z=0).\n` +
  `• SIDE faces: ROLLER (confinement) — no normal displacement, free tangential movement.\n` +
  `• BOTTOM face (z=0): DRAINED (p=0, Dirichlet) — fluid can leave through the base.\n` +
  `• Other faces: IMPERMEABLE (dP/dn=0, Neumann) — sealed, with no fluid flow.\n\n` +
  `INITIAL CONDITION:\n` +
  `• Uniform excess pore pressure p₀ = 1 MPa throughout the domain.\n\n` +
  `TIME EVOLUTION:\n` +
  `Water can only leave through the base. Excess pore pressure gradually dissipates from the bottom ` +
  `upwards as fluid drains through the bottom face. The solid skeleton consolidates (settles) ` +
  `as pore pressure decreases. Observe how pressure, displacement and ` +
  `von Mises stress evolve over time at different finite element mesh resolutions.`;

/* ─────────────────────────────────────────────────────────────────────────────
   Shared material: Berea Sandstone (rocha de referência)
   ───────────────────────────────────────────────────────────────────────────── */

const BEREA_MATERIAL = {
  young_modulus: 14.4e9,
  poisson_ratio: 0.20,
  permeability: 190e-15,
  biot_coefficient: 0.79,
  porosity: 0.21,
  fluid_viscosity: 1e-3,
};

/* ─────────────────────────────────────────────────────────────────────────────
   Shared BCs: fixed top, roller laterals, compression + drained at base
   ───────────────────────────────────────────────────────────────────────────── */

const CONSOLIDATION_BCS = {
  displacement: [
    { type: "displacement" as const, face: "top", value: [0, 0, 0] },    // engastada (u_x=u_y=u_z=0)
    { type: "roller" as const, face: "left", value: 0 },                 // confinamento lateral
    { type: "roller" as const, face: "right", value: 0 },                // confinamento lateral
    { type: "roller" as const, face: "front", value: 0 },                // confinamento lateral
    { type: "roller" as const, face: "back", value: 0 },                 // confinamento lateral
    { type: "traction" as const, face: "bottom", value: -1e6 },          // σ_zz = −1 MPa (compressão)
  ],
  pressure: [
    { type: "pressure" as const, face: "bottom", value: 0 },             // drenada (Dirichlet p=0)
    { type: "flux" as const, face: "top", value: 0 },                    // impermeável (Neumann dP/dn=0)
    { type: "flux" as const, face: "left", value: 0 },                   // impermeável
    { type: "flux" as const, face: "right", value: 0 },                  // impermeável
    { type: "flux" as const, face: "front", value: 0 },                  // impermeável
    { type: "flux" as const, face: "back", value: 0 },                   // impermeável
  ],
};

/* ─────────────────────────────────────────────────────────────────────────────
   4 Simulações com diferentes resoluções de malha
   ───────────────────────────────────────────────────────────────────────────── */

interface ElementConfig {
  id: string;
  label: string;
  fullName: string;
  family: string;
  nodes: number;
  order: string;
  elements: number;
  nodesPerSide: number;
  expectedTime: string;
  description: string;
}

const ELEMENT_CONFIGS: ElementConfig[] = [
  {
    id: "tet4",
    label: "Tet4",
    fullName: "Linear tetrahedron",
    family: "Tetrahedra",
    nodes: 4,
    order: "Linear (P1)",
    elements: 1536,
    nodesPerSide: 5,
    expectedTime: "2.1s",
    description: "Linear tetrahedral element with 4 corner nodes and linear shape functions (N = 1/(6V)(α + βx + γy + δz)). A simple formulation that requires mesh refinement for accuracy.",
  },
  {
    id: "tet10",
    label: "Tet10",
    fullName: "Quadratic tetrahedron",
    family: "Tetrahedra",
    nodes: 10,
    order: "Quadratic (P2)",
    elements: 500,
    nodesPerSide: 4,
    expectedTime: "3.8s",
    description: "Quadratic tetrahedral element with 10 nodes (4 corners and 6 edge midpoints). Quadratic shape functions represent variation within each element. Used for displacement in the Taylor–Hood P2–P1 pair with linear pressure.",
  },
  {
    id: "hex8",
    label: "Hex8",
    fullName: "Trilinear hexahedron",
    family: "Hexahedra",
    nodes: 8,
    order: "Linear (Q1)",
    elements: 1000,
    nodesPerSide: 5,
    expectedTime: "1.5s",
    description: "Trilinear hexahedral (brick) element with 8 corner nodes. Commonly used for structured reservoir grids and regular domains. Accuracy depends on mesh resolution and the problem being solved.",
  },
  {
    id: "hex27",
    label: "Hex27",
    fullName: "Full Lagrange hexahedron",
    family: "Hexahedra",
    nodes: 27,
    order: "Quadratic (Q2)",
    elements: 343,
    nodesPerSide: 4,
    expectedTime: "8.2s",
    description: "Full quadratic hexahedral element with 27 nodes (8 corners, 12 edge midpoints, 6 face centers and 1 center). Represents quadratic variation in all three directions.",
  },
];

const seed: Simulation[] = ELEMENT_CONFIGS.map((elem) => ({
  id: `demo-consolidation-${elem.id}`,
  name: `Drained consolidation — ${elem.fullName} (${elem.label})`,
  description:
    CONSOLIDATION_DESCRIPTION +
    `\n\nELEMENT: ${elem.fullName} (${elem.label}) — ${elem.nodes} nodes/element, order ${elem.order}.\n` +
    `${elem.description}\n` +
    `MESH: ${elem.elements.toLocaleString("en-US")} elements (${elem.nodesPerSide}³ nodes per direction).\n` +
    `ESTIMATED SIMULATION TIME: ${elem.expectedTime}.\n` +
    `ROCK: Berea Sandstone (E=14.4 GPa, ν=0.20, k=190 mD, α=0.79, φ=21%).`,
  status: "completed" as const,
  progress: 100,
  current_step: 100,
  total_steps: 100,
  geometry_type: "cube",
  geometry_parameters: { length: 1.0, width: 1.0, height: 1.0 },
  material_properties: { ...BEREA_MATERIAL },
  boundary_conditions: { ...CONSOLIDATION_BCS },
  solver_settings: {
    time_steps: 100,
    total_time: 10.0,
    convergence_tolerance: 1e-6,
    solver_type: "direct",
    mesh_elements: elem.elements,
    element_type: elem.id,
  },
  created_at: now,
  updated_at: now,
  started_at: now,
  completed_at: now,
}));

/* ─────────────────────────────────────────────────────────────────────────────
   3 Benchmark demos: Terzaghi, Mandel, Cryer — fixed deterministic IDs
   ───────────────────────────────────────────────────────────────────────────── */

const benchmarkDemos: Simulation[] = [
  {
    id: "demo-terzaghi-tet4",
    name: "Terzaghi 1-D Consolidation (Benchmark)",
    description:
      "Classic Terzaghi problem: one-dimensional consolidation of a saturated soil column. " +
      "Vertical load applied at the top, with drainage through the base. A known analytical solution for " +
      "numerical code validation.",
    status: "completed",
    progress: 100,
    current_step: 100,
    total_steps: 100,
    geometry_type: "cube",
    geometry_parameters: { length: 1.0, width: 1.0, height: 10.0 },
    material_properties: {
      young_modulus: 14.4e9,       // Berea Sandstone
      poisson_ratio: 0.20,
      permeability: 190e-15,       // ~190 mD
      biot_coefficient: 0.79,
      porosity: 0.21,
      fluid_viscosity: 1e-3,       // water
    },
    boundary_conditions: {
      displacement: [
        { type: "displacement", face: "bottom", value: [0, 0, 0] },
        { type: "roller", face: "left", value: 0 },
        { type: "roller", face: "right", value: 0 },
        { type: "roller", face: "front", value: 0 },
        { type: "roller", face: "back", value: 0 },
        { type: "traction", face: "top", value: -1e6 },
      ],
      pressure: [
        { type: "pressure", face: "bottom", value: 0 },
        { type: "flux", face: "top", value: 0 },
        { type: "flux", face: "left", value: 0 },
        { type: "flux", face: "right", value: 0 },
        { type: "flux", face: "front", value: 0 },
        { type: "flux", face: "back", value: 0 },
      ],
    },
    solver_settings: {
      time_steps: 100,
      total_time: 10.0,
      convergence_tolerance: 1e-8,
      solver_type: "direct",
      mesh_elements: 1536,
    },
    created_at: now,
    updated_at: now,
    started_at: now,
    completed_at: now,
  },
  {
    id: "demo-mandel-tet4",
    name: "Mandel Problem (Benchmark)",
    description:
      "Mandel problem: a wide rectangular sample with lateral confinement and drainage through the " +
      "side faces. Exhibits the Mandel–Cryer effect: a transient rise in pore pressure at the " +
      "center before dissipation. A 2D analytical benchmark.",
    status: "completed",
    progress: 100,
    current_step: 200,
    total_steps: 200,
    geometry_type: "cube",
    geometry_parameters: { length: 10.0, width: 2.0, height: 1.0 },
    material_properties: {
      young_modulus: 24.0e9,       // Indiana Limestone
      poisson_ratio: 0.25,
      permeability: 50e-15,        // ~50 mD
      biot_coefficient: 0.65,
      porosity: 0.14,
      fluid_viscosity: 1e-3,       // water
    },
    boundary_conditions: {
      displacement: [
        { type: "displacement", face: "bottom", value: [0, 0, 0] },
        { type: "roller", face: "front", value: 0 },
        { type: "roller", face: "back", value: 0 },
        { type: "traction", face: "top", value: -2e6 },
      ],
      pressure: [
        { type: "pressure", face: "left", value: 0 },
        { type: "pressure", face: "right", value: 0 },
        { type: "flux", face: "top", value: 0 },
        { type: "flux", face: "bottom", value: 0 },
        { type: "flux", face: "front", value: 0 },
        { type: "flux", face: "back", value: 0 },
      ],
    },
    solver_settings: {
      time_steps: 200,
      total_time: 50.0,
      convergence_tolerance: 1e-7,
      solver_type: "direct",
      mesh_elements: 2000,
    },
    created_at: now,
    updated_at: now,
    started_at: now,
    completed_at: now,
  },
  {
    id: "demo-cryer-tet4",
    name: "Cryer Sphere Consolidation (Benchmark)",
    description:
      "Cryer problem: a saturated poroelastic sphere under uniform hydrostatic pressure with " +
      "drainage at the outer surface. Demonstrates the Mandel–Cryer effect: a peak in pore pressure " +
      "at the center before full dissipation. A spherical 3D analytical benchmark.",
    status: "completed",
    progress: 100,
    current_step: 150,
    total_steps: 150,
    geometry_type: "sphere",
    geometry_parameters: { radius: 1.0 },
    material_properties: {
      young_modulus: 30.0e9,       // Castlegate Sandstone
      poisson_ratio: 0.18,
      permeability: 500e-15,       // ~500 mD (highly permeable)
      biot_coefficient: 0.90,
      porosity: 0.28,
      fluid_viscosity: 1e-3,       // water
    },
    boundary_conditions: {
      displacement: [
        { type: "traction", face: "outer", value: -1e6 },
      ],
      pressure: [
        { type: "pressure", face: "outer", value: 0 },
      ],
    },
    solver_settings: {
      time_steps: 150,
      total_time: 20.0,
      convergence_tolerance: 1e-7,
      solver_type: "direct",
      mesh_elements: 3000,
    },
    created_at: now,
    updated_at: now,
    started_at: now,
    completed_at: now,
  },
];

// Every benchmark variant carries its own selected element type.
const allSeed = [...benchmarkDemos.flatMap(base => ELEMENT_CONFIGS.map(elem => ({
  ...base,
  id: base.id.replace(/-tet4$/, `-${elem.id}`),
  solver_settings: { ...base.solver_settings, element_type: elem.id },
}))), ...seed];

function getOrCreateStore(): Map<string, Simulation> {
  const g = globalThis as unknown as Record<string, Map<string, Simulation>>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = new Map(allSeed.map((s) => [s.id, s]));
  }
  return g[STORE_KEY];
}

export const store = getOrCreateStore();
