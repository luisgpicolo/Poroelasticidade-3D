import type { Simulation } from "@/types/simulation";

/**
 * In-memory store using globalThis to persist across warm serverless invocations.
 * All demo simulations are pre-seeded as "completed" so they always have viewable results.
 */

const STORE_KEY = "__poroelastic_sim_store_v2__" as const;

const now = new Date().toISOString();

/* ─────────────────────────────────────────────────────────────────────────────
   Shared physical description for the drained consolidation problem
   ───────────────────────────────────────────────────────────────────────────── */

const CONSOLIDATION_DESCRIPTION =
  `Ensaio de consolidação drenada de um cubo de rocha porosa saturada com fluido. ` +
  `Um esforço de compressão σ_zz é aplicado na face inferior (base), simulando forças tectônicas ` +
  `ou o peso de camadas sobrejacentes.\n\n` +
  `CONDIÇÕES DE CONTORNO:\n` +
  `• Face inferior (z=0): DRENADA (pressão = 0) — o fluido pode escoar para fora pela base.\n` +
  `• Demais faces: SELADAS (dP/dn = 0) — impermeáveis, sem fluxo de fluido.\n` +
  `• Nós interiores: livres para se mover em x, y, z; pressão pode variar.\n` +
  `• Nós de face: podem se deslocar apenas no plano da face.\n` +
  `• Nós de aresta: podem se deslocar apenas ao longo da aresta.\n` +
  `• Cantos inferiores: podem se deslocar apenas em z; pressão fixa.\n` +
  `• Cantos superiores: deslocamento fixo em todas as direções; pressão pode variar.\n\n` +
  `O fluido, inicialmente em equilíbrio, começa a drenar pela face inferior (região de baixa pressão). ` +
  `A poropressão em excesso dissipa progressivamente conforme o fluido escoa, e o esqueleto sólido ` +
  `consolida (se deforma). O objetivo é observar como a pressão, o deslocamento e a tensão de ` +
  `von Mises evoluem no tempo em função da resolução da malha de elementos finitos.`;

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
   Shared BCs: compression at base, drained at base, sealed elsewhere
   ───────────────────────────────────────────────────────────────────────────── */

const CONSOLIDATION_BCS = {
  displacement: [
    { type: "displacement" as const, face: "top", value: [0, 0, 0] },    // cantos superiores fixos
    { type: "traction" as const, face: "bottom", value: -1e6 },          // σ_zz compressão na base
  ],
  pressure: [
    { type: "pressure" as const, face: "bottom", value: 0 },             // drenada (Dirichlet p=0)
    { type: "flux" as const, face: "top", value: 0 },                    // selada (Neumann dp/dn=0)
    { type: "flux" as const, face: "left", value: 0 },                   // selada
    { type: "flux" as const, face: "right", value: 0 },                  // selada
    { type: "flux" as const, face: "front", value: 0 },                  // selada
    { type: "flux" as const, face: "back", value: 0 },                   // selada
  ],
};

/* ─────────────────────────────────────────────────────────────────────────────
   4 Simulações com diferentes resoluções de malha
   ───────────────────────────────────────────────────────────────────────────── */

interface MeshConfig {
  id: string;
  name: string;
  elements: number;
  nodesPerSide: number;
  expectedTime: string;
}

const MESH_CONFIGS: MeshConfig[] = [
  { id: "mesh-coarse",   name: "Malha Grosseira (125 elementos)",   elements: 125,   nodesPerSide: 3, expectedTime: "0.8s" },
  { id: "mesh-medium",   name: "Malha Média (1.000 elementos)",     elements: 1000,  nodesPerSide: 5, expectedTime: "3.2s" },
  { id: "mesh-fine",     name: "Malha Fina (8.000 elementos)",      elements: 8000,  nodesPerSide: 8, expectedTime: "12.5s" },
  { id: "mesh-refined",  name: "Malha Refinada (27.000 elementos)", elements: 27000, nodesPerSide: 12, expectedTime: "45.1s" },
];

const seed: Simulation[] = MESH_CONFIGS.map((mesh) => ({
  id: `demo-consolidation-${mesh.id}`,
  name: `Consolidação Drenada — ${mesh.name}`,
  description:
    CONSOLIDATION_DESCRIPTION +
    `\n\nMALHA: ${mesh.elements.toLocaleString()} elementos hexaédricos (${mesh.nodesPerSide}×${mesh.nodesPerSide}×${mesh.nodesPerSide} nós por direção).\n` +
    `TEMPO DE SIMULAÇÃO ESTIMADO: ${mesh.expectedTime}.\n` +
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
    mesh_elements: mesh.elements,
  },
  created_at: now,
  updated_at: now,
  started_at: now,
  completed_at: now,
}));

function getOrCreateStore(): Map<string, Simulation> {
  const g = globalThis as unknown as Record<string, Map<string, Simulation>>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = new Map(seed.map((s) => [s.id, s]));
  }
  return g[STORE_KEY];
}

export const store = getOrCreateStore();
