import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * DELETE /api/v1/simulations/[id] — a recusa tem de ser dita.
 *
 * A lista mistura o que ESTE servidor guarda com as execuções que o backend
 * FEniCSx mantém (`/api/v1/solver/list`). Para as segundas, a rota respondia
 * 404 "Simulation not found"; o cliente lê 404 como "o servidor não tem isso",
 * apaga só a cópia do navegador e relata sucesso — e a linha reaparecia no
 * próximo carregamento, com o botão Excluir parecendo quebrado.
 */

vi.mock("@/app/api/_store", () => ({ store: new Map() }));

import { store } from "@/app/api/_store";
import { DELETE } from "@/app/api/v1/simulations/[id]/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = new Request("http://localhost/x") as never;

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  (store as unknown as Map<string, unknown>).clear();
  vi.stubEnv("BACKEND_URL", "http://backend:8000");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function backendAnswers(body: unknown, status = 200) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

describe("DELETE /api/v1/simulations/[id]", () => {
  it("removes a run this server owns", async () => {
    (store as unknown as Map<string, unknown>).set("s1", { id: "s1" });

    const res = await DELETE(req, ctx("s1"));

    expect(res.status).toBe(204);
    expect((store as unknown as Map<string, unknown>).has("s1")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses with 409 and a reason when the FEniCSx backend lists the run", async () => {
    // A LISTAGEM é a fonte: o progresso no Redis expira uma hora depois da
    // execução, mas a linha continua na tela, vinda do armazenamento de objetos.
    backendAnswers([{ id: "fem-1", name: "FEniCSx TET10 — fenicsx_biot", status: "completed" }]);

    const res = await DELETE(req, ctx("fem-1"));

    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual([
      "http://backend:8000/api/v1/solver/list",
    ]);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.reason).toBe("owned_by_backend");
    expect(body.detail).toMatch(/cannot be deleted from the browser/);
  });

  it("keeps answering 404 when nobody lists the run", async () => {
    backendAnswers([{ id: "fem-other", status: "completed" }]);

    const res = await DELETE(req, ctx("fem-ghost"));

    expect(res.status).toBe(404);
    expect((await res.json()).detail).toBe("Simulation not found");
  });

  it("does not call the network when no backend is configured", async () => {
    vi.stubEnv("BACKEND_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "");

    const res = await DELETE(req, ctx("fem-1"));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toBe(404);
  });
});
