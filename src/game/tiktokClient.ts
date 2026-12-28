/**
 * Browser side of the TikTok integration. Fully separated from the game engine:
 *  - opens an SSE stream to /api/tiktok/stream (auto-reconnect)
 *  - the server is authoritative: a full `snapshot` rebuilds the queue on connect,
 *    then incremental join / update / gift / like events keep it in sync
 *  - exposes connect() / disconnect() plus admin + test-simulation calls
 * It only emits normalized events; the game never imports anything TikTok specific.
 */
import type { AdminSettings, GiftOverlay, LiveState, LiveViewer, PriorityTier, QueueSnapshot } from "./liveTypes";

export interface ClientHandlers {
  onJoin(v: LiveViewer): void;
  onUpdate(v: LiveViewer): void;
  onServedReplay(v: LiveViewer): void;
  onSnapshot(s: QueueSnapshot): void;
  onReset(info: { resetSeq: number; epoch: number; cleared: number }): void;
  onGift(g: GiftOverlay): void;
  onLike(info: { key: string; likes: number; tier: PriorityTier; threshold: number }): void;
  onState(s: LiveState): void;
  onStream(online: boolean): void;
}

export interface ResetInfo {
  resetSeq: number;
  epoch: number;
  cleared: number;
}

export class TikTokClient {
  private es: EventSource | null = null;
  private lastSeq = 0;
  private sessionId: string | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  streamOnline = false;

  constructor(private h: ClientHandlers) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.open();
  }

  stop() {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.es?.close();
    this.es = null;
  }

  private open() {
    if (this.stopped) return;
    this.es?.close();
    const es = new EventSource(`/api/tiktok/stream?since=${this.lastSeq}&session=${encodeURIComponent(this.sessionId ?? "")}`);
    this.es = es;
    es.onopen = () => {
      this.streamOnline = true;
      this.h.onStream(true);
    };
    es.addEventListener("status", (e) => {
      const s = JSON.parse((e as MessageEvent).data) as LiveState;
      if (s.sessionId && s.sessionId !== this.sessionId) {
        if (this.sessionId) {
          this.lastSeq = 0;
          this.h.onReset({ resetSeq: s.resetSeq, epoch: s.epoch, cleared: -1 });
        }
        this.sessionId = s.sessionId;
      }
      this.h.onState(s);
    });
    es.addEventListener("diag", (e) => this.h.onState(JSON.parse((e as MessageEvent).data) as LiveState));
    es.addEventListener("snapshot", (e) => {
      const snap = JSON.parse((e as MessageEvent).data) as QueueSnapshot;
      if (snap.sessionId) this.sessionId = snap.sessionId;
      this.lastSeq = Math.max(this.lastSeq, snap.seq);
      this.h.onSnapshot(snap);
    });
    es.addEventListener("synced", (e) => {
      const s = JSON.parse((e as MessageEvent).data) as { sessionId: string | null; seq: number };
      this.lastSeq = Math.max(this.lastSeq, s.seq);
    });
    es.addEventListener("reset", (e) => {
      const info = JSON.parse((e as MessageEvent).data) as ResetInfo & { sessionId?: string | null };
      this.lastSeq = Math.max(this.lastSeq, info.resetSeq);
      if (info.sessionId) this.sessionId = info.sessionId;
      this.h.onReset(info);
    });
    es.addEventListener("join", (e) => {
      const v = JSON.parse((e as MessageEvent).data) as LiveViewer;
      if (v.seq <= this.lastSeq && v.seq !== 0) {
        // still apply: a snapshot may have advanced the cursor past this join
      }
      this.lastSeq = Math.max(this.lastSeq, v.seq);
      if (v.served) this.h.onServedReplay(v);
      else this.h.onJoin(v);
    });
    es.addEventListener("update", (e) => this.h.onUpdate(JSON.parse((e as MessageEvent).data) as LiveViewer));
    es.addEventListener("gift", (e) => this.h.onGift(JSON.parse((e as MessageEvent).data) as GiftOverlay));
    es.addEventListener("like", (e) => this.h.onLike(JSON.parse((e as MessageEvent).data) as { key: string; likes: number; tier: PriorityTier; threshold: number }));
    es.onerror = () => {
      this.streamOnline = false;
      this.h.onStream(false);
      es.close();
      if (this.es === es) this.es = null;
      if (this.stopped) return;
      if (this.retry) clearTimeout(this.retry);
      this.retry = setTimeout(() => this.open(), 2000); // re-open and take a fresh snapshot
    };
  }

  async connect(username: string, apiKey?: string): Promise<{ ok: boolean; error?: string; state?: LiveState }> {
    try {
      const r = await fetch("/api/tiktok/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, apiKey: apiKey || undefined }),
      });
      const j = await r.json();
      if (j.state) this.h.onState(j.state);
      return j;
    } catch (e) {
      return { ok: false, error: `Could not reach the game server: ${(e as Error).message}` };
    }
  }

  async disconnect(): Promise<{ ok: boolean; error?: string; state?: LiveState }> {
    try {
      const r = await fetch("/api/tiktok/disconnect", { method: "POST" });
      const j = await r.json();
      if (j.state) this.h.onState(j.state);
      return j;
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** Admin control (reset / pause / resume / settings). */
  async admin(
    action: "reset" | "pause" | "resume" | "settings",
    settings?: Partial<AdminSettings>,
  ): Promise<{ ok: boolean; error?: string; state?: LiveState; settings?: AdminSettings }> {
    try {
      const r = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, settings }),
      });
      return await r.json();
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** Test mode: simulate JOIN / LIKE / GIFT without a real LIVE stream. */
  async simulate(
    kind: "join" | "like" | "gift",
    opts: { count?: number; target?: string; name?: string; diamonds?: number; repeatCount?: number; comboCount?: number; streakable?: boolean; icon?: string } = {},
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const r = await fetch("/api/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, ...opts }),
      });
      return await r.json();
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}
