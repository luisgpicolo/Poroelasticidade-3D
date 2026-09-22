import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * BE-S-15 — rotas Next que proxiavam endpoints inexistentes no FastAPI.
 *
 * Com `BACKEND_URL` definido cada chamada pagava uma requisição que só podia
 * responder 404 antes de cair no cálculo local — e, no caso de
 * `/api/v1/surrogate-models`, o host `http://backend:8000` era INVENTADO como
 * padrão, então na Vercel cada GET esperava uma resolução de DNS que nunca
 * existiu. Este teste prende a ausência dessas requisições.
 */

import { GET as getExperiments, POST as postExperiments } from "@/app/api/v1/experiments/route";
import { GET as getSpatial } from "@/app/api/v1/spatial/route";
import { POST as predict } from "@/app/api/v1/surrogate/predict/route";
import { GET as getLstm } from "@/app/api/v1/timeseries/lstm/route";
import { GET as getSarimax } from "@/app/api/v1/timeseries/sarimax/route";
import { POST as postBayesian } from "@/app/api/v1/optimization/bayesian/route";
import { GET as getEvolutionaryStatus } from "@/app/api/v1/optimization/evolutionary/status/route";
import { GET as getSurrogateModels } from "@/app/api/v1/surrogate-models/route";

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubEnv("BACKEND_URL", "http://backend:8000");
  fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const request = (url: string, init?: RequestInit) => new NextRequest(url, init);

describe("rotas que não têm endpoint correspondente no backend", () => {
  it("experiments não sai para a rede — o FastAPI não publica /experiments", async () => {
    await getExperiments(request("http://localhost/api/v1/experiments"));
    await postExperiments();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("spatial calcula o variograma aqui, sem tentar /api/v1/spatial", async () => {
    const res = await getSpatial(request("http://localhost/api/v1/spatial?run_id=x"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toBeLessThan(500);
  });

  it("timeseries/{id} monta a série analítica sem tentar /api/v1/timeseries/{id}", async () => {
    const { GET } = await import("@/app/api/v1/timeseries/[id]/route");
    const res = await GET(request("http://localhost/api/v1/timeseries/sem-registro"), {
      params: Promise.resolve({ id: "sem-registro" }),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    // Sem registro da simulação não há série: 404 com motivo, nunca inventada.
    expect(res.status).toBe(404);
  });

  it("surrogate/predict responde a física analítica sem chamar o backend", async () => {
    const res = await predict(request("http://localhost/api/v1/surrogate/predict", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ k: 1e-14, E: 14.4e9, alpha: 0.79, phi: 0.21, nu: 0.25 }),
    }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(Object.keys((await res.json()).predictions)).toContain("analytical_terzaghi");
  });

  it.each([
    ["timeseries/lstm", getLstm],
    ["timeseries/sarimax", getSarimax],
    ["optimization/bayesian", postBayesian],
    ["optimization/evolutionary/status", getEvolutionaryStatus],
  ])("%s responde 501 dizendo o que existe, sem requisição alguma", async (_name, handler) => {
    const res = await (handler as (req: NextRequest) => Promise<Response>)(
      request("http://localhost/api/v1/x?run_id=r"),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toBe(501);
    const body = await res.json();
    expect(body.status).toBe("not_implemented");
    // Mensagem acionável: diz para onde ir, não só que falhou.
    expect(body.message).toMatch(/\/api\/v1\//);
  });
});

describe("surrogate-models — sem host inventado", () => {
  it("sem BACKEND_URL não tenta resolver 'backend' e serve o store local", async () => {
    vi.stubEnv("BACKEND_URL", "");
    vi.stubEnv("NEXT_PUBLIC_BACKEND_URL", "");

    const res = await getSurrogateModels();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
  });

  it("com BACKEND_URL definido, usa exatamente esse host", async () => {
    vi.stubEnv("BACKEND_URL", "https://api.example.test");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ models: {} }), { status: 200 }),
    );

    await getSurrogateModels();

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://api.example.test/api/v1/analytics/surrogates",
    );
  });
});
