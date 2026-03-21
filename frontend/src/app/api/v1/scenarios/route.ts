import { NextResponse } from "next/server";
import { SCENARIO_PRESETS } from "@/lib/scenario-presets";

/** GET /api/v1/scenarios — returns all scenario presets */
export async function GET() {
  return NextResponse.json(SCENARIO_PRESETS);
}
