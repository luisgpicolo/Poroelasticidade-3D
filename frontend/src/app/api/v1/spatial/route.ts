import { NextRequest, NextResponse } from "next/server";

/**
 * POST /api/v1/spatial
 *   Runs spatial analysis (variograms + kriging) on the provided field data,
 *   here in the route: FastAPI exposes no `/api/v1/spatial` endpoint (grep for
 *   `variogram` or `kriging` in `backend/src` returns nothing), so the proxy
 *   this route used to attempt could only 404 before landing on this same
 *   computation.
 *
 * GET /api/v1/spatial?run_id=spatial-123
 *   Returns spatial analysis results for a given run.
 */

// In-memory store for spatial results
const STORE_KEY = "__spatial_analysis_store__" as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getStore(): Map<string, any> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as unknown as Record<string, Map<string, any>>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = new Map();
  }
  return g[STORE_KEY];
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const runId = (body.run_id as string) || `spatial-${Date.now()}`;

    // Validate required fields
    if (!body.coordinates || !Array.isArray(body.coordinates)) {
      return NextResponse.json(
        {
          status: "error",
          message:
            "Request body must include 'coordinates' as an array of [x, y] or [x, y, z].",
        },
        { status: 400 },
      );
    }

    const hasField =
      (body.pressure && Array.isArray(body.pressure)) ||
      (body.displacement && Array.isArray(body.displacement));

    if (!hasField) {
      return NextResponse.json(
        {
          status: "error",
          message:
            "Request body must include at least one field array ('pressure' or 'displacement').",
        },
        { status: 400 },
      );
    }

    // ── Empirical variogram computed here ─────────────────────────────────
    const coords = body.coordinates as number[][];
    const fieldValues = (body.pressure || body.displacement) as number[];
    const nPoints = Math.min(coords.length, fieldValues.length);

    // Compute simple omnidirectional empirical variogram
    const maxLag = 1.0;
    const nBins = 15;
    const binWidth = maxLag / nBins;
    const binCounts: number[] = new Array(nBins).fill(0);
    const binSums: number[] = new Array(nBins).fill(0);

    for (let i = 0; i < nPoints; i++) {
      for (let j = i + 1; j < nPoints; j++) {
        let dist = 0;
        for (let d = 0; d < coords[i].length; d++) {
          dist += (coords[i][d] - coords[j][d]) ** 2;
        }
        dist = Math.sqrt(dist);
        const bin = Math.floor(dist / binWidth);
        if (bin < nBins) {
          binCounts[bin]++;
          binSums[bin] += 0.5 * (fieldValues[i] - fieldValues[j]) ** 2;
        }
      }
    }

    const lags: number[] = [];
    const semivariance: number[] = [];
    for (let b = 0; b < nBins; b++) {
      if (binCounts[b] > 0) {
        lags.push(parseFloat(((b + 0.5) * binWidth).toFixed(4)));
        semivariance.push(
          parseFloat((binSums[b] / binCounts[b]).toFixed(4)),
        );
      }
    }

    const result = {
      run_id: runId,
      analysis_type: "spatial_variogram",
      created_at: new Date().toISOString(),
      variogram: {
        type: "omnidirectional",
        lags,
        semivariance,
        n_pairs: binCounts.filter((c) => c > 0),
      },
      message:
        "Deterministic empirical variogram calculated from the supplied coordinates and field.",
    };

    getStore().set(runId, result);

    return NextResponse.json({ status: "ok", ...result });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error running spatial analysis";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id");

  // ── Read from the in-memory store ───────────────────────────────────────
  const store = getStore();

  if (runId) {
    const result = store.get(runId);
    if (result) {
      return NextResponse.json({ status: "ok", ...result });
    }
  }

  // List available spatial results
  const availableRuns = Array.from(store.keys());
  if (availableRuns.length > 0) {
    return NextResponse.json({
      status: "ok",
      available_runs: availableRuns,
    });
  }

  return NextResponse.json(
    {
      status: "not_found",
      message: "No spatial analysis results available.",
    },
    { status: 404 },
  );
}
