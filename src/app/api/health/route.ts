import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, database: "connected" });
  } catch (e) {
    // A missing/unreachable database must not take the game down with it:
    // the queue is in-memory, only license-history persistence is affected.
    return Response.json(
      { ok: false, database: "unavailable", error: (e as Error).message },
      { status: 500 },
    );
  }
}
