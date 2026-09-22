import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { normalizeSimulationStatus, type SimulationStatus } from "@/types/simulation";

/**
 * BE-S-06 — contrato de status divergente.
 *
 * O backend serializa o enum de DOMÍNIO (`PENDING`, `MESHING`, `CANCELLED`),
 * enquanto o schema da API fala em minúsculas (`queued`, `cancelled`) e o
 * frontend só sabe desenhar `pending | running | completed | failed |
 * cancelled`. A rota de listagem apenas aplicava `toLowerCase()`, o que produz
 * palavras sem rótulo, sem cor e sem filtro na interface.
 */

vi.mock("@/app/api/v1/simulations/_visitor-runs", () => ({
  publicCatalogue: () => [],
  rememberVisitorRun: vi.fn(),
}));

import { GET as listSimulations } from "@/app/api/v1/simulations/route";

describe("normalizeSimulationStatus", () => {
  it.each<[string, SimulationStatus]>([
    ["PENDING", "pending"],
    ["pending", "pending"],
    ["draft", "pending"],
    ["queued", "pending"],
    ["MESHING", "running"],
    ["RUNNING", "running"],
    ["COMPLETED", "completed"],
    ["FAILED", "failed"],
    ["CANCELLED", "cancelled"],
    ["canceled", "cancelled"],
    ["stopped", "cancelled"],
  ])("mapeia %s para %s", (raw, expected) => {
    expect(normalizeSimulationStatus(raw)).toBe(expected);
  });

  it("nunca inventa um estado terminal a partir de algo desconhecido", () => {
    for (const raw of ["", "  ", "wat", null, undefined, 7, {}]) {
      expect(normalizeSimulationStatus(raw)).toBe("pending");
    }
  });

  it("cancelado não vira falha: são coisas diferentes", () => {
    expect(normalizeSimulationStatus("CANCELLED")).not.toBe("failed");
  });
});

describe("GET /api/v1/simulations", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubEnv("BACKEND_URL", "http://backend:8000");
    fetchMock = vi.fn(async (url: unknown) => {
      if (String(url).endsWith("/api/v1/simulations/")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: "a", status: "MESHING", created_at: "2026-01-02T00:00:00Z" },
              { id: "b", status: "CANCELLED", created_at: "2026-01-01T00:00:00Z" },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("traduz o enum de domínio para o vocabulário que a interface desenha", async () => {
    const body = await (await listSimulations()).json();
    expect(body.map((s: { id: string; status: string }) => [s.id, s.status])).toEqual([
      ["a", "running"],
      ["b", "cancelled"],
    ]);
  });
});
