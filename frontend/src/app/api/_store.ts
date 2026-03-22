import type { Simulation } from "@/types/simulation";

/**
 * In-memory store using globalThis to persist across warm serverless invocations.
 * All demo simulations are pre-seeded as "completed" so they always have viewable results.
 */

const STORE_KEY = "__poroelastic_sim_store_v4__" as const;

const now = new Date().toISOString();

/* ─────────────────────────────────────────────────────────────────────────────
   Shared physical description for the drained consolidation problem
   ───────────────────────────────────────────────────────────────────────────── */

const CONSOLIDATION_DESCRIPTION =
  `Ensaio de consolidação drenada de um cubo de rocha porosa saturada com fluido (Berea Sandstone), ` +
  `utilizado para caracterização de rochas-reservatório.\n\n` +
  `CONFIGURAÇÃO FÍSICA:\n` +
  `• Tensão compressiva σ_zz = −1 MPa (P₀) aplicada na face INFERIOR (z=0).\n` +
  `• Face SUPERIOR (z=H): ENGASTADA — deslocamento nulo em todas as direções (u_x=u_y=u_z=0).\n` +
  `• Faces LATERAIS: ROLLER (confinamento) — sem deslocamento normal, livre tangencialmente.\n` +
  `• Face INFERIOR (z=0): DRENADA (p=0, Dirichlet) — o fluido pode escoar para fora pela base.\n` +
  `• Demais faces: IMPERMEÁVEIS (dP/dn=0, Neumann) — seladas, sem fluxo de fluido.\n\n` +
  `CONDIÇÃO INICIAL:\n` +
  `• Poropressão em excesso uniforme p₀ = 1 MPa em todo o domínio.\n\n` +
  `EVOLUÇÃO TEMPORAL:\n` +
  `A água só pode sair pela base. A poropressão em excesso dissipa progressivamente de baixo ` +
  `para cima conforme o fluido drena pela face inferior. O esqueleto sólido consolida (assenta) ` +
  `à medida que a poropressão diminui. O objetivo é observar como a pressão, o deslocamento e a ` +
  `tensão de von Mises evoluem no tempo em função da resolução da malha de elementos finitos.`;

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
    fullName: "Tetraedro Linear",
    family: "Tetraedros",
    nodes: 4,
    order: "Linear (P1)",
    elements: 1536,
    nodesPerSide: 5,
    expectedTime: "2.1s",
    description: "Elemento tetraédrico linear com 4 nós nos vértices. Funções de forma lineares (N = 1/(6V)(α + βx + γy + δz)). Implementação mais simples, mas requer malhas refinadas para precisão. Mesma formulação usada na monografia de graduação.",
  },
  {
    id: "tet10",
    label: "Tet10",
    fullName: "Tetraedro Quadrático",
    family: "Tetraedros",
    nodes: 10,
    order: "Quadrático (P2)",
    elements: 500,
    nodesPerSide: 4,
    expectedTime: "3.8s",
    description: "Elemento tetraédrico quadrático com 10 nós (4 vértices + 6 mid-edge). Funções de forma quadráticas permitem curvas dentro de cada elemento. Dramaticamente mais preciso: 500 Tet10 > 5000 Tet4. É o P2 do par Taylor-Hood P2-P1 (deslocamento quadrático, pressão linear).",
  },
  {
    id: "hex8",
    label: "Hex8",
    fullName: "Hexaedro Trilinear",
    family: "Hexaedros",
    nodes: 8,
    order: "Linear (Q1)",
    elements: 1000,
    nodesPerSide: 5,
    expectedTime: "1.5s",
    description: "Elemento hexaédrico trilinear ('tijolo') com 8 nós nos vértices. Para domínios regulares (caixas, cilindros, camadas), hexaedros são mais eficientes que tetraedros — mesma precisão com menos elementos. A indústria de reservatórios (Eclipse, CMG, IMEX) usa quase exclusivamente Hex8.",
  },
  {
    id: "hex27",
    label: "Hex27",
    fullName: "Hexaedro Lagrangiano Completo",
    family: "Hexaedros",
    nodes: 27,
    order: "Quadrático (Q2)",
    elements: 343,
    nodesPerSide: 4,
    expectedTime: "8.2s",
    description: "Elemento hexaédrico quadrático completo com 27 nós (8 vértices + 12 mid-edge + 6 mid-face + 1 centroide). O elemento mais preciso do FEM 3D para domínios regulares. Cada elemento captura variações quadráticas completas em todas as direções.",
  },
];

const seed: Simulation[] = ELEMENT_CONFIGS.map((elem) => ({
  id: `demo-consolidation-${elem.id}`,
  name: `Consolidação Drenada — ${elem.fullName} (${elem.label})`,
  description:
    CONSOLIDATION_DESCRIPTION +
    `\n\nELEMENTO: ${elem.fullName} (${elem.label}) — ${elem.nodes} nós/elemento, ordem ${elem.order}.\n` +
    `${elem.description}\n` +
    `MALHA: ${elem.elements.toLocaleString()} elementos (${elem.nodesPerSide}³ nós por direção).\n` +
    `TEMPO DE SIMULAÇÃO ESTIMADO: ${elem.expectedTime}.\n` +
    `ROCHA: Berea Sandstone (E=14.4 GPa, ν=0.20, k=190 mD, α=0.79, φ=21%).`,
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
      "Problema clássico de Terzaghi: consolidação unidimensional de uma coluna de solo saturado. " +
      "Carga vertical aplicada no topo, drenagem pela base. Solução analítica conhecida para " +
      "validação do código numérico.",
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
      "Problema de Mandel: amostra retangular larga confinada lateralmente com drenagem nas " +
      "faces laterais. Exibe o efeito Mandel-Cryer — aumento transitório de poropressão no " +
      "centro antes da dissipação. Solução analítica 2D para validação.",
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
      "Problema de Cryer: esfera poroelástica saturada sob pressão hidrostática uniforme com " +
      "drenagem na superfície externa. Demonstra o efeito Mandel-Cryer — pico de poropressão " +
      "no centro antes da dissipação completa. Solução analítica 3D esférica.",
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

const allSeed = [...benchmarkDemos, ...seed];

function getOrCreateStore(): Map<string, Simulation> {
  const g = globalThis as unknown as Record<string, Map<string, Simulation>>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = new Map(allSeed.map((s) => [s.id, s]));
  }
  return g[STORE_KEY];
}

export const store = getOrCreateStore();
