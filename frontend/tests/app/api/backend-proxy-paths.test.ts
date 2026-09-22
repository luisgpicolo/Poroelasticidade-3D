import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * BE-R-16 / BE-S-03 / BE-S-04 / BE-R-19 — as rotas Next de proxy pediam
 * caminhos que o FastAPI não expõe.
 *
 *   /api/v1/solver/status/{id}  → /api/v1/simulations/{id}        → 422 uuid
 *   /api/v1/solver/results/{id} → /api/v1/simulations/{id}/results → 422 uuid
 *   /api/v1/solver/mesh/{id}    → /api/v1/simulations/{id}/mesh    → 404
 *   /api/v1/health              → /health                          → 404
 *
 * Os ids do solver são `fem-<epoch-ms>`, não UUIDs, e a rota de status
 * devolvia a resposta do backend FOSSE QUAL FOSSE — inclusive o 422 — por cima
 * da execução que o store em memória tinha. Estes testes prendem o caminho
 * pedido e a regra de queda para o store.
 */

vi.mock("@/app/api/v1/solver/_solver-store", () => ({
  solverStore: {
    hasResults: vi.fn(() => false),
    getResults: vi.fn(),
    getProgress: vi.fn(() => null),
  },
}));
vi.mock("@/app/api/_store", () => ({ store: new Map() }));

import { solverStore } from "@/app/api/v1/solver/_solver-store";
import { GET as getStatus } from "@/app/api/v1/solver/status/[id]/route";
import { GET as getResults } from "@/app/api/v1/solver/results/[id]/route";
import { GET as getMesh } from "@/app/api/v1/solver/mesh/[id]/route";
import { GET as getHealth } from "@/app/api/v1/health/route";

const SIM_ID = "fem-1790097076514";
const ctx = { params: Promise.resolve({ id: SIM_ID }) };
const req = new Request("http://localhost/x") as never;

let fetchMock: ReturnType<typeof vi.fn>;

/** Última URL pedida ao backend. */
const requested = () => fetchMock.mock.calls.map((call) => String(call[0]));

function answerWith(body: unknown, status = 200) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

beforeEach(() => {
  vi.stubEnv("BACKEND_URL", "http://backend:8000");
  vi.mocked(solverStore.hasResults).mockReturnValue(false);
  vi.mocked(solverStore.getProgress).mockReturnValue(null);
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("proxy do solver — caminhos do FastAPI", () => {
  it("status pede /api/v1/solver/status/{id}, nunca /simulations/{uuid}", async () => {
    answerWith({ simulation_id: SIM_ID, status: "running", progress: 42 });

    const res = await getStatus(req, ctx);

    expect(requested()).toEqual([`http://backend:8000/api/v1/solver/status/${SIM_ID}`]);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "running", progress: 42 });
  });

  it("repassa o bearer do navegador: com Keycloak ligado o backend exige 401/200", async () => {
    answerWith({ simulation_id: SIM_ID, status: "running" });
    const authed = new Request("http://localhost/x", {
      headers: { Authorization: "Bearer token-123" },
    }) as never;

    await getStatus(authed, ctx);

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer token-123");
  });

  it("results pede /api/v1/solver/results/{id}", async () => {
    answerWith({ simulation_id: SIM_ID, status: "completed", mesh: { time_steps: [0] } });

    const res = await getResults(req, ctx);

    expect(requested()).toEqual([`http://backend:8000/api/v1/solver/results/${SIM_ID}`]);
    expect((await res.json()).status).toBe("completed");
  });

  it("um 422 do backend não vence o store em memória — a execução local responde", async () => {
    answerWith({ detail: [{ type: "uuid_parsing" }] }, 422);
    vi.mocked(solverStore.getProgress).mockReturnValue({
      status: "running", progress: 12, step: 6, total_steps: 50,
    });

    const res = await getStatus(req, ctx);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "running", progress: 12, step: 6 });
  });

  it("o `not_found` do backend também cai para o store, em vez de ser repassado", async () => {
    // O router do solver responde 200 com `{status:"not_found"}` quando o
    // Redis não conhece a execução: `resp.ok` sozinho não basta.
    answerWith({ simulation_id: SIM_ID, status: "not_found" });
    vi.mocked(solverStore.getProgress).mockReturnValue({ status: "running", progress: 3 });

    expect(await (await getStatus(req, ctx)).json()).toMatchObject({ status: "running" });
  });

  it("sem backend e sem store, status responde 404 com motivo", async () => {
    vi.stubEnv("BACKEND_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "");

    const res = await getStatus(req, ctx);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toBe(404);
    expect((await res.json()).error).toMatch(/not found/i);
  });

  it("mesh pede a geometria ao backend antes de desistir (BE-R-03)", async () => {
    // O backend passou a servir /visualizations/simulations/{id}/mesh a partir
    // do Redis/MinIO, então uma execução FEM abre em qualquer navegador.
    answerWith({
      simulation_id: SIM_ID,
      vertices: [0, 0, 0, 1, 0, 0],
      cells: [0, 1],
      edges: [],
      element_type: "tet10",
      time_steps: [0, 1],
      fields: { pressure: [[0, 0], [1, 1]] },
    });

    const res = await getMesh(req, ctx);

    expect(requested()).toEqual([
      `http://backend:8000/api/v1/visualizations/simulations/${SIM_ID}/mesh`,
    ]);
    expect(res.status).toBe(200);
    expect((await res.json()).vertices).toEqual([0, 0, 0, 1, 0, 0]);
  });

  it("mesh: backend sem a execução → 404 com motivo, e sem vértices no corpo", async () => {
    answerWith({ detail: "not found" }, 404);

    const res = await getMesh(req, ctx);

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.reason).toBe("not_found_on_this_instance");
    // Ausência de dado nunca vira dado.
    expect(body.vertices).toBeUndefined();
  });

  it("mesh: bloco sem vértices do backend não vira resultado", async () => {
    answerWith({ simulation_id: SIM_ID, vertices: [], cells: [], fields: {} });

    expect((await getMesh(req, ctx)).status).toBe(404);
  });

  it("mesh serve a malha do store quando a execução está aqui", async () => {
    vi.mocked(solverStore.hasResults).mockReturnValue(true);
    vi.mocked(solverStore.getResults).mockReturnValue({
      mesh: { vertices: [0, 0, 0], cells: [0], time_steps: [0], fields: {} },
    } as never);

    const res = await getMesh(req, ctx);

    expect(res.status).toBe(200);
    expect((await res.json()).vertices).toEqual([0, 0, 0]);
  });
});

describe("proxy de health", () => {
  it("pede /api/v1/health e reporta o backend real", async () => {
    answerWith({ status: "ok", version: "0.1.0", uptime: 12.5 });

    const res = await getHealth();

    expect(requested()).toEqual(["http://backend:8000/api/v1/health"]);
    expect(await res.json()).toEqual({
      status: "ok", version: "0.1.0", uptime: 12.5, mode: "fem", backend: true,
    });
  });

  it("backend fora do ar → modo analítico, dito com todas as letras", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));

    expect(await (await getHealth()).json()).toEqual({
      status: "ok", mode: "analytical", version: "0.1.0", backend: false,
    });
  });

  it("sem backend configurado não há requisição alguma", async () => {
    vi.stubEnv("BACKEND_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "");

    const body = await (await getHealth()).json();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(body.backend).toBe(false);
  });
});
