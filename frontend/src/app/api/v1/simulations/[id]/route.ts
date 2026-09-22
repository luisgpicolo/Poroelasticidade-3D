import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";
import { proxyJson } from "@/app/api/v1/_api-helpers";

interface Params {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/simulations/[id] */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }
  return NextResponse.json(sim);
}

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
