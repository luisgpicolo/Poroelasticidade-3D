import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../_backend-proxy";
import { validateFemConfig } from "@/lib/simulation-validation";

export async function POST(request: NextRequest) {
  try {
    let config: unknown;
    try {
      config = await request.json();
    } catch {
      return NextResponse.json({ detail: "Send a valid JSON simulation configuration." }, { status: 400 });
    }
    const errors = validateFemConfig(config);
    if (errors.length) {
      return NextResponse.json({
        detail: errors.map((error) => error.message).join(" "),
        errors,
      }, { status: 422 });
    }
    const authorization = request.headers.get("authorization");
    const response = await proxyToBackend("/api/v1/solver/run", {
      method: "POST",
      headers: authorization ? { Authorization: authorization } : undefined,
      body: JSON.stringify(config),
    });
    if (!response) return NextResponse.json({
      detail: "The external 3D FEM service is unavailable. Configure its API in Settings or choose the hosted analytical solver.",
    }, { status: 503 });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch (error) {
    return NextResponse.json({ detail: error instanceof Error ? error.message : "Solver request failed" }, { status: 502 });
  }
}
