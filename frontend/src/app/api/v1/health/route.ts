import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    version: "0.1.0-demo",
    mode: "demo",
    uptime: Math.floor(process.uptime()),
  });
}
