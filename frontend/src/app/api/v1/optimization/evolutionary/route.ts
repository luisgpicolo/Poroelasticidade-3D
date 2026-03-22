import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import fs from "fs";

/**
 * POST /api/v1/optimization/evolutionary
 *   Starts NSGA-II evolutionary optimization via the Python backend.
 *
 * GET /api/v1/optimization/evolutionary
 *   Returns the latest evolutionary optimization results.
 */

const PYTHON = process.env.PYTHON_PATH || "python";
const SOLVER_DIR = path.resolve(process.cwd(), "..", "backend", "solver");
const RESULTS_DIR = path.resolve(SOLVER_DIR, "results");

// In-memory store for active runs
const STORE_KEY = "__evo_optimization_store__" as const;

interface EvoStore {
  activeRunId: string | null;
  pid: number | null;
  results: Record<string, unknown> | null;
}

function getStore(): EvoStore {
  const g = globalThis as unknown as Record<string, EvoStore>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = { activeRunId: null, pid: null, results: null };
  }
  return g[STORE_KEY];
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const runId = (body.run_id as string) || `evo-${Date.now()}`;
    const popSize = (body.pop_size as number) || 100;
    const nGen = (body.n_gen as number) || 50;

    const store = getStore();
    if (store.activeRunId) {
      return NextResponse.json(
        {
          status: "error",
          message: `Evolutionary optimization already running (run_id: ${store.activeRunId}).`,
        },
        { status: 409 }
      );
    }

    const scriptPath = path.join(SOLVER_DIR, "evolutionary_optimization.py");
    const args = [
      scriptPath,
      "--id", runId,
      "--output-dir", RESULTS_DIR,
      "--pop-size", String(popSize),
      "--n-gen", String(nGen),
    ];

    if (body.config_path) {
      args.push("--config", body.config_path as string);
    }

    const child = spawn(PYTHON, args, {
      cwd: SOLVER_DIR,
      stdio: ["ignore", "pipe", "pipe"],
    });

    store.activeRunId = runId;
    store.pid = child.pid ?? null;

    child.on("close", (code) => {
      console.log(`[NSGA-II] Process exited with code ${code}`);
      store.activeRunId = null;
      store.pid = null;

      // Try to read results
      const resultsFile = path.join(RESULTS_DIR, `evolutionary_results_${runId}.json`);
      try {
        if (fs.existsSync(resultsFile)) {
          const data = JSON.parse(fs.readFileSync(resultsFile, "utf-8"));
          store.results = data;
        }
      } catch {
        // ignore read errors
      }
    });

    child.stderr?.on("data", (data: Buffer) => {
      console.error(`[NSGA-II stderr] ${data.toString()}`);
    });

    return NextResponse.json({
      status: "started",
      run_id: runId,
      message: `NSGA-II optimization started. Poll GET /api/v1/optimization/evolutionary/status?run_id=${runId} for progress.`,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error starting evolutionary optimization";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}

export async function GET() {
  const store = getStore();

  if (store.results) {
    return NextResponse.json({ status: "ok", ...store.results });
  }

  // Try to read the latest results file
  try {
    if (fs.existsSync(RESULTS_DIR)) {
      const files = fs.readdirSync(RESULTS_DIR)
        .filter((f: string) => f.startsWith("evolutionary_results_") && f.endsWith(".json"))
        .sort()
        .reverse();

      if (files.length > 0) {
        const data = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, files[0]), "utf-8"));
        return NextResponse.json({ status: "ok", ...data });
      }
    }
  } catch {
    // ignore
  }

  return NextResponse.json(
    { status: "not_found", message: "No evolutionary optimization results available." },
    { status: 404 }
  );
}
