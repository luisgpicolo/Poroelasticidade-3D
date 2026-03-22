import { NextRequest, NextResponse } from "next/server";
import { execSync } from "child_process";
import path from "path";

/**
 * POST /api/v1/surrogate/predict
 *   Receives parameters {k, E, alpha, phi, nu}, loads trained model,
 *   runs quick Python prediction, returns result.
 */

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { k, E, alpha, phi, nu } = body;

    if (k == null || E == null || alpha == null || phi == null || nu == null) {
      return NextResponse.json(
        { status: "error", message: "Missing required parameters: k, E, alpha, phi, nu" },
        { status: 400 }
      );
    }

    const solverDir = path.join(process.cwd(), "..", "backend", "solver");
    const pythonExe = "D:\\fenicsx\\python.exe";
    const script = path.join(solverDir, "surrogate_model.py");

    const paramsJson = JSON.stringify({ k, E, alpha, phi, nu });

    // Run prediction synchronously (should be fast, < 1s)
    const output = execSync(
      `"${pythonExe}" "${script}" --predict "${paramsJson.replace(/"/g, '\\"')}"`,
      {
        cwd: solverDir,
        timeout: 15_000,
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
      }
    );

    // Parse the JSON output from stdout
    const lines = output.trim().split("\n");
    const jsonLine = lines[lines.length - 1];
    const result = JSON.parse(jsonLine);

    return NextResponse.json({ status: "ok", ...result });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Prediction failed";
    return NextResponse.json({ status: "error", message }, { status: 500 });
  }
}
