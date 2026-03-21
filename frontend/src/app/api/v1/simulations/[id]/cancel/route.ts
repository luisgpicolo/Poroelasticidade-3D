import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";

interface Params {
  params: Promise<{ id: string }>;
}

/** POST /api/v1/simulations/[id]/cancel — cancel a running simulation */
export async function POST(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }

  if (sim.status !== "running" && sim.status !== "pending") {
    return NextResponse.json(
      { detail: `Cannot cancel simulation with status '${sim.status}'` },
      { status: 409 }
    );
  }

  store.set(id, {
    ...sim,
    status: "failed",
    error_message: "Cancelled by user",
    updated_at: new Date().toISOString(),
  });

  return NextResponse.json({ detail: "Simulation cancelled" });
}
