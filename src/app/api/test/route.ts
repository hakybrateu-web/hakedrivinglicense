import { NextResponse } from "next/server";
import { tiktok } from "@/server/tiktok/manager";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Test mode: simulate JOIN / LIKE / GIFT events through the exact same server pipeline
 * as real TikTok events, so the whole queue / priority / gift / supercar flow can be
 * verified without a LIVE stream. Simulated viewers are labelled `test`.
 */
export async function POST(req: Request) {
  let body: {
    kind?: string;
    count?: number;
    target?: string;
    name?: string;
    nickname?: string;
    diamonds?: number;
    repeatCount?: number;
    comboCount?: number;
    streakable?: boolean;
    icon?: string;
  } = {};
  try {
    body = await req.json();
  } catch {
    /* empty body */
  }
  switch (body.kind) {
    case "join": {
      const n = Math.min(500, Math.max(1, Math.floor(body.count ?? 1)));
      const viewers = tiktok.simulateJoin(n, body.nickname ?? undefined);
      return NextResponse.json({ ok: true, added: viewers.length, state: tiktok.publicState() });
    }
    case "like": {
      const v = tiktok.simulateLike(body.target, Math.max(1, Math.floor(body.count ?? 1)));
      if (!v) return NextResponse.json({ ok: false, error: "no viewer to like – simulate a JOIN first" }, { status: 400 });
      return NextResponse.json({ ok: true, key: v.key, likes: v.likes, tier: v.tier, state: tiktok.publicState() });
    }
    case "gift": {
      const g = tiktok.simulateGift(body.target, {
        name: body.name,
        diamonds: body.diamonds,
        repeatCount: body.repeatCount,
        comboCount: body.comboCount,
        streakable: body.streakable,
        icon: body.icon,
      });
      if (!g) return NextResponse.json({ ok: false, error: "no viewer for the gift – simulate a JOIN first" }, { status: 400 });
      return NextResponse.json({ ok: true, gift: g, state: tiktok.publicState() });
    }
    default:
      return NextResponse.json({ ok: false, error: "unknown kind (join | like | gift)" }, { status: 400 });
  }
}
