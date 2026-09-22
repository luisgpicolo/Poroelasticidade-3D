import { NextResponse } from "next/server";
import { proxyJson } from "../../solver/_backend-proxy";

/**
 * GET /api/v1/surrogate/status
 *   Progress of surrogate training. Without a backend the real results are
 *   already persisted, so status is immediately "completed" (no fake progress).
 *
 *   The backend reports training state on `/analytics/surrogates` itself
 *   ("idle" | "running" | "completed" plus the error, when there is one).
 *   This route used to ask for `/analytics/surrogates/status`, which FastAPI
 *   does not expose, so the answer never came from the backend even when one
 *   was training.
 */

export async function GET() {
  const data = (await proxyJson("/api/v1/analytics/surrogates")) as
    | { status?: string; error?: string | null }
    | null;

  if (data?.status) {
    const backendStatus = data.status;
    return NextResponse.json({
      status: backendStatus,
      progress: backendStatus === "completed" ? 100 : 0,
      error: data.error ?? null,
      message:
        backendStatus === "completed"
          ? "Training finished on the backend; measured metrics are available."
          : backendStatus === "running"
            ? "The backend is training the surrogate models."
            : "The backend has no surrogate training run yet. Start one from the Surrogate page.",
    });
  }

  return NextResponse.json({
    status: "completed",
    progress: 100,
    message: "Measured results from pretrained models are available.",
  });
}
