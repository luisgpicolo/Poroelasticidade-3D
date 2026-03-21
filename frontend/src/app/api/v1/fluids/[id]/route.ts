import { NextRequest, NextResponse } from "next/server";
import { getFluidById } from "@/lib/fluids-database";

interface Params {
  params: Promise<{ id: string }>;
}

/** GET /api/v1/fluids/[id] — returns a single fluid type by id */
export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const fluid = getFluidById(id);

  if (!fluid) {
    return NextResponse.json({ detail: "Fluid type not found" }, { status: 404 });
  }

  return NextResponse.json(fluid);
}
