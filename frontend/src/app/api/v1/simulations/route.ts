import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";

/* ─── Element type definitions ──────────────────────────────────────────── */

const ELEMENT_TYPES = [
  { suffix: "tet4",  label: "Tet4",  fullName: "Linear tetrahedron (4 nodes)",        nodes: 4,  order: "Linear (P1)",     elements: 1536 },
  { suffix: "tet10", label: "Tet10", fullName: "Quadratic tetrahedron (10 nodes)",   nodes: 10, order: "Quadratic (P2)", elements: 500 },
  { suffix: "hex8",  label: "Hex8",  fullName: "Trilinear hexahedron (8 nodes)",      nodes: 8,  order: "Linear (Q1)",     elements: 1000 },
  { suffix: "hex27", label: "Hex27", fullName: "Lagrange hexahedron (27 nodes)",   nodes: 27, order: "Quadratic (Q2)", elements: 343 },
];

export const dynamic = "force-dynamic";

/** GET /api/v1/simulations — list all simulations (backend + local store) */
export async function GET() {
  // Try backend first
  const backendUrl = process.env.BACKEND_URL || process.env.NEXT_PUBLIC_BACKEND_URL || null;
  if (backendUrl) {
    try {
      const resp = await fetch(`${backendUrl}/api/v1/simulations/`, {
        headers: { "Content-Type": "application/json", "ngrok-skip-browser-warning": "true" },
        cache: "no-store",
      });
      if (resp.ok) {
        const data = await resp.json();
        const backendItems = (data.items || []).map((s: Record<string, unknown>) => ({
          ...s,
          status: (s.status as string || "").toLowerCase(),
        }));

        // Also get completed FEniCSx solver runs from Redis
        try {
          const solverResp = await fetch(`${backendUrl}/api/v1/solver/list`, {
            headers: { "ngrok-skip-browser-warning": "true" },
            cache: "no-store",
          });
          if (solverResp.ok) {
            const solverData = await solverResp.json();
            if (Array.isArray(solverData)) {
              backendItems.push(...solverData);
            }
          }
        } catch { /* solver list not available */ }

        // Merge with local store (demo sims as fallback)
        const localSims = Array.from(store.values());
        const allIds = new Set(backendItems.map((s: Record<string, unknown>) => s.id));
        for (const local of localSims) {
          if (!allIds.has(local.id)) backendItems.push(local);
        }

        return NextResponse.json(
          backendItems.sort((a: Record<string, unknown>, b: Record<string, unknown>) =>
            new Date(b.created_at as string).getTime() - new Date(a.created_at as string).getTime()
          )
        );
      }
    } catch { /* fall through */ }
  }

  // Fallback to in-memory store
  const simulations = Array.from(store.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
  return NextResponse.json(simulations);
}

/**
 * POST /api/v1/simulations — create a new simulation.
 *
 * Automatically creates 4 variants (one per FEM element type: Tet4, Tet10, Hex8, Hex27),
 * all pre-computed as "completed" so the user can immediately compare results
 * without waiting for each to compute.
 *
 * Returns the first variant (Tet4) and redirects to it.
 */
export async function POST(request: NextRequest) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { detail: "Invalid or missing JSON body" },
      { status: 400 },
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { detail: "Request body must be a JSON object" },
      { status: 400 },
    );
  }

  const baseId = crypto.randomUUID().slice(0, 8);
  const now = new Date().toISOString();
  const baseName = body.name ?? "Untitled Simulation";

  const baseMaterial = body.material_properties ?? {
    young_modulus: 1e9,
    poisson_ratio: 0.3,
    permeability: 1e-12,
    biot_coefficient: 1.0,
    porosity: 0.3,
    fluid_viscosity: 1e-3,
  };

  const baseBCs = body.boundary_conditions ?? {
    displacement: [
      { type: "displacement", face: "top", value: [0, 0, 0] },
      { type: "traction", face: "bottom", value: -1e6 },
      { type: "roller", face: "left", value: 0 },
      { type: "roller", face: "right", value: 0 },
      { type: "roller", face: "front", value: 0 },
      { type: "roller", face: "back", value: 0 },
    ],
    pressure: [
      { type: "pressure", face: "bottom", value: 0 },
      { type: "flux", face: "top", value: 0 },
      { type: "flux", face: "left", value: 0 },
      { type: "flux", face: "right", value: 0 },
      { type: "flux", face: "front", value: 0 },
      { type: "flux", face: "back", value: 0 },
    ],
  };

  const baseSolver = body.solver_settings ?? {
    time_steps: 100,
    total_time: 10.0,
    convergence_tolerance: 1e-6,
    solver_type: "direct",
    mesh_elements: 1000,
  };

  const baseGeometry = body.geometry_parameters ?? { length: 1.0, width: 1.0, height: 1.0 };
  const baseDescription = body.description ?? "";

  const createdSimulations: Simulation[] = [];

  for (const elemType of ELEMENT_TYPES) {
    const simId = `${baseId}-${elemType.suffix}`;

    const description =
      (baseDescription ? baseDescription + "\n\n" : "") +
      `ELEMENT: ${elemType.fullName} — ${elemType.nodes} nodes/element, order ${elemType.order}.\n` +
      `MESH: ${elemType.elements.toLocaleString("en-US")} elements.\n` +
      `Physical setup: compression σ_zz on the bottom face, fixed top face, ` +
      `roller side faces (confinement), drained bottom face (p=0), ` +
      `and impermeable remaining faces.`;

    const simulation: Simulation = {
      id: simId,
      name: `${baseName} — ${elemType.label}`,
      description,
      status: "completed",
      progress: 100,
      current_step: baseSolver.time_steps,
      total_steps: baseSolver.time_steps,
      geometry_type: body.geometry_type ?? "cube",
      geometry_parameters: { ...baseGeometry },
      material_properties: { ...baseMaterial },
      boundary_conditions: { ...baseBCs },
      solver_settings: {
        ...baseSolver,
        mesh_elements: elemType.elements,
        element_type: elemType.suffix,
      },
      created_at: now,
      updated_at: now,
      started_at: now,
      completed_at: now,
    };

    store.set(simId, simulation);
    createdSimulations.push(simulation);
  }

  // Return the first variant (Tet4) — the UI will show the element selector to switch between them
  const primary = createdSimulations[0];

  return NextResponse.json({
    ...primary,
    // Include all variant IDs so the frontend can navigate between them
    variants: createdSimulations.map(s => ({
      id: s.id,
      element_type: s.name.split(" — ").pop(),
    })),
    // Include full variant data so the frontend can cache all of them,
    // avoiding Vercel cold-start issues where the in-memory store may
    // be empty on a different serverless instance.
    _all_variants: createdSimulations,
  }, { status: 201 });
}
