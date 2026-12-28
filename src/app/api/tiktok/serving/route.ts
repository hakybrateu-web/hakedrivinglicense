import { NextResponse } from "next/server";
import { tiktok } from "@/server/tiktok/manager";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The game calls this the moment it starts serving a viewer, so the server removes
 * them from the waiting queue immediately (before the license is actually issued).
 */
export async function POST(req: Request) {
  let body: { key?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* empty */
  }
  if (!body.key) return NextResponse.json({ ok: false, error: "missing key" }, { status: 400 });
  tiktok.markServing(body.key);
  return NextResponse.json({ ok: true });
}
