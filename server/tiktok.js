// ------------------------------------------------------------------
// tiktok.js - TikTok LIVE connection manager (backend only!)
//
// Wraps zerodytrash/TikTok-Live-Connector (v2, ESM):
//   - username based connection
//   - automatic re-connect with exponential backoff
//   - MEMBER / CHAT / LIKE / GIFT / ROOM_USER / STREAM_END events
//   - gift streak handling (repeatEnd) and extended gift info
//   - normalized internal events pushed into a bounded queue
//
// The browser NEVER talks to TikTok directly - it only receives
// sanitized game events through Socket.IO (see game.js).
// ------------------------------------------------------------------

import { EventEmitter } from 'node:events';
import { extractAvatarUrl } from './avatars.js';

function clipUser(data) {
  const u = data.user || data || {};
  return {
    userId: String(u.userId ?? u.user_id ?? u.uniqueId ?? u.unique_id ?? ''),
    uniqueId: String(u.uniqueId ?? u.unique_id ?? ''),
    nickname: String(u.nickname ?? u.display_name ?? u.uniqueId ?? ''),
    avatarUrl: extractAvatarUrl(u),
  };
}

export class TikTokManager extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.username = null;
    this.connection = null;
    this.state = 'idle'; // idle | connecting | connected | disconnected | error
    this.lastError = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = opts.maxReconnectAttempts ?? 6;
    this.stopped = true;
    this.viewerCount = 0;
    this.roomLikes = 0;
    this.diamondsTotal = 0;
    this._connector = null;
    this._reconnectTimer = null;
    this.stats = { member: 0, chat: 0, like: 0, gift: 0 };
  }

  get connectorModule() {
    return this._connector;
  }

  async loadConnector() {
    if (this._connector) return this._connector;
    this._connector = await import('tiktok-live-connector');
    if (process.env.API_KEY && this._connector.SignConfig) {
      try {
        this._connector.SignConfig.apiKey = process.env.API_KEY;
      } catch { /* ignore */ }
    }
    return this._connector;
  }

  /** Translate raw connector errors into operator-friendly guidance. */
  friendlyError(msg) {
    const m = String(msg || '');
    if (/UserOfflineError|not.*live|FetchIsLive/i.test(m)) {
      return 'Kanal trenutno NIJE LIVE. Čekam početak strima (proveravam na 15s) — pokreni LIVE pa sačekaj.';
    }
    if (/SignError|signature|euler|403|401|quota/i.test(m)) {
      return 'TikTok potpisivanje blokirano. Napravi BESPPLATAN API ključ na eulerstream.com i stavi ga u .env (API_KEY=...) pa restartuj.';
    }
    if (/ENOTFOUND|EAI_AGAIN|TLS|network|socket|ETIMEDOUT|ECONNREFUSED|fetchRoomId/i.test(m)) {
      return 'Server ne može da priđe TikTok servisima. Proveri internet na mašini gde radi server (DIJAGNOSTIKA dugme pokazuje šta je blokirano).';
    }
    if (/EnterRoomError|room id|Room ID/i.test(m)) {
      return 'Nije moguće ući u sobu strima. Proveri da je kanal zaista LIVE, pa pokušaj ponovo.';
    }
    return m;
  }

  /**
   * Connect to a username. Resolves with an accurate outcome:
   *   { ok: true, state: 'connected' }                       on success
   *   { ok: false, state, error, friendly }                  on failure
   */
  async connect(username) {
    const uniqueId = String(username || '').trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?tiktok\.com\/@?/i, '').split('/')[0].split('?')[0];
    if (!uniqueId) throw new Error('Unesi TikTok korisničko ime (bez @)');
    this.stopReconnect();
    this.username = uniqueId;
    this.stopped = false;
    this.reconnectAttempts = 0;
    this.lastError = null;
    await this._connect(true);
    if (this.state === 'connected') {
      return { ok: true, state: this.state };
    }
    return {
      ok: false,
      state: this.state,
      error: this.lastError || this.state,
      friendly: this.friendlyError(this.lastError),
    };
  }

  /**
   * Quick reachability probe for the services the connector needs.
   * Helps operators instantly see whether their server/VPS/network
   * can reach TikTok at all.
   */
  async diagnose() {
    const targets = [
      { name: 'tiktok.com', url: 'https://www.tiktok.com/' },
      { name: 'eulerstream.com (potpisivanje)', url: 'https://eulerstream.com/' },
      { name: 'webcast API', url: 'https://webcast.tiktok.com/webcast/room/info/' },
    ];
    const results = [];
    for (const t of targets) {
      const t0 = Date.now();
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        await fetch(t.url, { method: 'HEAD', signal: ctrl.signal });
        clearTimeout(timer);
        results.push({ name: t.name, ok: true, ms: Date.now() - t0 });
      } catch (err) {
        results.push({ name: t.name, ok: false, ms: Date.now() - t0, error: String(err?.cause?.code || err?.message || err).slice(0, 80) });
      }
    }
    return {
      ok: results.every((r) => r.ok),
      results,
      hint: results.every((r) => r.ok)
        ? 'Mreža je OK. Ako se konekcija i dalje ne uspeva, pogledaj poruku greške.'
        : 'Neki servisi nisu dostupni sa ovog servera. Na VPS/hostingu proveri firewall; lokalno proveri internet/VPN/antdns.',
    };
  }

  async _connect(first) {
    this.state = 'connecting';
    this.emitStatus(`Povezujem se na @${this.username}...`);
    try {
      const { TikTokLiveConnection, WebcastEvent, ControlEvent } = await this.loadConnector();

      const connection = new TikTokLiveConnection(this.username, {
        enableExtendedGiftInfo: true,
        processInitialData: true,
        fetchRoomInfoOnConnect: true,
      });
      this.connection = connection;

      connection.on(ControlEvent.CONNECTED, (state) => {
        this.state = 'connected';
        this.reconnectAttempts = 0;
        this.emitStatus(`Povezano na @${this.username} (sobа ${state?.roomId ?? '?'})`);
      });
      connection.on(ControlEvent.DISCONNECTED, ({ code, reason } = {}) => {
        this.state = 'disconnected';
        this.emitStatus(`Veza izgubljena (${code ?? ''} ${reason ?? ''})`);
        this.scheduleReconnect(`disconnected (${code})`);
      });
      connection.on(ControlEvent.ERROR, (err) => {
        // Sign/network hiccups - logged, reconnect logic drives recovery.
        this.lastError = err?.message || String(err);
      });
      connection.on(WebcastEvent.STREAM_END, () => {
        this.state = 'disconnected';
        this.emitStatus('LIVE strim je završen');
        this.emit('event', { kind: 'streamEnd', ts: Date.now(), sim: false });
      });

      connection.on(WebcastEvent.MEMBER, (data) => {
        this.stats.member++;
        this.emit('event', { kind: 'join', ts: Date.now(), sim: false, user: clipUser(data), raw: { action: data.action } });
      });
      connection.on(WebcastEvent.CHAT, (data) => {
        this.stats.chat++;
        this.emit('event', { kind: 'chat', ts: Date.now(), sim: false, user: clipUser(data), comment: String(data.comment ?? '') });
      });
      connection.on(WebcastEvent.LIKE, (data) => {
        this.stats.like++;
        this.roomLikes = typeof data.totalLikeCount === 'number' ? data.totalLikeCount : this.roomLikes;
        this.emit('event', {
          kind: 'like',
          ts: Date.now(),
          sim: false,
          user: clipUser(data),
          likeCount: Math.max(0, Number(data.likeCount ?? 1)),
          totalLikeCount: data.totalLikeCount,
        });
      });
      connection.on(WebcastEvent.GIFT, (data) => {
        this.stats.gift++;
        const gift = data.gift || {};
        const ext = data.extendedGiftInfo || {};
        const diamonds = Number(data.diamondCount ?? gift.diamond_count ?? ext.diamond_count ?? 0);
        this.diamondsTotal += diamonds * Math.max(1, Number(data.repeatCount ?? 1));
        this.emit('event', {
          kind: 'gift',
          ts: Date.now(),
          sim: false,
          user: clipUser(data),
          giftId: data.giftId,
          giftName: data.giftName || gift.name || ext.name || ext.gift_name || null,
          diamondCount: diamonds,
          giftType: Number(data.giftType ?? gift.gift_type ?? 0),
          repeatCount: Math.max(1, Number(data.repeatCount ?? 1)),
          repeatEnd: data.repeatEnd,
        });
      });
      connection.on(WebcastEvent.ROOM_USER, (data) => {
        this.viewerCount = Number(data.viewerCount ?? 0);
        this.emit('event', { kind: 'stats', ts: Date.now(), sim: false, viewerCount: this.viewerCount, roomLikes: this.roomLikes });
      });
      connection.on(WebcastEvent.FOLLOW, (data) => {
        this.emit('event', { kind: 'follow', ts: Date.now(), sim: false, user: clipUser(data) });
      });
      connection.on(WebcastEvent.SHARE, (data) => {
        this.emit('event', { kind: 'share', ts: Date.now(), sim: false, user: clipUser(data) });
      });
      connection.on(WebcastEvent.SOCIAL, (data) => {
        if (data?.displayType?.includes('follow')) {
          this.emit('event', { kind: 'follow', ts: Date.now(), sim: false, user: clipUser(data) });
        }
      });

      await connection.connect();
      return true;
    } catch (err) {
      const msg = (err && (err.message || err.toString())) || 'Unknown TikTok error';
      this.lastError = msg;
      this.state = 'error';
      this.emitStatus(`Konekcija neuspešna: ${this.friendlyError(msg)}`);
      if (this.stopped) return false;
      if (first && /UserOfflineError|not.*live|FetchIsLive/i.test(msg)) {
        // Not live yet -> keep polling quietly, do NOT burn reconnect attempts.
        this.state = 'waiting';
        this.emitStatus('Kanal nije LIVE — čekam početak strima (provera na 15s)');
        this._reconnectTimer = setTimeout(() => {
          if (!this.stopped) this._connect(false).catch(() => {});
        }, 15000);
        return false;
      }
      this.scheduleReconnect(msg);
      return false;
    }
  }

  scheduleReconnect(reason) {
    if (this.stopped) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.state = 'error';
      this.emitStatus(`Gave up reconnecting (${reason}). Press CONNECT to retry.`);
      return;
    }
    const wait = Math.min(30000, 1000 * Math.pow(2, this.reconnectAttempts++));
    this.emitStatus(`Reconnect attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${wait / 1000}s`);
    this._reconnectTimer = setTimeout(() => {
      if (!this.stopped) this._connect(false).catch(() => {});
    }, wait);
  }

  stopReconnect() {
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
  }

  disconnect(reason = 'manual') {
    this.stopped = true;
    this.stopReconnect();
    try {
      this.connection?.disconnect();
    } catch { /* ignore */ }
    this.connection = null;
    this.state = 'idle';
    this.emitStatus(`Disconnected (${reason})`);
  }

  emitStatus(message) {
    this.emit('event', {
      kind: 'tiktokStatus',
      ts: Date.now(),
      sim: false,
      state: this.state,
      username: this.username,
      message,
      viewerCount: this.viewerCount,
      roomLikes: this.roomLikes,
      diamondsTotal: this.diamondsTotal,
      stats: { ...this.stats },
    });
    this.emit('status', { state: this.state, message });
  }

  statusView() {
    return {
      state: this.state,
      username: this.username,
      lastError: this.lastError,
      viewerCount: this.viewerCount,
      roomLikes: this.roomLikes,
      diamondsTotal: this.diamondsTotal,
      stats: { ...this.stats },
    };
  }
}
