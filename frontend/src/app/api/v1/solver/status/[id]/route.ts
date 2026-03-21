import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import path from "path";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: simId } = await params;
  const resultsDir = path.join(
    process.cwd(),
    "..",
    "backend",
    "solver",
    "results"
  );

  const progressPath = path.join(resultsDir, `${simId}_progress.json`);
  const resultsPath = path.join(resultsDir, `${simId}.json`);

  // Check if the final results file exists (simulation completed)
  if (existsSync(resultsPath)) {
    try {
      const results = JSON.parse(readFileSync(resultsPath, "utf-8"));
      const totalSteps = results.mesh?.time_steps?.length
        ? results.mesh.time_steps.length - 1
        : 0;

      // Register in the simulation store so /simulations/{id} page works
      if (!store.has(simId)) {
        const params = results.parameters || {};
        const now = new Date().toISOString();
        const solverLabel = results.solver_type === 'analytical_terzaghi'
          ? 'Solução Analítica (Terzaghi)'
          : 'FEM Real (FEniCSx)';

        const sim: Simulation = {
          id: simId,
          name: `FEniCSx — ${results.element_type?.toUpperCase() || 'Tet4'} (${solverLabel})`,
          description:
            `Simulação executada pelo solver ${solverLabel}.\n` +
            `Elemento: ${results.element_type || 'tet4'}\n` +
            `Material: E=${params.E?.toExponential(2) || '?'} Pa, ν=${params.nu || '?'}, ` +
            `k=${params.k?.toExponential(2) || '?'} m², α=${params.alpha || '?'}\n` +
            `Carga: σ_zz = -${params.P0?.toExponential(2) || '?'} Pa\n` +
            `cv = ${params.cv?.toExponential(4) || '?'} m²/s`,
          status: "completed",
          progress: 100,
          current_step: totalSteps,
          total_steps: totalSteps,
          geometry_type: "cube",
          geometry_parameters: {
            length: params.Lx || params.length || 1,
            width: params.Ly || params.width || 1,
            height: params.H || params.height || 1,
          },
          material_properties: {
            young_modulus: params.E || 14.4e9,
            poisson_ratio: params.nu || 0.2,
            permeability: params.k || 190e-15,
            biot_coefficient: params.alpha || 0.79,
            porosity: params.phi || 0.21,
            fluid_viscosity: params.mu_f || 1e-3,
          },
          boundary_conditions: {
            displacement: [
              { type: "displacement", face: "top", value: [0, 0, 0] },
              { type: "traction", face: "bottom", value: -(params.P0 || 1e6) },
            ],
            pressure: [
              { type: "pressure", face: "bottom", value: 0 },
              { type: "flux", face: "top", value: 0 },
            ],
          },
          solver_settings: {
            time_steps: params.num_steps || totalSteps,
            total_time: params.total_time || 10,
            convergence_tolerance: 1e-6,
            solver_type: results.solver_type || "analytical",
            mesh_elements: results.mesh?.vertices?.length ? Math.floor(results.mesh.vertices.length / 3) : 216,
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
      });
    } catch {
      return NextResponse.json(
        { simulation_id: simId, status: "error", error: "Failed to read results" },
        { status: 500 }
      );
    }
  }

  // Check if a progress file exists (simulation running)
  if (existsSync(progressPath)) {
    try {
      const progress = JSON.parse(readFileSync(progressPath, "utf-8"));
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
    } catch {
      return NextResponse.json({
        simulation_id: simId,
        status: "running",
        progress: 0,
        message: "Progress file being written...",
      });
    }
  }

  // Neither file exists — simulation may still be starting up
  const configPath = path.join(
    process.cwd(),
    "..",
    "backend",
    "solver",
    "configs",
    `${simId}.json`
  );

  if (existsSync(configPath)) {
    return NextResponse.json({
      simulation_id: simId,
      status: "starting",
      progress: 0,
      message: "Solver is initializing...",
    });
  }

  return NextResponse.json(
    { simulation_id: simId, status: "not_found", error: "Simulation not found" },
    { status: 404 }
  );
}
