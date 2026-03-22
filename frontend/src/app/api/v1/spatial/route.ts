import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import fs from "fs";
import os from "os";

/**
 * POST /api/v1/spatial
 *   Runs spatial analysis (variograms + kriging) on provided field data.
 *   Accepts JSON body with coordinates and field values.
 *
 * GET /api/v1/spatial?run_id=spatial-123
 *   Returns spatial analysis results for a given run.
 */

const PYTHON = process.env.PYTHON_PATH || "python";
const SOLVER_DIR = path.resolve(process.cwd(), "..", "backend", "solver");
const RESULTS_DIR = path.resolve(SOLVER_DIR, "results");

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const runId = (body.run_id as string) || `spatial-${Date.now()}`;

    // Validate required fields
    if (!body.coordinates || !Array.isArray(body.coordinates)) {
      return NextResponse.json(
        {
          status: "error",
          message: "Request body must include 'coordinates' as an array of [x, y] or [x, y, z].",
        },
        { status: 400 }
      );
    }

    const hasField =
      (body.pressure && Array.isArray(body.pressure)) ||
      (body.displacement && Array.isArray(body.displacement));

    if (!hasField) {
      return NextResponse.json(
        {
          status: "error",
          message: "Request body must include at least one field array ('pressure' or 'displacement').",
        },
        { status: 400 }
      );
    }

    // Write input data to a temporary file
    const tmpDir = os.tmpdir();
    const inputFile = path.join(tmpDir, `spatial_input_${runId}.json`);
    fs.writeFileSync(inputFile, JSON.stringify(body));

    const scriptPath = path.join(SOLVER_DIR, "spatial_analysis.py");
    const args = [
      scriptPath,
      "--input", inputFile,
      "--output-dir", RESULTS_DIR,
      "--id", runId,
    ];

    // Run synchronously for spatial analysis (typically fast)
    return new Promise<NextResponse>((resolve) => {
      const child = spawn(PYTHON, args, {
        cwd: SOLVER_DIR,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      child.stdout?.on("data", (data: Buffer) => {
        stdout += data.toString();
      });

      child.stderr?.on("data", (data: Buffer) => {
        stderr += data.toString();
      });

      child.on("close", (code) => {
        // Clean up temp file
        try {
          fs.unlinkSync(inputFile);
        } catch {
          // ignore
        }

        if (code !== 0) {
          console.error(`[Spatial] Process exited with code ${code}: ${stderr}`);
          resolve(
            NextResponse.json(
              {
                status: "error",
                message: `Spatial analysis failed (exit code ${code}).`,
                details: stderr.slice(0, 500),
              },
              { status: 500 }
            )
          );
          return;
        }

        // Read results
        const resultsFile = path.join(RESULTS_DIR, `spatial_results_${runId}.json`);
        try {
          const data = JSON.parse(fs.readFileSync(resultsFile, "utf-8"));
          resolve(NextResponse.json({ status: "ok", ...data }));
        } catch {
          resolve(
            NextResponse.json(
              { status: "error", message: "Failed to read spatial analysis results." },
              { status: 500 }
            )
          );
        }
      });

      // Timeout after 5 minutes
      setTimeout(() => {
        child.kill();
        resolve(
          NextResponse.json(
            { status: "error", message: "Spatial analysis timed out." },
            { status: 504 }
          )
        );
      }, 300000);
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error running spatial analysis";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("run_id");

  if (runId) {
    const resultsFile = path.join(RESULTS_DIR, `spatial_results_${runId}.json`);
    try {
      if (fs.existsSync(resultsFile)) {
        const data = JSON.parse(fs.readFileSync(resultsFile, "utf-8"));
        return NextResponse.json({ status: "ok", ...data });
      }
    } catch {
      // ignore
    }
  }

  // List available spatial results
  try {
    if (fs.existsSync(RESULTS_DIR)) {
      const files = fs.readdirSync(RESULTS_DIR)
        .filter((f: string) => f.startsWith("spatial_results_") && f.endsWith(".json"));

      return NextResponse.json({
        status: "ok",
        available_runs: files.map((f: string) => f.replace("spatial_results_", "").replace(".json", "")),
      });
    }
  } catch {
    // ignore
  }

  return NextResponse.json(
    { status: "not_found", message: "No spatial analysis results available." },
    { status: 404 }
  );
}
