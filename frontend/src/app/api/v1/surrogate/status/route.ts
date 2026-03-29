import { NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { surrogateStore } from "../_surrogate-store";

/**
 * GET /api/v1/surrogate/status
 *   Returns the current progress of surrogate model training.
 */

export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/surrogates/status");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // If final results exist and no progress data, training is complete
  if (surrogateStore.hasResults() && !surrogateStore.getProgress()) {
    return NextResponse.json({
      status: "completed",
      progress: 100,
      message:
        "Surrogate training completed. Fetch GET /api/v1/surrogate for results.",
    });
  }

  // Read progress from store
  const progress = surrogateStore.getProgress();
  if (progress) {
    return NextResponse.json(progress);
  }

  // Nothing exists yet
  return NextResponse.json({
    status: "idle",
    progress: 0,
    message: "No surrogate training has been started.",
  });
}
