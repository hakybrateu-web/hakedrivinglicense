import { NextResponse } from "next/server";
import { tiktok } from "@/server/tiktok/manager";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  let body: { username?: string; apiKey?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* empty body */
  }
  if (!body.username) {
    return NextResponse.json({ ok: false, error: "Enter the TikTok @username that is LIVE." }, { status: 400 });
  }
  try {
    const state = await tiktok.connect(body.username, body.apiKey);
    return NextResponse.json({ ok: true, state });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message, state: tiktok.publicState() }, { status: 502 });
  }
}
