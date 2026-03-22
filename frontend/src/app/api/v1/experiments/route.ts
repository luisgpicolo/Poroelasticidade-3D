import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import { readFileSync, existsSync } from "fs";
import path from "path";

/**
 * GET  /api/v1/experiments
 *   Returns the experiment index (all experiments).
 *
 * POST /api/v1/experiments
 *   Triggers log_all_experiments.py to index all existing results.
 */

const backendSolverDir = () =>
  path.join(process.cwd(), "..", "backend", "solver");

const indexFile = () =>
  path.join(backendSolverDir(), "results", "experiments", "index.json");

// ── GET: return experiment index ─────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const experimentId = searchParams.get("id");

  // Single experiment detail
  if (experimentId) {
    const expFile = path.join(
      backendSolverDir(),
      "results",
      "experiments",
      `${experimentId}.json`
    );
    if (!existsSync(expFile)) {
      return NextResponse.json(
        { status: "not_found", message: `Experiment ${experimentId} not found.` },
        { status: 404 }
      );
    }
    try {
      const data = JSON.parse(readFileSync(expFile, "utf-8"));
      return NextResponse.json({ status: "ok", experiment: data });
    } catch {
      return NextResponse.json(
        { status: "error", message: "Failed to read experiment." },
        { status: 500 }
      );
    }
  }

  // Full index
  const file = indexFile();
  if (!existsSync(file)) {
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
    const experiments = JSON.parse(readFileSync(file, "utf-8"));

    // Compute summary server-side
    let totalTime = 0;
    let bestR2: number | null = null;
    let bestOpt: number | null = null;
    const byType: Record<string, number> = {};

    for (const exp of experiments) {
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
      experiments: experiments.sort(
        (a: any, b: any) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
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
      { status: 500 }
    );
  }
}

// ── POST: trigger log_all_experiments.py ─────────────────────────────────────
export async function POST() {
  const scriptPath = path.join(backendSolverDir(), "log_all_experiments.py");

  if (!existsSync(scriptPath)) {
    return NextResponse.json(
      { status: "error", message: "log_all_experiments.py not found." },
      { status: 500 }
    );
  }

  return new Promise<NextResponse>((resolve) => {
    const proc = spawn("python", [scriptPath], {
      cwd: backendSolverDir(),
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    proc.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });

    proc.on("close", (code: number | null) => {
      if (code === 0) {
        resolve(
          NextResponse.json({
            status: "ok",
            message: "All experiments logged successfully.",
            output: stdout.trim(),
          })
        );
      } else {
        resolve(
          NextResponse.json(
            {
              status: "error",
              message: `Script exited with code ${code}`,
              stderr: stderr.trim(),
              stdout: stdout.trim(),
            },
            { status: 500 }
          )
        );
      }
    });

    proc.on("error", (err: Error) => {
      resolve(
        NextResponse.json(
          { status: "error", message: `Failed to spawn: ${err.message}` },
          { status: 500 }
        )
      );
    });

    // Timeout after 60s
    setTimeout(() => {
      proc.kill("SIGTERM");
      resolve(
        NextResponse.json(
          { status: "error", message: "Script timed out after 60s." },
          { status: 504 }
        )
      );
    }, 60_000);
  });
}
