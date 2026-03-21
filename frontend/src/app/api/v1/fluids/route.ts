import { NextRequest, NextResponse } from "next/server";
import { FLUID_TYPES, getFluidsByCategory } from "@/lib/fluids-database";

/** GET /api/v1/fluids — returns all fluid types, optionally filtered by ?category= */
export async function GET(request: NextRequest) {
  const category = request.nextUrl.searchParams.get("category");

  if (category) {
    const filtered = getFluidsByCategory(category);
    return NextResponse.json(filtered);
  }

  return NextResponse.json(FLUID_TYPES);
}
