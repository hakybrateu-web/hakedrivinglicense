import { NextResponse } from "next/server";
import { tiktok } from "@/server/tiktok/manager";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ ok: true, state: tiktok.publicState() });
}
