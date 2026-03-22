import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import { readFileSync, existsSync } from "fs";

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/v1/timeseries/[id]
 *
 * Runs the time_series_analysis.py script on the given simulation ID
 * and returns the JSON results.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;

  if (!id || typeof id !== "string") {
    return NextResponse.json(
      { detail: "Missing simulation id" },
      { status: 400 }
    );
  }

  const backendSolverDir = path.join(process.cwd(), "..", "backend", "solver");
  const resultFile = path.join(backendSolverDir, "results", `${id}.json`);

  if (!existsSync(resultFile)) {
    return NextResponse.json(
      { detail: `Simulation result not found: ${id}` },
      { status: 404 }
    );
  }

  const pythonScript = path.join(backendSolverDir, "time_series_analysis.py");
  const pythonExe = "C:\\Python314\\python.exe";

  try {
    const result = await new Promise<string>((resolve, reject) => {
      let stdout = "";
      let stderr = "";

      const proc = spawn(pythonExe, [pythonScript, "--id", id], {
        cwd: backendSolverDir,
        env: { ...process.env },
      });

      proc.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });

      proc.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      proc.on("close", (code: number | null) => {
        if (code === 0) {
          resolve(stdout);
        } else {
          reject(new Error(stderr || `Process exited with code ${code}`));
        }
      });

      proc.on("error", (err: Error) => {
        reject(err);
      });

      // 60-second timeout
      setTimeout(() => {
        proc.kill();
        reject(new Error("Analysis timed out after 60 seconds"));
      }, 60_000);
    });

    const parsed = JSON.parse(result);
    return NextResponse.json(parsed);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);

    // Fallback: try reading cached timeseries_results.json
    const cachedPath = path.join(
      backendSolverDir,
      "results",
      "timeseries_results.json"
    );
    if (existsSync(cachedPath)) {
      try {
        const cached = JSON.parse(
          readFileSync(cachedPath, "utf-8")
        );
        if (cached.simulation_id === id) {
          return NextResponse.json(cached);
        }
      } catch {
        // ignore parse errors on cache
      }
    }

    return NextResponse.json(
      { detail: `Analysis failed: ${message}` },
      { status: 500 }
    );
  }
}
