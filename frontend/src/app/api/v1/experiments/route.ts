import { NextRequest, NextResponse } from "next/server";
import { proxyToBackend } from "../solver/_backend-proxy";
import { experimentStore } from "./_experiment-store";

/**
 * GET  /api/v1/experiments
 *   Returns the experiment index (all experiments).
 *
 * POST /api/v1/experiments
 *   Indexes all experiments currently stored in memory.
 */

// ── GET: return experiment index ─────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const experimentId = searchParams.get("id");

  // ── Try backend proxy first ─────────────────────────────────────────────
  const proxyPath = experimentId
    ? `/api/v1/experiments?id=${experimentId}`
    : "/api/v1/experiments";
  const backendResp = await proxyToBackend(proxyPath);
  if (backendResp) {
    const data = await backendResp.json();
    return NextResponse.json(data, { status: backendResp.status });
  }

  // Single experiment detail
  if (experimentId) {
    if (!experimentStore.hasExperiment(experimentId)) {
      return NextResponse.json(
        {
          status: "not_found",
          message: `Experiment ${experimentId} not found.`,
        },
        { status: 404 },
      );
    }
    try {
      const data = experimentStore.getExperiment(experimentId);
      return NextResponse.json({ status: "ok", experiment: data });
    } catch {
      return NextResponse.json(
        { status: "error", message: "Failed to read experiment." },
        { status: 500 },
      );
    }
  }

  // Full index
  const experiments = experimentStore.getIndex();
  if (experiments.length === 0) {
    return NextResponse.json({
      status: "ok",
      experiments: [],
      summary: {
        total_experiments: 0,
        total_compute_time_s: 0,
        best_r2: null,
        best_optimization: null,
        by_type: {},
      },
    });
  }

  try {
    // Compute summary server-side
    let totalTime = 0;
    let bestR2: number | null = null;
    let bestOpt: number | null = null;
    const byType: Record<string, number> = {};

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const exp of experiments as any[]) {
      totalTime += exp.duration_s || 0;
      for (const tag of exp.tags || []) {
        byType[tag] = (byType[tag] || 0) + 1;
      }
      const km = exp.key_metric || {};
      if (km.r2 != null && (bestR2 === null || km.r2 > bestR2)) bestR2 = km.r2;
      if (km.objective != null && (bestOpt === null || km.objective < bestOpt))
        bestOpt = km.objective;
    }

    return NextResponse.json({
      status: "ok",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      experiments: [...experiments].sort(
        (a: any, b: any) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      ),
      summary: {
        total_experiments: experiments.length,
        total_compute_time_s: Math.round(totalTime * 100) / 100,
        best_r2: bestR2,
        best_optimization: bestOpt,
        by_type: byType,
      },
    });
  } catch {
    return NextResponse.json(
      { status: "error", message: "Failed to read experiment index." },
      { status: 500 },
    );
  }
}

// ── POST: re-index experiments in memory ─────────────────────────────────────
export async function POST() {
  try {
    const backendResp = await proxyToBackend("/api/v1/experiments", {
      method: "POST",
      body: "{}",
    });
    if (backendResp) {
      const data = await backendResp.json();
      return NextResponse.json(data, { status: backendResp.status });
    }

    // No backend: report the REAL index state honestly — do not claim a sync
    // that did not happen. Experiment tracking (MLflow) requires the backend.
    const experiments = experimentStore.getIndex();
    return NextResponse.json({
      status: "ok",
      message:
        experiments.length > 0
          ? `${experiments.length} experimento(s) no índice.`
          : "Nenhum experimento para sincronizar — o rastreamento de experimentos (MLflow) requer o backend Python.",
      output: "",
    });
  } catch {
    return NextResponse.json(
      { status: "error", message: "Failed to index experiments." },
      { status: 500 },
    );
  }
}
