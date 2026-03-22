import { NextRequest, NextResponse } from "next/server";
import { lstmStore } from "../../_timeseries-store";

/**
 * GET /api/v1/timeseries/lstm/status?id=<run_id>
 *   Returns the current progress of an LSTM training/prediction task.
 */

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");

  if (!id) {
    return NextResponse.json(
      { status: "error", message: "Missing query parameter: id" },
      { status: 400 }
    );
  }

  // If final results exist and no progress data, task is complete
  if (lstmStore.hasResults(id) && !lstmStore.getProgress(id)) {
    return NextResponse.json({
      status: "completed",
      progress: 100,
      run_id: id,
      message:
        "LSTM training completed. Fetch GET /api/v1/timeseries/lstm?id=<run_id> for results.",
    });
  }

  // Read progress from store
  const progress = lstmStore.getProgress(id);
  if (progress) {
    return NextResponse.json(progress);
  }

  // Nothing exists yet
  return NextResponse.json({
    status: "idle",
    progress: 0,
    run_id: id,
    message: "No LSTM task has been started with this ID.",
  });
}
