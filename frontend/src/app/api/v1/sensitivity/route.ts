import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import { readFileSync, existsSync, mkdirSync } from "fs";
import path from "path";

/**
 * GET  /api/v1/sensitivity
 *   Returns sensitivity_results.json if it exists.
 *
 * POST /api/v1/sensitivity
 *   Triggers the sensitivity analysis Python script (fire-and-forget).
 */

const backendSolverDir = () =>
  path.join(process.cwd(), "..", "backend", "solver");

const resultsFile = () =>
  path.join(backendSolverDir(), "results", "sensitivity_results.json");

// ── GET: return cached results ──────────────────────────────────────────────
export async function GET() {
  const file = resultsFile();

  if (!existsSync(file)) {
    return NextResponse.json(
      {
        status: "not_found",
        message:
          "No sensitivity results yet. POST to /api/v1/sensitivity to start an analysis.",
      },
      { status: 404 }
    );
  }

  try {
    const data = JSON.parse(readFileSync(file, "utf-8"));
    return NextResponse.json({ status: "ok", ...data });
  } catch {
    return NextResponse.json(
      { status: "error", message: "Failed to read sensitivity results." },
      { status: 500 }
    );
  }
}

// ── POST: launch sensitivity analysis ───────────────────────────────────────
export async function POST(_request: NextRequest) {
  try {
    const solverDir = backendSolverDir();
    const resultsDir = path.join(solverDir, "results");
    mkdirSync(resultsDir, { recursive: true });

    const pythonExe = "C:\\Python314\\python.exe";
    const script = path.join(solverDir, "sensitivity_analysis.py");

    if (!existsSync(script)) {
      return NextResponse.json(
        { status: "error", message: "sensitivity_analysis.py not found." },
        { status: 500 }
      );
    }

    // Spawn as detached so the API returns immediately
    const proc = spawn(pythonExe, [script], {
      cwd: solverDir,
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env,
        PYTHONPATH: "D:\\salib_env",
      },
    });
    proc.unref();

    return NextResponse.json({
      status: "started",
      message:
        "Sensitivity analysis started. Poll GET /api/v1/sensitivity/status for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error spawning script";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
