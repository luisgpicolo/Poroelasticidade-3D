/**
 * Excluir uma simulação — o botão que não excluía nada.
 *
 * Execuções `fem-*` nascem no navegador e nunca existiram no servidor: o
 * DELETE voltava 404, `lsRemoveSimulation` nunca era chamado, a linha
 * continuava na lista depois de recarregar e NADA era dito na tela.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { deleteMock, responseUse } = vi.hoisted(() => ({
  deleteMock: vi.fn(),
  responseUse: vi.fn(),
}));

vi.mock("axios", async (importOriginal) => {
  const actual = await importOriginal<typeof import("axios")>();
  const instance = {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: deleteMock,
    interceptors: {
      request: { use: vi.fn() },
      response: { use: responseUse },
    },
  };
  const stub = {
    create: () => instance,
    isAxiosError: actual.default.isAxiosError,
  };
  return { default: stub, ...stub };
});

import { apiClient, lsLoadSimulation, lsSaveSimulations } from "@/lib/api-client";
import { meshCacheKey } from "@/lib/mesh-store";
import type { Simulation } from "@/types/simulation";

const sim = (id: string) =>
  ({
    id,
    name: "Analytical Terzaghi — Custom block · TET10 · 04:19 PM",
    status: "completed",
    geometry_type: "block",
    geometry_parameters: { length: 1, width: 1, height: 10 },
    material_properties: {
      young_modulus: 14.4e9,
      poisson_ratio: 0.2,
      permeability: 1.9e-13,
      biot_coefficient: 0.79,
      porosity: 0.19,
      fluid_viscosity: 1e-3,
    },
    boundary_conditions: { displacement: [], pressure: [] },
    solver_settings: { time_steps: 5, total_time: 10, convergence_tolerance: 1e-8 },
    created_at: new Date().toISOString(),
  }) as unknown as Simulation;

/** Erro no formato que o axios entrega ao chamador. */
function axiosError(status?: number, detail?: string) {
  return Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: status === undefined ? undefined : { status, data: { detail } },
  });
}

/**
 * Erro no formato que o INTERCEPTOR de resposta entrega — mensagem já
 * normalizada e `status` anexado, sem `isAxiosError`. É esta a forma que chega
 * aos chamadores no aplicativo real; enquanto o interceptor rejeitava com um
 * `Error` nu, uma recusa 409 do servidor virava sucesso silencioso.
 */
function interceptedError(status: number | undefined, detail: string) {
  return Object.assign(new Error(detail), { status });
}

beforeEach(() => {
  localStorage.clear();
  deleteMock.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe("response interceptor", () => {
  it("rejects with the server's message AND the HTTP status", async () => {
    // `deleteSimulation` decide pelo status; rejeitar com um `Error` nu o
    // apagava (e `axios.isAxiosError` passava a ser falso para todo chamador).
    const onRejected = responseUse.mock.calls[0]?.[1] as (e: unknown) => Promise<never>;
    expect(typeof onRejected).toBe("function");

    await expect(
      onRejected(axiosError(409, "This run is stored by the FEniCSx backend")),
    ).rejects.toMatchObject({
      message: "This run is stored by the FEniCSx backend",
      status: 409,
    });

    // Sem resposta (API inalcançável) não inventa status.
    await expect(onRejected(axiosError(undefined))).rejects.toMatchObject({
      status: undefined,
    });
  });
});

describe("apiClient.deleteSimulation", () => {
  it("removes the browser copy when the API answers 404 for a local run", async () => {
    lsSaveSimulations([sim("fem-1790099634802-hex27")]);
    localStorage.setItem(meshCacheKey("fem-1790099634802-hex27"), "{}");
    localStorage.setItem("poro3d_probes_fem-1790099634802-hex27", "{}");
    deleteMock.mockRejectedValueOnce(axiosError(404, "Simulation not found"));

    await expect(
      apiClient.deleteSimulation("fem-1790099634802-hex27"),
    ).resolves.toBeUndefined();

    expect(lsLoadSimulation("fem-1790099634802-hex27")).toBeNull();
    expect(JSON.parse(localStorage.getItem("poro3d_sim_ids") ?? "[]")).not.toContain(
      "fem-1790099634802-hex27",
    );
    // A malha e as sondas (megabytes) saem junto com a execução.
    expect(localStorage.getItem(meshCacheKey("fem-1790099634802-hex27"))).toBeNull();
    expect(localStorage.getItem("poro3d_probes_fem-1790099634802-hex27")).toBeNull();
  });

  it("also treats the backend's 422 (id is not a UUID) as 'the server never had it'", async () => {
    lsSaveSimulations([sim("fem-42-tet10")]);
    deleteMock.mockRejectedValueOnce(axiosError(422, "value is not a valid uuid"));

    await apiClient.deleteSimulation("fem-42-tet10");

    expect(lsLoadSimulation("fem-42-tet10")).toBeNull();
  });

  it("deletes a local run even with the API unreachable", async () => {
    lsSaveSimulations([sim("fem-99-tet4")]);
    deleteMock.mockRejectedValueOnce(axiosError(undefined));

    await apiClient.deleteSimulation("fem-99-tet4");

    expect(lsLoadSimulation("fem-99-tet4")).toBeNull();
  });

  it("reports a server refusal instead of pretending the row is gone", async () => {
    lsSaveSimulations([sim("11111111-1111-1111-1111-111111111111")]);
    deleteMock.mockRejectedValueOnce(axiosError(500, "database is locked"));

    await expect(
      apiClient.deleteSimulation("11111111-1111-1111-1111-111111111111"),
    ).rejects.toThrow(/HTTP 500: database is locked/);

    // A cópia local permanece: o servidor ainda tem a simulação.
    expect(lsLoadSimulation("11111111-1111-1111-1111-111111111111")).not.toBeNull();
  });

  it("reports a 409 refusal that came through the response interceptor", async () => {
    // O servidor Next responde 409 para uma execução que pertence ao backend
    // FEniCSx. Sem o status preservado, `deleteSimulation` não via recusa
    // nenhuma, apagava a cópia local e a linha voltava no recarregamento.
    lsSaveSimulations([sim("fem-1790110179937")]);
    deleteMock.mockRejectedValueOnce(
      interceptedError(409, "This run is stored by the FEniCSx backend"),
    );

    await expect(apiClient.deleteSimulation("fem-1790110179937")).rejects.toThrow(
      /HTTP 409: This run is stored by the FEniCSx backend/,
    );
    // A execução continua listada: nada foi apagado às escondidas.
    expect(lsLoadSimulation("fem-1790110179937")).not.toBeNull();
  });

  it("still deletes a browser run when the interceptor reports 404", async () => {
    lsSaveSimulations([sim("fem-404-tet10")]);
    deleteMock.mockRejectedValueOnce(interceptedError(404, "Simulation not found"));

    await apiClient.deleteSimulation("fem-404-tet10");

    expect(lsLoadSimulation("fem-404-tet10")).toBeNull();
  });

  it("removes the browser copy when the API deletes it", async () => {
    lsSaveSimulations([sim("22222222-2222-2222-2222-222222222222")]);
    deleteMock.mockResolvedValueOnce({ status: 204, data: null });

    await apiClient.deleteSimulation("22222222-2222-2222-2222-222222222222");

    expect(deleteMock).toHaveBeenCalledWith(
      "/simulations/22222222-2222-2222-2222-222222222222",
    );
    expect(lsLoadSimulation("22222222-2222-2222-2222-222222222222")).toBeNull();
  });
});

describe("solverClient.stop", () => {
  it("sends sim_id in the query string, which is what FastAPI reads", async () => {
    const { solverClient } = await import("@/lib/api-client");
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    await solverClient.stop("fem-1790099634802", "https://solver.invalid");

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://solver.invalid/api/v1/solver/stop?sim_id=fem-1790099634802",
      expect.objectContaining({ method: "POST" }),
    );
    vi.unstubAllGlobals();
  });
});
