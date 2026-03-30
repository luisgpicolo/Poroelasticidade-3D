import { NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";

/** POST /api/v1/surrogate-models/train -- trigger real surrogate training */
export async function POST(request: Request) {
  // Try backend first
  const backendResp = await proxyToBackend("/api/v1/analytics/surrogates/train", {
    method: "POST",
    body: "{}",
  });
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  return NextResponse.json(
    { status: "error", message: "Backend not available" },
    { status: 503 },
  );
}
