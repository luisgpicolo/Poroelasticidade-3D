import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/v1/surrogate/predict/route";

/**
 * FE-A-27 — entrada fisicamente impossível respondia HTTP 500 com
 * "Invalid poroelastic material: check SI units and physical ranges": um erro
 * de servidor genérico para o que é, de fato, validação de entrada — e sem
 * dizer QUAL parâmetro está fora.
 */

function request(body: unknown) {
  return new NextRequest("http://localhost/api/v1/surrogate/predict", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const VALID = { k: 1e-14, E: 14.4e9, alpha: 0.79, phi: 0.21, nu: 0.25 };

describe("surrogate predict route", () => {
  it("answers a valid material with the analytical prediction", async () => {
    const response = await POST(request(VALID));
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.status).toBe("ok");
    expect(Object.keys(data.predictions)).toContain("analytical_terzaghi");
  });

  it("returns 422 and names the offending parameter and its range", async () => {
    const response = await POST(request({ k: 1e-3, E: -5, alpha: 7, phi: 3, nu: 0.9 }));
    expect(response.status).toBe(422);
    const { status, message } = await response.json();
    expect(status).toBe("error");
    expect(message).toMatch(/Young's modulus \(E\) = -5/);
    expect(message).toMatch(/outside the supported range/);
    expect(message).not.toMatch(/check SI units and physical ranges/);
  });

  it("rejects each out-of-range parameter individually", async () => {
    const cases: [Partial<typeof VALID>, RegExp][] = [
      [{ nu: 0.9 }, /Poisson's ratio/],
      [{ alpha: 7 }, /Biot coefficient/],
      [{ phi: 3 }, /porosity/],
      // k = 0 faz o tempo de consolidação divergir; sem esta checagem a
      // resposta saía 200 com um Infinity serializado como null.
      [{ k: 0 }, /permeability/],
    ];
    for (const [override, expected] of cases) {
      const response = await POST(request({ ...VALID, ...override }));
      expect(response.status).toBe(422);
      expect((await response.json()).message).toMatch(expected);
    }
  });

  it("keeps 400 for a request that omits parameters or is not an object", async () => {
    const empty = await POST(request({}));
    expect(empty.status).toBe(400);
    expect((await empty.json()).message).toMatch(/Missing required parameters: k, E, alpha, phi, nu/);

    const notAnObject = await POST(request(42));
    expect(notAnObject.status).toBe(400);
  });
});
