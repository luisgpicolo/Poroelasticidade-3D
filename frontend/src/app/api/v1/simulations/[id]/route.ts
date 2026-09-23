import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";
import { proxyJson, proxyRunJson } from "@/app/api/v1/_api-helpers";
import { fetchFemRunParameters } from "@/app/api/v1/_fem-run";
import { isFemRunId, normalizeBackendSimulation } from "@/lib/backend-simulation";

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/simulations/[id]
 *
 * A run listed by `GET /api/v1/simulations` is not necessarily stored HERE: in
 * External FEM mode the listing also carries what the FEniCSx backend owns
 * (`/solver/list`). Answering 404 for those made opening one by URL — a
 * reload, a new tab, a shared link — log a failed request in the console and
 * then depend on whatever the browser happened to have cached. Now the run is
 * fetched from the backend and normalized into the same shape the rest of the
 * interface reads, so a direct URL is a first-class way in.
 */
export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const sim = store.get(id);
  if (sim) return NextResponse.json(sim);

  const fromBackend = await backendRun(id, request.headers.get("authorization"));
  if (fromBackend) return NextResponse.json(fromBackend);

  return NextResponse.json(
    {
      detail:
        `Simulation not found: ${id}. Neither this server nor the FEniCSx backend ` +
        `has a record under that identifier; a run created in the browser lives only there.`,
    },
    { status: 404 },
  );
}

/**
 * The record the FEniCSx backend keeps for this id, normalized — or `null`.
 *
 * A `fem-<epoch-ms>` id belongs to the solver router: its status endpoint
 * answers for runs whose Redis record is still alive AND for the ones rebuilt
 * from object storage, and the physical values it does not carry come from the
 * run's stored `parameters` block. Any other id is asked of the CRUD endpoint.
 */
async function backendRun(
  id: string,
  authorization: string | null,
): Promise<Simulation | null> {
  if (isFemRunId(id)) {
    const status = await proxyRunJson(
      `/api/v1/solver/status/${encodeURIComponent(id)}`,
      authorization ? { headers: { Authorization: authorization } } : {},
    );
    if (!status) return null;
    const parameters = await fetchFemRunParameters(id, authorization);
    const elementType =
      typeof status.element_type === "string" ? status.element_type : "";
    const solverType =
      typeof status.solver_type === "string" ? status.solver_type : "fenicsx_biot";
    return normalizeBackendSimulation({
      ...status,
      id,
      // The same name `GET /api/v1/solver/list` gives the run, so one run does
      // not appear under two different names in the same interface.
      name: elementType
        ? `FEniCSx ${elementType.toUpperCase()} — ${solverType}`
        : solverType,
      total_steps: status.total_steps,
      current_step: status.step,
      ...(parameters ? { parameters } : {}),
    });
  }

  // A rota CRUD do FastAPI valida UUID: perguntar por um id de execução do
  // navegador (`fem-<epoch>-tet10`, `demo-*`) só rende 422 e uma linha de log a
  // cada carregamento de página. Só se pergunta o que ela pode responder.
  if (!UUID.test(id)) return null;

  const crud = await proxyRunJson(`/api/v1/simulations/${encodeURIComponent(id)}`, {
    ...(authorization ? { headers: { Authorization: authorization } } : {}),
  });
  return crud ? normalizeBackendSimulation(crud) : null;
}

/** Grafia dos identificadores que a rota CRUD do FastAPI aceita. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PATCH /api/v1/simulations/[id] */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }

  const body = await request.json();
  const updated: Simulation = {
    ...sim,
    ...body,
    id, // id is immutable
    updated_at: new Date().toISOString(),
  };
  store.set(id, updated);
  return NextResponse.json(updated);
}

/**
 * DELETE /api/v1/simulations/[id]
 *
 * Um id que este servidor não conhece pode mesmo assim estar sendo LISTADO:
 * `GET /api/v1/simulations` junta as execuções que o backend FEniCSx guarda
 * (Redis + armazenamento de objetos, via `/api/v1/solver/list`). Devolver 404
 * para essas fazia o cliente concluir "o servidor não tem" e apagar só a cópia
 * do navegador — a linha voltava no próximo carregamento e o botão Excluir
 * parecia quebrado. Agora a recusa é dita: 409 com o motivo e o que fazer.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!store.has(id)) {
    if (await backendOwnsRun(id)) {
      return NextResponse.json(
        {
          detail:
            "This run is stored by the FEniCSx backend, not by this server, and cannot be deleted from the browser. Delete it on the backend (its Redis record and stored results), or let the record expire.",
          reason: "owned_by_backend",
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }
  store.delete(id);
  return new NextResponse(null, { status: 204 });
}

/**
 * O backend FEniCSx lista esta execução? `false` quando não há backend.
 *
 * A pergunta é feita à LISTAGEM, não a `/solver/status/{id}`: o registro de
 * progresso no Redis expira uma hora depois do fim da execução, enquanto a
 * listagem continua trazendo o que está no armazenamento de objetos — que é
 * exatamente o que continua aparecendo na tela e, portanto, o que precisa de
 * uma resposta honesta ao ser excluído.
 */
async function backendOwnsRun(id: string): Promise<boolean> {
  const listed = await proxyJson("/api/v1/solver/list");
  return Array.isArray(listed) && listed.some(
    (run) => (run as { id?: unknown } | null)?.id === id,
  );
}
