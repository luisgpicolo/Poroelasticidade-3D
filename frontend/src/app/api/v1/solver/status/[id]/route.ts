import { NextRequest, NextResponse } from "next/server";
import { proxyRunJson } from "../../_backend-proxy";
import { solverStore } from "../../_solver-store";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: simId } = await params;

  // ── Try backend proxy first ─────────────────────────────────────────────
  // The solver run ids are `fem-<epoch-ms>`, which is what the FastAPI solver
  // router keys its Redis records by. This used to proxy to
  // `/api/v1/simulations/{id}`, whose path parameter is a UUID: every poll came
  // back 422 `uuid_parsing` and that 422 was forwarded to the browser, hiding
  // the run that the in-memory store actually had.
  // Repassa o bearer do navegador: com Keycloak ligado estes endpoints
  // exigem `get_current_user`, e sem o cabecalho o backend responde 401.
  const authorization = request.headers.get("authorization");
  const backendData = await proxyRunJson(
    `/api/v1/solver/status/${encodeURIComponent(simId)}`,
    authorization ? { headers: { Authorization: authorization } } : {},
  );

  if (backendData) return NextResponse.json(backendData);

  // ── No backend — use in-memory store ────────────────────────────────────

  // Check if final results exist (simulation completed)
  if (solverStore.hasResults(simId)) {
    const results = solverStore.getResults(simId);
    const totalSteps = results.mesh?.time_steps?.length
      ? results.mesh.time_steps.length - 1
      : 0;

    // Register in the simulation store so /simulations/{id} page works
    if (!store.has(simId)) {
      const p = results.parameters || {};
      const now = new Date().toISOString();
      const solverLabel =
        results.solver_type === "analytical_terzaghi"
          ? "Analytical solution (Terzaghi)"
          : "FEM (FEniCSx)";

      const sim: Simulation = {
        id: simId,
        name: `FEniCSx — ${results.element_type?.toUpperCase() || "Tet4"} (${solverLabel})`,
        description:
          `Simulation run with solver ${solverLabel}.\n` +
          `Element: ${results.element_type || "tet4"}\n` +
          `Material: E=${p.E?.toExponential(2) || "?"} Pa, ν=${p.nu || "?"}, ` +
          `k=${p.k?.toExponential(2) || "?"} m², α=${p.alpha || "?"}\n` +
          `Load: σ_zz = -${p.P0?.toExponential(2) || "?"} Pa\n` +
          `cv = ${p.cv?.toExponential(4) || "?"} m²/s`,
        status: "completed",
        progress: 100,
        current_step: totalSteps,
        total_steps: totalSteps,
        geometry_type: "cube",
        geometry_parameters: {
          length: p.Lx || p.length || 1,
          width: p.Ly || p.width || 1,
          height: p.H || p.height || 1,
        },
        material_properties: {
          young_modulus: p.E || 14.4e9,
          poisson_ratio: p.nu || 0.2,
          permeability: p.k || 190e-15,
          biot_coefficient: p.alpha || 0.79,
          porosity: p.phi || 0.21,
          fluid_viscosity: p.mu_f || 1e-3,
        },
        boundary_conditions: {
          displacement: [
            { type: "displacement", face: "top", value: [0, 0, 0] },
            { type: "traction", face: "bottom", value: -(p.P0 || 1e6) },
          ],
          pressure: [
            { type: "pressure", face: "bottom", value: 0 },
            { type: "flux", face: "top", value: 0 },
          ],
        },
        solver_settings: {
          time_steps: p.num_steps || totalSteps,
          total_time: p.total_time || 10,
          convergence_tolerance: 1e-6,
          solver_type: results.solver_type || "analytical",
          mesh_elements: results.mesh?.vertices?.length
            ? Math.floor(results.mesh.vertices.length / 3)
            : 216,
        },
        created_at: now,
        updated_at: now,
        started_at: now,
        completed_at: now,
      };
      store.set(simId, sim);
    }

    return NextResponse.json({
      simulation_id: simId,
      status: "completed",
      solver_type: results.solver_type || "unknown",
      element_type: results.element_type || "unknown",
      progress: 100,
      total_steps: totalSteps,
      step: totalSteps,
      // Include full results inline so the client doesn't need a separate
      // GET /solver/results/{id} call (which may hit a different serverless instance)
      _results: results,
    });
  }

  // Check if progress exists (simulation running)
  const progress = solverStore.getProgress(simId);
  if (progress) {
    return NextResponse.json({
      simulation_id: simId,
      status: progress.status || "running",
      solver_type: progress.solver_type || "unknown",
      element_type: progress.element_type || "unknown",
      progress: progress.progress || 0,
      step: progress.step || 0,
      total_steps: progress.total_steps || 0,
      time: progress.time || 0,
      elapsed: progress.elapsed || 0,
    });
  }

  return NextResponse.json(
    { simulation_id: simId, status: "not_found", error: "Simulation not found" },
    { status: 404 },
  );
}
