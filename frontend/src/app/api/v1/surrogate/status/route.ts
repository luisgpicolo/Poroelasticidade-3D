import { NextResponse } from "next/server";
import { surrogateStore } from "../_surrogate-store";

/**
 * GET /api/v1/surrogate/status
 *   Returns the current progress of surrogate model training.
 *   Reads from the in-memory surrogate store.
 */

export async function GET() {
  // If final results exist and no progress data, training is complete
  if (surrogateStore.hasResults() && !surrogateStore.getProgress()) {
    return NextResponse.json({
      status: "completed",
      progress: 100,
      message: "Surrogate training completed. Fetch GET /api/v1/surrogate for results.",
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
