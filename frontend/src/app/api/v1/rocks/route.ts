import { NextRequest, NextResponse } from "next/server";
import { ROCK_TYPES, getRocksByCategory } from "@/lib/rocks-database";

/** GET /api/v1/rocks — returns all rock types, optionally filtered by ?category= */
export async function GET(request: NextRequest) {
  const category = request.nextUrl.searchParams.get("category");

  if (category) {
    const filtered = getRocksByCategory(category);
    return NextResponse.json(filtered);
  }

  return NextResponse.json(ROCK_TYPES);
}
