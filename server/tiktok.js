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

  async connect(username) {
    const uniqueId = String(username || '').trim().replace(/^@/, '');
    if (!uniqueId) throw new Error('TikTok username is required');
    this.stopReconnect();
    this.username = uniqueId;
    this.stopped = false;
    this.reconnectAttempts = 0;
    await this._connect(true);
  }

  async _connect(first) {
    this.state = 'connecting';
    this.emitStatus(`Connecting to @${this.username}...`);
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
        this.emitStatus(`Connected to @${this.username} (room ${state?.roomId ?? '?'})`);
      });
      connection.on(ControlEvent.DISCONNECTED, ({ code, reason } = {}) => {
        this.state = 'disconnected';
        this.emitStatus(`Disconnected (${code ?? ''} ${reason ?? ''})`);
        this.scheduleReconnect(`disconnected (${code})`);
      });
      connection.on(ControlEvent.ERROR, (err) => {
        // Sign/network hiccups - logged, reconnect logic drives recovery.
        this.lastError = err?.message || String(err);
      });
      connection.on(WebcastEvent.STREAM_END, () => {
        this.state = 'disconnected';
        this.emitStatus('LIVE stream ended');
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
      this.emitStatus(`Connection failed: ${msg}`);
      if (this.stopped) return false;
      if (first && /UserOfflineError|not.*live|FetchIsLive/i.test(msg)) {
        // Not live yet -> keep polling quietly, do NOT burn reconnect attempts.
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
