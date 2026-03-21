import { NextRequest, NextResponse } from "next/server";
import { store } from "@/app/api/_store";
import type { Simulation } from "@/types/simulation";

interface Params {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/simulations/[id] */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }
  return NextResponse.json(sim);
}

/** PATCH /api/v1/simulations/[id] */
export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const sim = store.get(id);
  if (!sim) {
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }

  const body = await request.json();
  const updated: Simulation = {
    ...sim,
    ...body,
    id, // id is immutable
    updated_at: new Date().toISOString(),
  };
  store.set(id, updated);
  return NextResponse.json(updated);
}

/** DELETE /api/v1/simulations/[id] */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!store.has(id)) {
    return NextResponse.json({ detail: "Simulation not found" }, { status: 404 });
  }
  store.delete(id);
  return new NextResponse(null, { status: 204 });
}
