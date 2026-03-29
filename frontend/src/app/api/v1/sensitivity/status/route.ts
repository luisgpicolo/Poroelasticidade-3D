import { NextResponse } from "next/server";
import { proxyToBackend } from "../../solver/_backend-proxy";
import { sensitivityStore } from "../_sensitivity-store";

/**
 * GET /api/v1/sensitivity/status
 *   Returns the current progress of the sensitivity analysis.
 */

export async function GET() {
  const backendResp = await proxyToBackend("/api/v1/analytics/sensitivity/status");
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // If final results exist and no progress data, analysis is complete
  if (sensitivityStore.hasResults() && !sensitivityStore.getProgress()) {
    return NextResponse.json({
      status: "completed",
      progress: 100,
      message:
        "Sensitivity analysis completed. Fetch GET /api/v1/sensitivity for results.",
    });
  }

  // Read progress from store
  const progress = sensitivityStore.getProgress();
  if (progress) {
    return NextResponse.json(progress);
  }

  // Nothing exists yet
  return NextResponse.json({
    status: "idle",
    progress: 0,
    message: "No sensitivity analysis has been started.",
  });
}
