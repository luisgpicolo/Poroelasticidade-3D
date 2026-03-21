import { NextRequest, NextResponse } from "next/server";
import { getRockById } from "@/lib/rocks-database";

interface Params {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/rocks/[id] — returns a single rock type by id */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const rock = getRockById(id);

  if (!rock) {
    return NextResponse.json({ detail: "Rock type not found" }, { status: 404 });
  }

  return NextResponse.json(rock);
}
