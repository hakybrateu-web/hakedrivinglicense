import { tiktok } from "@/server/tiktok/manager";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Server-Sent Events stream. On (re)connect the server sends a full `snapshot`
 * of the waiting queue, so no JOIN event can ever be lost or replayed into a
 * cleared queue – the browser simply rebuilds its queue from the snapshot and
 * then applies live incremental events.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const since = Number(url.searchParams.get("since") ?? 0) || 0;
  const enc = new TextEncoder();
  let unsub: (() => void) | null = null;
  let hb: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          /* closed */
        }
      };
      controller.enqueue(enc.encode("retry: 2000\n\n"));
      send("status", tiktok.publicState());
      send("snapshot", tiktok.snapshot());
      send("synced", { sessionId: tiktok.sessionId, seq: tiktok.seq, resetSeq: tiktok.resetSeq, epoch: tiktok.epoch, since });
      unsub = tiktok.subscribe((m) => send(m.event, m.data));
      hb = setInterval(() => {
        try {
          controller.enqueue(enc.encode(": hb\n\n"));
        } catch {
          /* closed */
        }
      }, 15000);
      const close = () => {
        if (hb) clearInterval(hb);
        if (unsub) unsub();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      req.signal.addEventListener("abort", close);
    },
    cancel() {
      if (hb) clearInterval(hb);
      if (unsub) unsub();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
