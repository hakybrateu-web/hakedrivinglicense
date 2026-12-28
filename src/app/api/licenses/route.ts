import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { licenses } from "@/db/schema";
import { tiktok } from "@/server/tiktok/manager";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const rows = await db.select().from(licenses).orderBy(desc(licenses.id)).limit(100);
    const total = await db.$count(licenses);
    return NextResponse.json({ ok: true, total, rows });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message, rows: [], total: 0 });
  }
}

/** Called by the game when a license has been issued. Marks the viewer as served on the server. */
export async function POST(req: Request) {
  let b: Record<string, string | null | undefined> = {};
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad json" }, { status: 400 });
  }
  if (!b.licenseNo || !b.uniqueId || !b.vehicleId) return NextResponse.json({ ok: false, error: "missing fields" }, { status: 400 });
  if (b.source === "live" && b.viewerKey) tiktok.markServed(b.viewerKey);
  try {
    await db
      .insert(licenses)
      .values({
        licenseNo: b.licenseNo,
        sessionId: tiktok.sessionId ?? "local",
        uniqueId: b.uniqueId,
        nickname: b.nickname ?? b.uniqueId,
        avatarUrl: b.avatarUrl ?? null,
        vehicleId: b.vehicleId,
        vehicleName: b.vehicleName ?? b.vehicleId,
        category: b.category ?? "car",
        licenseClass: b.licenseClass ?? "B",
        source: b.source ?? "live",
      })
      .onConflictDoNothing();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message });
  }
}
