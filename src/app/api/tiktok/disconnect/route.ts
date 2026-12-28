import { NextResponse } from "next/server";
import { tiktok } from "@/server/tiktok/manager";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  const state = await tiktok.disconnect();
  return NextResponse.json({ ok: true, state });
}
