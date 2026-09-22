import { NextRequest, NextResponse } from "next/server";
import { proxyRunJson } from "../../_backend-proxy";
import { solverStore } from "../../_solver-store";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: simId } = await params;

  // ── Try backend proxy first ─────────────────────────────────────────────
  // `/api/v1/simulations/{uuid}/results` returns the aggregated per-step
  // summary of the CRUD pipeline — a different shape from `SolverResults`
  // (mesh + probes) that this route's callers parse, and a 422 for the
  // `fem-<epoch-ms>` ids the solver actually issues. The matching endpoint is
  // the solver router's own `/solver/results/{sim_id}`.
  // Repassa o bearer do navegador: com Keycloak ligado estes endpoints
  // exigem `get_current_user`, e sem o cabecalho o backend responde 401.
  const authorization = request.headers.get("authorization");
  const backendData = await proxyRunJson(
    `/api/v1/solver/results/${encodeURIComponent(simId)}`,
    authorization ? { headers: { Authorization: authorization } } : {},
  );

  if (backendData) return NextResponse.json(backendData);

  // ── No backend — use in-memory store ────────────────────────────────────
  if (!solverStore.hasResults(simId)) {
    // Check if simulation is still running
    const progress = solverStore.getProgress(simId);
    if (progress) {
      return NextResponse.json(
        {
          simulation_id: simId,
          status: progress.status || "running",
          progress: progress.progress || 0,
          error: "Results not ready yet. Simulation is still running.",
        },
        { status: 202 },
      );
    }

    return NextResponse.json(
      { simulation_id: simId, status: "not_found", error: "Simulation not found" },
      { status: 404 },
    );
  }

  try {
    const results = solverStore.getResults(simId);
    return NextResponse.json(results);
  } catch {
    return NextResponse.json(
      {
        simulation_id: simId,
        status: "error",
        error: "Failed to read results",
      },
      { status: 500 },
    );
  }
}
