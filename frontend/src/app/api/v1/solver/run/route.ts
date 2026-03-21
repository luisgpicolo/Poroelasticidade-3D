import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import { writeFileSync, mkdirSync } from "fs";
import path from "path";

export async function POST(request: NextRequest) {
  try {
    const config = await request.json();
    const simId = `fem-${Date.now()}`;

    // Resolve paths relative to the Next.js project root (frontend/)
    const backendSolverDir = path.join(process.cwd(), "..", "backend", "solver");
    const configDir = path.join(backendSolverDir, "configs");
    const resultsDir = path.join(backendSolverDir, "results");

    // Ensure directories exist
    mkdirSync(configDir, { recursive: true });
    mkdirSync(resultsDir, { recursive: true });

    // Write config file
    const configPath = path.join(configDir, `${simId}.json`);
    writeFileSync(configPath, JSON.stringify(config, null, 2));

    // Spawn Python subprocess (detached so it survives if the API request ends)
    const pythonScript = path.join(backendSolverDir, "run_standalone.py");
    const proc = spawn(
      "python",
      [
        pythonScript,
        "--config",
        path.join("configs", `${simId}.json`),
        "--id",
        simId,
        "--output-dir",
        "results",
      ],
      {
        cwd: backendSolverDir,
        detached: true,
        stdio: "ignore",
      }
    );
    proc.unref();

    return NextResponse.json({
      simulation_id: simId,
      status: "running",
      message: "Simulation started. Poll /api/v1/solver/status/{id} for progress.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error spawning solver";
    return NextResponse.json(
      { error: message, status: "error" },
      { status: 500 }
    );
  }
}
