import { NextResponse } from "next/server";
import { modelsStore } from "./_models-store";

/** GET /api/surrogate-models -- list all surrogate models */
export async function GET() {
  const models = Array.from(modelsStore.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );
  return NextResponse.json(models);
}
