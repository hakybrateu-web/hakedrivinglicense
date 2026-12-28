/**
 * TikTok LIVE integration (server side).
 *
 * Owns exactly one TikTokLiveConnection at a time and is the single source of truth for:
 *  - real `member` (JOIN) events  → the waiting queue (chat-to-join is an optional, OFF by default)
 *  - real `like` events          → cumulative like totals + one configurable priority boost
 *  - real `gift` events          → streak-safe gift overlay + configurable gift→reward rules
 *  - the priority queue order    → gift VIP > like priority > regular FIFO (fair, stable)
 *  - admin controls              → reset / pause / resume / settings
 *
 * The game engine never talks to TikTok directly – it only consumes the normalized events
 * produced here (see /api/tiktok/stream) and mirrors the queue from `snapshot` payloads so the
 * server and the browser always agree.
 */
import { db } from "@/db";
import { viewers as viewersTable } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { SUPERCARS } from "@/game/vehicles";
import {
  DEFAULT_SETTINGS,
  type AdminSettings,
  type Diagnostics,
  type GiftOverlay,
  type GiftTier,
  type LiveSource,
  type LiveState,
  type LiveViewer,
  type PriorityTier,
  type QueueSnapshot,
} from "@/game/liveTypes";

export type ConnStatus = "idle" | "connecting" | "connected" | "reconnecting" | "error" | "disconnected";

export type SseMessage = { event: string; data: unknown };
type Subscriber = (m: SseMessage) => void;

const MAX_RECONNECT = 12;
const MAX_VIEWERS = 50000;
const MAX_GIFT_SEEN = 4000;

export interface Identity {
  key: string;
  userId: string;
  uniqueId: string;
  secUid: string;
  nickname: string;
  avatarUrl: string | null;
}

class TikTokManager {
  status: ConnStatus = "idle";
  username: string | null = null;
  sessionId: string | null = null;
  message = "Not connected";
  seq = 0;
  resetSeq = 0;
  epoch = 0;
  /** all known viewers this session (waiting + served) */
  byKey = new Map<string, LiveViewer>();
  /** uniqueId / secUid aliases → primary key */
  aliases = new Map<string, string>();
  /** waiting queue, ordered by priority then arrival (primary source of truth) */
  queue: string[] = [];
  servedKeys = new Set<string>();
  /** keys cleared by a queue reset – buffered/replayed JOINs for them are ignored */
  resetSuppressed = new Set<string>();
  servedCount = 0;
  totalJoins = 0;
  paused = false;
  settings: AdminSettings = { ...DEFAULT_SETTINGS };
  diag: Diagnostics = TikTokManager.freshDiag();
  subscribers = new Set<Subscriber>();
  private lastDiagEmitAt = 0;
  private giftSeen = new Set<string>();
  private giftSeq = 0;
  private streaks = new Map<string, { repeatCount: number; comboCount: number }>();
  private recentSupercars: string[] = [];
  private testUserSeq = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  conn: any = null;
  userStopped = false;
  reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  attemptToken = 0;
  apiKeyOverride: string | null = null;

  static freshDiag(): Diagnostics {
    return {
      memberEventsReceived: 0,
      chatEventsReceived: 0,
      joinsAccepted: 0,
      joinsFromChat: 0,
      duplicatesIgnored: 0,
      missingIdentity: 0,
      missingPicture: 0,
      lastEventAt: null,
      lastJoinAt: null,
      lastError: null,
      reconnectAttempts: 0,
      roomId: null,
      viewerCountReported: null,
      likeEventsReceived: 0,
      giftEventsReceived: 0,
      giftsRewarded: 0,
      supercarsAwarded: 0,
      likeBoostsGranted: 0,
      priorityUpgrades: 0,
      resets: 0,
      replaySuppressed: 0,
    };
  }

  /* ---------------------------------------------------------------- state */
  publicState(): LiveState {
    return {
      status: this.status,
      username: this.username,
      sessionId: this.sessionId,
      message: this.message,
      totalJoins: this.totalJoins,
      waiting: this.queue.length,
      served: this.servedCount,
      diagnostics: { ...this.diag },
      hasEulerKey: !!(this.apiKeyOverride || process.env.TIKTOK_EULER_API_KEY || process.env.EULER_API_KEY),
      settings: { ...this.settings },
      paused: this.paused,
      resetSeq: this.resetSeq,
      epoch: this.epoch,
    };
  }

  /** Full queue snapshot – the browser rebuilds its queue from this so both sides agree. */
  snapshot(): QueueSnapshot {
    const waiting = this.queue.map((k) => this.byKey.get(k)).filter((v): v is LiveViewer => !!v);
    return {
      sessionId: this.sessionId,
      seq: this.seq,
      resetSeq: this.resetSeq,
      epoch: this.epoch,
      waiting,
      served: this.servedCount,
      settings: { ...this.settings },
      paused: this.paused,
    };
  }

  subscribe(fn: Subscriber) {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }

  emit(event: string, data: unknown) {
    for (const s of this.subscribers) {
      try {
        s({ event, data });
      } catch {
        /* a dead subscriber must never break the others */
      }
    }
  }

  setStatus(status: ConnStatus, message: string) {
    this.status = status;
    this.message = message;
    this.emit("status", this.publicState());
  }

  emitSnapshot() {
    this.emit("snapshot", this.snapshot());
  }

  /* -------------------------------------------------------------- ordering */
  /** gift VIP (0) > like priority (1) > regular (2); within a tier: earliest qualification, then arrival. */
  private sortQueue() {
    const byKey = this.byKey;
    this.queue.sort((a, b) => {
      const va = byKey.get(a);
      const vb = byKey.get(b);
      if (!va) return 1;
      if (!vb) return -1;
      if (va.tier !== vb.tier) return va.tier - vb.tier;
      const qa = va.qualifiedAt || va.joinedAt;
      const qb = vb.qualifiedAt || vb.joinedAt;
      if (qa !== qb) return qa - qb;
      return va.seq - vb.seq;
    });
  }

  /** Upgrade to a better tier. Returns true when the tier actually changed. */
  private setTier(v: LiveViewer, tier: PriorityTier): boolean {
    if (tier < v.tier) {
      v.tier = tier;
      v.qualifiedAt = Date.now();
      this.diag.priorityUpgrades += 1;
      return true;
    }
    return false;
  }

  /* ------------------------------------------------------------- connection */
  /** Start (or resume) a LIVE session for the given streamer. */
  async connect(rawUsername: string, apiKey?: string) {
    const username = rawUsername
      .trim()
      .replace(/^https?:\/\/(www\.)?tiktok\.com\/@/, "")
      .replace(/^@/, "")
      .replace(/\/live.*$/, "");
    if (!/^[A-Za-z0-9._]{2,40}$/.test(username)) {
      throw new Error("Invalid TikTok username. Use the @name of the account that is LIVE.");
    }
    await this.teardown();
    this.userStopped = false;
    if (apiKey && apiKey.trim()) this.apiKeyOverride = apiKey.trim();

    // Same streamer => keep the queue + dedupe set (reconnect keeps the game state consistent).
    const sameStreamer = this.username === username && !!this.sessionId;
    if (!sameStreamer) {
      this.sessionId = `${username}-${Date.now().toString(36)}`;
      this.seq = 0;
      this.resetSeq = 0;
      this.epoch += 1;
      this.byKey = new Map();
      this.aliases = new Map();
      this.queue = [];
      this.servedKeys = new Set();
      this.resetSuppressed = new Set();
      this.servedCount = 0;
      this.totalJoins = 0;
      this.paused = false;
      this.diag = TikTokManager.freshDiag();
      this.emit("reset", { sessionId: this.sessionId, resetSeq: 0, epoch: this.epoch, cleared: 0 });
    }
    this.username = username;
    this.diag.reconnectAttempts = 0;
    return this.attempt(false);
  }

  private async attempt(isReconnect: boolean) {
    const token = ++this.attemptToken;
    this.setStatus(
      isReconnect ? "reconnecting" : "connecting",
      isReconnect ? `Reconnecting to @${this.username}…` : `Connecting to @${this.username}…`,
    );
    try {
      const lib = await import("tiktok-live-connector");
      const { TikTokLiveConnection, WebcastEvent, ControlEvent } = lib;
      const apiKey = this.apiKeyOverride || process.env.TIKTOK_EULER_API_KEY || process.env.EULER_API_KEY || undefined;
      const options: Record<string, unknown> = { processInitialData: true, fetchRoomInfoOnConnect: true };
      if (apiKey) options.apiKey = apiKey;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const conn: any = new TikTokLiveConnection(this.username as string, options as never);
      this.conn = conn;

      conn.on(WebcastEvent.MEMBER, (data: unknown) => this.onMember(data));
      // Optional chat→join fallback. OFF by default: only real JOIN events queue people.
      conn.on(WebcastEvent.CHAT, (data: unknown) => this.onChat(data));
      conn.on(WebcastEvent.LIKE, (data: unknown) => this.onLike(data));
      conn.on(WebcastEvent.GIFT, (data: unknown) => this.onGift(data));
      conn.on(WebcastEvent.ROOM_USER, (data: { viewerCount?: number; totalUser?: string; total?: string }) => {
        const raw = data?.viewerCount ?? data?.totalUser ?? data?.total;
        const n = typeof raw === "number" ? raw : parseInt(String(raw ?? ""), 10);
        if (Number.isFinite(n)) this.diag.viewerCountReported = n;
      });
      conn.on(ControlEvent.ERROR, (err: unknown) => {
        this.diag.lastError = errText(err);
        this.emit("diag", this.publicState());
      });
      conn.on(ControlEvent.DISCONNECTED, () => {
        if (this.conn !== conn) return;
        this.conn = null;
        if (this.userStopped) return;
        this.scheduleReconnect("Connection to TikTok LIVE dropped");
      });

      const state = await conn.connect();
      if (token !== this.attemptToken || this.userStopped) {
        try {
          await conn.disconnect();
        } catch {
          /* ignore */
        }
        return this.publicState();
      }
      this.diag.roomId = (state as { roomId?: string } | undefined)?.roomId ?? null;
      this.diag.reconnectAttempts = 0;
      this.diag.lastError = null;
      this.setStatus("connected", `Connected to @${this.username} LIVE – waiting for JOIN events`);
      this.emitSnapshot();
      return this.publicState();
    } catch (err) {
      if (token !== this.attemptToken || this.userStopped) return this.publicState();
      const text = friendlyError(err);
      this.diag.lastError = text;
      this.conn = null;
      if (isReconnect) {
        this.scheduleReconnect(text);
        return this.publicState();
      }
      this.setStatus("error", text);
      throw new Error(text);
    }
  }

  private scheduleReconnect(reason: string) {
    if (this.userStopped) return;
    if (this.diag.reconnectAttempts >= MAX_RECONNECT) {
      this.setStatus("error", `${reason}. Gave up after ${MAX_RECONNECT} reconnect attempts – press CONNECT to retry (queue is preserved).`);
      return;
    }
    this.diag.reconnectAttempts += 1;
    const delay = Math.min(30000, 2000 * 2 ** Math.min(this.diag.reconnectAttempts - 1, 4));
    this.setStatus("reconnecting", `${reason}. Reconnect ${this.diag.reconnectAttempts}/${MAX_RECONNECT} in ${Math.round(delay / 1000)}s…`);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.userStopped) return;
      void this.attempt(true);
    }, delay);
  }

  private async teardown() {
    this.attemptToken++;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const c = this.conn;
    this.conn = null;
    if (c) {
      try {
        c.removeAllListeners?.();
      } catch {
        /* ignore */
      }
      try {
        await c.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  async disconnect() {
    this.userStopped = true;
    await this.teardown();
    this.setStatus("disconnected", "Disconnected. The waiting queue is kept until you connect to a different streamer.");
    this.emitSnapshot();
    return this.publicState();
  }

  /* ------------------------------------------------------------- ingestion */
  private onMember(data: unknown) {
    this.diag.memberEventsReceived += 1;
    this.diag.lastEventAt = Date.now();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;
    this.resolveAndQueue(d?.user, d?.userId, false, "live");
  }

  /** Optional fallback join signal (admin setting, OFF by default). */
  private onChat(data: unknown) {
    this.diag.chatEventsReceived += 1;
    this.diag.lastEventAt = Date.now();
    if (!this.settings.chatToJoinEnabled) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;
    this.resolveAndQueue(d?.user, d?.userId, true, "live");
  }

  private onLike(data: unknown) {
    this.diag.likeEventsReceived += 1;
    this.diag.lastEventAt = Date.now();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;
    this.ingestLike(d?.user, d?.likeCount, d?.totalLikeCount);
  }

  private onGift(data: unknown) {
    this.diag.giftEventsReceived += 1;
    this.diag.lastEventAt = Date.now();
    this.ingestGift(data);
  }

  /** Validate + dedupe + enqueue one viewer from a TikTok user object. */
  private resolveAndQueue(user: unknown, topUserId: unknown, viaChat: boolean, source: LiveSource): LiveViewer | null {
    const id = identityOf(user, topUserId);
    if (!id) {
      this.diag.missingIdentity += 1;
      this.emitDiagThrottled();
      return null;
    }
    if (this.username && id.uniqueId && id.uniqueId.toLowerCase() === this.username.toLowerCase()) return null;
    const existing = this.findByKey(id);
    if (existing) {
      this.diag.duplicatesIgnored += 1;
      this.emitDiagThrottled();
      return existing;
    }
    if (this.servedKeys.has(id.key) || this.resetSuppressed.has(id.key)) {
      this.diag.replaySuppressed += 1;
      this.emitDiagThrottled();
      return null;
    }
    if (this.byKey.size >= MAX_VIEWERS) return null;
    const v = this.makeViewer(id, source);
    this.register(v);
    this.queue.push(v.key);
    this.sortQueue();
    this.diag.joinsAccepted += 1;
    if (viaChat) this.diag.joinsFromChat += 1;
    this.diag.lastJoinAt = v.joinedAt;
    this.lastDiagEmitAt = Date.now();
    this.emit("join", v);
    this.emit("diag", this.publicState());
    void this.persistViewer(v);
    return v;
  }

  /**
   * Resolve a user for a gift / like. Unknown but engaged viewers are queued with a real
   * identity (they are clearly in the room); served viewers are never re-queued.
   */
  private resolveForEngagement(user: unknown, topUserId: unknown, source: LiveSource): LiveViewer | null {
    const id = identityOf(user, topUserId);
    if (!id) {
      this.diag.missingIdentity += 1;
      this.emitDiagThrottled();
      return null;
    }
    if (this.username && id.uniqueId && id.uniqueId.toLowerCase() === this.username.toLowerCase()) return null;
    const existing = this.findByKey(id);
    if (existing) {
      // a suppressed viewer who actively gifts / likes is clearly still here → take them back
      if (this.resetSuppressed.delete(existing.key)) {
        this.queue.push(existing.key);
        this.sortQueue();
        this.emit("join", existing);
      }
      return existing;
    }
    if (this.servedKeys.has(id.key)) return this.byKey.get(id.key) ?? null;
    if (this.resetSuppressed.has(id.key)) {
      this.diag.replaySuppressed += 1;
      return null;
    }
    if (this.byKey.size >= MAX_VIEWERS) return null;
    const v = this.makeViewer(id, source);
    this.register(v);
    this.queue.push(v.key);
    this.sortQueue();
    this.diag.joinsAccepted += 1;
    this.diag.lastJoinAt = v.joinedAt;
    this.emit("join", v);
    void this.persistViewer(v);
    return v;
  }

  private register(v: LiveViewer) {
    this.byKey.set(v.key, v);
    if (v.uniqueId) this.aliases.set(`u:${v.uniqueId}`, v.key);
    if (v.secUid) this.aliases.set(`s:${v.secUid}`, v.key);
  }

  private findByKey(id: Identity): LiveViewer | undefined {
    const direct = this.byKey.get(id.key);
    if (direct) return direct;
    if (id.uniqueId) {
      const k = this.aliases.get(`u:${id.uniqueId}`);
      if (k && this.byKey.has(k)) return this.byKey.get(k);
    }
    if (id.secUid) {
      const k = this.aliases.get(`s:${id.secUid}`);
      if (k && this.byKey.has(k)) return this.byKey.get(k);
    }
    return undefined;
  }

  private makeViewer(id: Identity, source: LiveSource): LiveViewer {
    const now = Date.now();
    return {
      seq: ++this.seq,
      key: id.key,
      userId: id.userId,
      uniqueId: id.uniqueId,
      nickname: id.nickname,
      avatarUrl: id.avatarUrl,
      served: false,
      joinedAt: now,
      source,
      secUid: id.secUid || undefined,
      tier: 2,
      qualifiedAt: now,
      likes: 0,
      likeEvents: 0,
      likeBoosted: false,
      giftEvents: 0,
      giftDiamonds: 0,
      giftComboBest: 0,
      badges: [],
      supercarId: null,
      supercarName: null,
      supercarCount: 0,
    };
  }

  /* ----------------------------------------------------------------- likes */
  private ingestLike(user: unknown, likeCount: unknown, totalLikeCount: unknown) {
    const v = this.resolveForEngagement(user, undefined, "live");
    if (!v || v.served) return;
    v.likeEvents += 1;
    const inc = Math.max(0, intOr(likeCount, 0));
    const total = Number(totalLikeCount);
    if (Number.isFinite(total) && total >= 0) v.likes = Math.max(v.likes, Math.floor(total));
    else v.likes += inc;
    if (this.settings.likeEnabled && !v.likeBoosted && v.likes >= this.settings.likeThreshold) {
      v.likeBoosted = true;
      if (v.tier > 1) this.setTier(v, 1);
      if (!v.badges.includes("like")) v.badges.push("like");
      if (!this.queue.includes(v.key)) this.queue.push(v.key);
      this.sortQueue();
      this.diag.likeBoostsGranted += 1;
      this.emit("like", { key: v.key, likes: v.likes, tier: v.tier, threshold: this.settings.likeThreshold });
      this.emit("update", v);
      this.emitSnapshot();
      this.emitDiagThrottled();
      return;
    }
    this.emit("update", v);
    this.emitDiagThrottled();
  }

  /* ----------------------------------------------------------------- gifts */
  private ingestGift(data: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;
    const gift = d?.giftDetails ?? d?.gift ?? null;
    const user = d?.user ?? d?.fromUser ?? null;
    const logId = String(d?.logId ?? "").trim();
    const giftId = String(d?.giftId ?? gift?.id ?? "").trim();
    const repeatCount = Math.max(1, intOr(d?.repeatCount, 1));
    const comboCount = Math.max(0, intOr(d?.comboCount, 0));
    const repeatEnd = intOr(d?.repeatEnd, 1);
    const giftType = intOr(gift?.giftType, 0);
    const diamonds = Math.max(0, intOr(gift?.diamondCount, 0));
    const name = String(gift?.giftName ?? d?.giftName ?? "Gift").trim() || "Gift";
    const icon = pickGiftIcon(gift, d);
    const streakable = giftType === 1 || !!gift?.combo;
    const final = !streakable || repeatEnd === 1;
    const eventKey = logId || `${giftId}:${d?.groupId ?? ""}:${repeatCount}`;
    if (this.giftSeen.has(eventKey)) return; // the same streak update must never award twice
    this.giftSeen.add(eventKey);
    if (this.giftSeen.size > MAX_GIFT_SEEN) {
      const first = this.giftSeen.values().next().value;
      if (first) this.giftSeen.delete(first);
    }

    const id = identityOf(user, d?.userId ?? d?.user?.userId);
    if (!id) {
      this.diag.missingIdentity += 1;
      this.emitDiagThrottled();
      return;
    }
    if (this.username && id.uniqueId && id.uniqueId.toLowerCase() === this.username.toLowerCase()) return;

    // latest streak totals (events can arrive slightly out of order)
    const prev = this.streaks.get(id.key);
    const effRepeat = Math.max(repeatCount, prev?.repeatCount ?? 1);
    const effCombo = Math.max(comboCount, prev?.comboCount ?? 0);
    if (streakable) this.streaks.set(id.key, { repeatCount: effRepeat, comboCount: effCombo });
    else this.streaks.delete(id.key);

    const totalDiamonds = diamonds * effRepeat;
    const tier = this.classifyGift(totalDiamonds, name);

    const overlay: GiftOverlay = {
      id: ++this.giftSeq,
      key: id.key,
      userId: id.userId,
      uniqueId: id.uniqueId,
      nickname: id.nickname,
      avatarUrl: id.avatarUrl,
      giftId,
      giftName: name,
      giftIcon: icon,
      diamonds: totalDiamonds,
      repeatCount: effRepeat,
      comboCount: effCombo,
      tier,
      streakable,
      final,
      at: Date.now(),
    };

    // Reward is applied once, on the final streak event (or immediately for non-streak gifts).
    if (final) {
      const v = this.resolveForEngagement(user, d?.userId ?? d?.user?.userId, "live");
      if (v && !v.served) {
        v.giftEvents += 1;
        v.giftDiamonds += totalDiamonds;
        v.giftComboBest = Math.max(v.giftComboBest, effCombo);
        let supercar: { id: string; name: string } | null = null;
        if (this.settings.giftEnabled) {
          if (v.tier > 0) this.setTier(v, 0);
          if (!v.badges.includes("gift")) v.badges.push("gift");
          this.diag.giftsRewarded += 1;
          const isRose = this.matchesName(name, this.settings.roseNames);
          const isFiveRose = isRose && (effRepeat >= 5 || effCombo >= 5 || totalDiamonds >= 5);
          const wantsSupercar = isFiveRose || totalDiamonds >= this.settings.supercarMin || this.matchesName(name, this.settings.supercarGiftNames);
          if (wantsSupercar && (v.supercarCount ?? 0) < this.settings.maxSupercarsPerViewer) {
            supercar = this.assignSupercar(v);
          }
          // Ensure they are actually in the waiting queue so they immediately jump to the front.
          if (!this.queue.includes(v.key)) {
            this.queue.push(v.key);
          }
          this.sortQueue();
        }
        if (supercar) {
          overlay.supercarId = supercar.id;
          overlay.supercarName = supercar.name;
        }
        this.emit("update", v);
        this.emitSnapshot();
      }
    }
    this.lastGiftOverlay = overlay;
    this.emit("gift", overlay);
    this.emitDiagThrottled();
  }

  private classifyGift(totalDiamonds: number, name: string): GiftTier {
    if (this.matchesName(name, this.settings.supercarGiftNames)) return "premium";
    if (totalDiamonds >= this.settings.mediumMax) return "premium";
    if (totalDiamonds >= this.settings.smallMax) return "medium";
    return "small";
  }

  private matchesName(name: string, list: string[]): boolean {
    const n = name.trim().toLowerCase();
    if (!n) return false;
    return list.some((x) => x && n.includes(x.toLowerCase()));
  }

  private assignSupercar(v: LiveViewer): { id: string; name: string } | null {
    if (!SUPERCARS.length) return null;
    const pool = SUPERCARS.filter((c) => !this.recentSupercars.includes(c.id));
    const list = pool.length ? pool : SUPERCARS;
    const car = list[Math.floor(Math.random() * list.length)];
    v.supercarId = car.id;
    v.supercarName = car.name;
    v.supercarCount = (v.supercarCount ?? 0) + 1;
    if (!v.badges.includes("supercar")) v.badges.push("supercar");
    this.recentSupercars.push(car.id);
    if (this.recentSupercars.length > 3) this.recentSupercars.shift();
    this.diag.supercarsAwarded += 1;
    return { id: car.id, name: car.name };
  }

  /* --------------------------------------------------------------- serving */
  /** The game started serving this viewer – remove them from the waiting queue immediately. */
  markServing(key: string) {
    const i = this.queue.indexOf(key);
    if (i >= 0) this.queue.splice(i, 1);
    this.emitSnapshot();
  }

  markServed(key: string) {
    const v = this.byKey.get(key);
    if (!v || v.served) return;
    v.served = true;
    this.servedKeys.add(key);
    this.servedCount += 1;
    const i = this.queue.indexOf(key);
    if (i >= 0) this.queue.splice(i, 1);
    void (async () => {
      try {
        await db
          .update(viewersTable)
          .set({ status: "served" })
          .where(and(eq(viewersTable.sessionId, this.sessionId as string), eq(viewersTable.userKey, key)));
      } catch {
        /* ignore */
      }
    })();
    this.emitSnapshot();
    this.emit("status", this.publicState());
  }

  /* ---------------------------------------------------------------- admin */
  /** Reset the waiting queue. The viewer being served, license history and the TikTok connection are untouched. */
  resetQueue() {
    const cleared = this.queue.splice(0, this.queue.length);
    for (const k of cleared) {
      if (this.byKey.has(k)) this.resetSuppressed.add(k);
    }
    this.resetSeq = this.seq;
    this.epoch += 1;
    this.diag.resets += 1;
    this.sortQueue();
    this.emit("reset", {
      sessionId: this.sessionId,
      resetSeq: this.resetSeq,
      epoch: this.epoch,
      cleared: cleared.length,
    });
    this.emitSnapshot();
    this.setStatus(this.status, this.message);
  }

  setPaused(paused: boolean) {
    this.paused = !!paused;
    this.emitSnapshot();
    this.emit("status", this.publicState());
  }

  updateSettings(patch: Partial<AdminSettings>): AdminSettings {
    const s = { ...this.settings };
    if (typeof patch.giftEnabled === "boolean") s.giftEnabled = patch.giftEnabled;
    if (typeof patch.likeEnabled === "boolean") s.likeEnabled = patch.likeEnabled;
    if (typeof patch.chatToJoinEnabled === "boolean") s.chatToJoinEnabled = patch.chatToJoinEnabled;
    if (typeof patch.likeThreshold === "number") s.likeThreshold = clampInt(patch.likeThreshold, 1, 1_000_000);
    if (typeof patch.smallMax === "number") s.smallMax = clampInt(patch.smallMax, 1, 1_000_000_000);
    if (typeof patch.mediumMax === "number") s.mediumMax = clampInt(Math.max(patch.mediumMax, s.smallMax + 1), 2, 1_000_000_000);
    if (typeof patch.supercarMin === "number") s.supercarMin = clampInt(patch.supercarMin, 1, 1_000_000_000);
    if (typeof patch.maxSupercarsPerViewer === "number") s.maxSupercarsPerViewer = clampInt(patch.maxSupercarsPerViewer, 0, 50);
    if (Array.isArray(patch.roseNames)) s.roseNames = patch.roseNames.filter((x) => typeof x === "string").map((x) => x.toLowerCase());
    if (Array.isArray(patch.supercarGiftNames)) s.supercarGiftNames = patch.supercarGiftNames.filter((x) => typeof x === "string").map((x) => x.toLowerCase());
    this.settings = s;
    this.emitSnapshot();
    this.emit("status", this.publicState());
    return { ...s };
  }

  /* ------------------------------------------------------------ simulation */
  /** Create a synthetic viewer through the exact same pipeline as a real JOIN event. */
  simulateJoin(count = 1, nickname?: string): LiveViewer[] {
    const out: LiveViewer[] = [];
    for (let i = 0; i < count; i++) {
      const n = ++this.testUserSeq;
      const nick = nickname?.trim() || TEST_NAMES[(n - 1) % TEST_NAMES.length] + " " + TEST_LAST[(n * 7) % TEST_LAST.length];
      const uid = `test_${n}_${nick.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
      const v = this.resolveAndQueue(
        { uniqueId: uid, userId: uid, nickname: nick, secUid: uid, profilePictureUrl: null, profilePictureUrls: [] },
        uid,
        false,
        "test",
      );
      if (v) {
        v.avatarUrl = `demo:${nick}`;
        v.test = true;
        out.push(v);
      }
    }
    this.emitSnapshot();
    return out;
  }

  /** Simulate a LIKE event for a waiting viewer (or a fresh test viewer). */
  simulateLike(target?: string, count = 1): LiveViewer | null {
    const v = this.pickTestTarget(target);
    if (!v) return null;
    this.ingestLike(
      { uniqueId: v.uniqueId, userId: v.userId, nickname: v.nickname, secUid: v.uniqueId, profilePictureUrl: null, profilePictureUrls: [] },
      count,
      v.likes + count,
    );
    this.emitSnapshot();
    return v;
  }

  /** Simulate a GIFT event (with optional streak) through the exact same pipeline as a real gift. */
  simulateGift(target: string | undefined, opts: { name?: string; diamonds?: number; repeatCount?: number; comboCount?: number; streakable?: boolean; icon?: string } = {}): GiftOverlay | null {
    let v = this.pickTestTarget(target);
    if (!v) {
      v = this.simulateJoin(1, opts.name ? undefined : undefined)[0];
      if (!v) return null;
    }
    const diamonds = Math.max(1, opts.diamonds ?? 1);
    const repeat = Math.max(1, opts.repeatCount ?? 1);
    const combo = Math.max(0, opts.comboCount ?? repeat);
    const name = opts.name?.trim() || (diamonds >= this.settings.supercarMin ? "Genesis Chariot" : diamonds >= this.settings.mediumMax ? "Diamond Crown" : diamonds >= this.settings.smallMax ? "Lucky Gem" : "Rose");
    const payload = {
      logId: `test-${++this.giftSeq}-${Date.now()}`,
      giftId: 987654,
      groupId: `test-group-${v.key}`,
      user: { uniqueId: v.uniqueId, userId: v.userId, nickname: v.nickname, secUid: v.uniqueId, profilePictureUrl: null, profilePictureUrls: [] },
      giftDetails: {
        giftName: name,
        diamondCount: diamonds,
        giftType: opts.streakable || repeat > 1 ? 1 : 0,
        combo: opts.streakable || repeat > 1,
        icon: { url: [opts.icon ?? "/assets/gifts/gift_gem.png"] },
      },
      repeatCount: repeat,
      repeatEnd: 1,
      comboCount: combo,
    };
    // Run through the real handler, then surface the overlay we emitted.
    const before = this.giftSeq;
    this.ingestGift(payload);
    this.emitSnapshot();
    void before;
    // The overlay is emitted synchronously inside ingestGift; re-derive the last one for the API response.
    return this.lastGiftOverlay;
  }

  private lastGiftOverlay: GiftOverlay | null = null;

  private pickTestTarget(target?: string): LiveViewer | null {
    if (target) {
      const v = this.byKey.get(target) ?? this.findByKey({ key: "", userId: "", uniqueId: target, secUid: "", nickname: "", avatarUrl: null });
      if (v) return v;
    }
    const waiting = this.queue.map((k) => this.byKey.get(k)).filter((v): v is LiveViewer => !!v);
    if (waiting.length) return waiting[Math.floor(Math.random() * waiting.length)];
    const any = [...this.byKey.values()].filter((v) => !v.served);
    if (any.length) return any[Math.floor(Math.random() * any.length)];
    return null;
  }

  /* ----------------------------------------------------------- persistence */
  private async persistViewer(v: LiveViewer) {
    try {
      await db
        .insert(viewersTable)
        .values({
          sessionId: this.sessionId as string,
          userKey: v.key,
          uniqueId: v.uniqueId,
          nickname: v.nickname,
          avatarUrl: v.avatarUrl,
          seq: v.seq,
        })
        .onConflictDoNothing();
    } catch {
      /* persistence is best effort – the in-memory queue stays authoritative */
    }
  }

  /** Emit a diag snapshot at most every 500ms (chat/like/gift duplicates can be very frequent). */
  private emitDiagThrottled() {
    const now = Date.now();
    if (now - this.lastDiagEmitAt < 500) return;
    this.lastDiagEmitAt = now;
    this.emit("diag", this.publicState());
  }

  /** Joins with seq > since, in original arrival order (used for diagnostics / legacy replay). */
  joinsSince(since: number) {
    return [...this.byKey.values()].filter((v) => v.seq > since).sort((a, b) => a.seq - b.seq);
  }

}

/* ------------------------------------------------------------------ helpers */
const TEST_NAMES = ["Turbo", "Lucky", "Pixel", "Cosmic", "Fuzzy", "Neon", "Captain", "Sneaky", "Mighty", "Happy", "Crazy", "Sunny"];
const TEST_LAST = ["Tina", "Max", "Panda", "Fox", "Waffle", "Racer", "Bean", "Tiger", "Muffin", "Otter", "Comet", "Pickle"];

function intOr(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}

function clampInt(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.floor(v)));
}

/** Extract a stable identity + real profile picture from a TikTok user object. */
function identityOf(user: unknown, topUserId: unknown): Identity | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const u = (user ?? {}) as any;
  const uniqueId = String(u?.uniqueId ?? u?.displayId ?? "").trim();
  const userId = String(u?.userId ?? u?.idStr ?? u?.id ?? topUserId ?? "").trim();
  const secUid = String(u?.secUid ?? "").trim();
  const nickname = String(u?.nickname ?? "").trim() || uniqueId || userId || "viewer";
  if (!uniqueId && !userId && !secUid) return null;
  const key = userId && userId !== "0" ? userId : uniqueId || secUid;
  return { key, userId, uniqueId: uniqueId || userId, secUid, nickname, avatarUrl: pickAvatar(u) };
}

function pickAvatar(user: unknown): string | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const u = user as any;
  const good = (x: unknown): x is string => typeof x === "string" && x.startsWith("http") && !/\.heic(\?|$)/i.test(x);
  if (good(u?.profilePictureUrl)) return u.profilePictureUrl;
  const flatList: unknown[] = Array.isArray(u?.profilePictureUrls) ? u.profilePictureUrls : [];
  const goodFlat = flatList.find(good);
  if (goodFlat) return goodFlat as string;
  const images = [
    u?.avatarLarge,
    u?.avatarMedium,
    u?.avatarThumb,
    u?.avatarJpg,
    u?.profilePictureLarge,
    u?.profilePictureMedium,
    u?.profilePicture,
  ];
  for (const img of images) {
    const urlList: unknown[] = Array.isArray(img?.urlList) ? img.urlList : Array.isArray(img?.url) ? img.url : [];
    const goodList = urlList.find(good);
    if (goodList) return goodList as string;
    if (good(img?.url)) return img.url;
  }
  return null;
}

function pickGiftIcon(gift: unknown, data: unknown): string | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = gift as any;
  const d = data as any;
  const good = (x: unknown): x is string => typeof x === "string" && x.startsWith("http");
  const images = [g?.icon, g?.giftImage, g?.previewImage, g?.giftLabelIcon, d?.giftImage, d?.icon];
  for (const img of images) {
    const urls: unknown[] = Array.isArray(img?.urlList) ? img.urlList : Array.isArray(img?.url) ? img.url : [];
    const hit = urls.find(good);
    if (hit) return hit as string;
    if (good(img?.url)) return img.url;
  }
  return null;
}

function errText(err: unknown): string {
  if (!err) return "Unknown error";
  if (typeof err === "string") return err;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = err as any;
  return String(e?.message ?? e?.exception?.message ?? JSON.stringify(e)).slice(0, 400);
}

function friendlyError(err: unknown): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = err as any;
  const name = String(e?.constructor?.name ?? e?.name ?? "");
  const msg = errText(err);
  if (/UserOffline/i.test(name) || /not live|offline/i.test(msg)) return `That user is not LIVE right now (${msg}).`;
  if (/RateLimit/i.test(name) || /rate.?limit|429/i.test(msg)) {
    return `Signing service rate limit reached. Set TIKTOK_EULER_API_KEY (Euler Stream API key) or wait a minute. (${msg})`;
  }
  if (/SignAPI|Sign/i.test(name) || /sign/i.test(msg)) {
    return `TikTok signing service error – an Euler Stream API key (TIKTOK_EULER_API_KEY) may be required. (${msg})`;
  }
  if (/ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ETIMEDOUT|fetch failed|network/i.test(msg)) {
    return `Network error – this server cannot reach TikTok / the signing service. (${msg})`;
  }
  return msg || name || "Unknown connection error";
}

const g = globalThis as unknown as { __tiktokManager?: TikTokManager };
export const tiktok: TikTokManager = g.__tiktokManager ?? (g.__tiktokManager = new TikTokManager());
