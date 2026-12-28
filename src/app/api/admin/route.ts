import { NextResponse } from "next/server";
import { tiktok } from "@/server/tiktok/manager";
import type { AdminSettings } from "@/game/liveTypes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Admin control panel API: RESET QUEUE · PAUSE · RESUME · settings.
 * The streamer's TikTok connection and issued-license history are never touched.
 */
export async function POST(req: Request) {
  let body: { action?: string; settings?: Partial<AdminSettings> } = {};
  try {
    body = await req.json();
  } catch {
    /* empty body */
  }
  switch (body.action) {
    case "reset":
      tiktok.resetQueue();
      break;
    case "pause":
      tiktok.setPaused(true);
      break;
    case "resume":
      tiktok.setPaused(false);
      break;
    case "settings":
      if (body.settings && typeof body.settings === "object") tiktok.updateSettings(body.settings);
      break;
    default:
      return NextResponse.json({ ok: false, error: "unknown action" }, { status: 400 });
  }
  return NextResponse.json({ ok: true, state: tiktok.publicState(), settings: tiktok.settings });
}
