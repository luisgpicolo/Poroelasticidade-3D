import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../_backend-proxy";

export async function POST(request: NextRequest) {
  try {
    const config = await request.json();
    const authorization = request.headers.get("authorization");
    const response = await proxyToBackend("/api/v1/solver/run", {
      method: "POST",
      headers: authorization ? { Authorization: authorization } : undefined,
      body: JSON.stringify(config),
    });
    if (!response) return NextResponse.json({
      detail: "FEM backend unavailable. Select Analytical explicitly to run the browser model.",
    }, { status: 503 });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch (error) {
    return NextResponse.json({ detail: error instanceof Error ? error.message : "Solver request failed" }, { status: 502 });
  }
}
