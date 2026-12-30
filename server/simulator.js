// ------------------------------------------------------------------
// simulator.js - fake TikTok LIVE traffic for testing without a stream.
//
// Every event produced here is marked `sim: true` and the UI clearly
// labels simulated players and events with a [SIM] badge, so simulated
// and real TikTok activity can never be confused.
// ------------------------------------------------------------------

import { randomInt } from 'node:crypto';
import { simAvatarDataUrl } from './avatars.js';

const CHAT_LINES = ['saicic', 'vucic', 'saljem poklon!', 'ko pobjeduje?', 'lajkovi!', 'vucic!', 'saicic!'];

export class Simulator {
  constructor(game) {
    this.game = game;
    this.running = false;
    this.params = {
      viewers: 60,
      joinIntervalMs: 700,
      likeChance: 0.25,
      likeBatch: 12,
      giftChance: 0.06,
      switchChance: 0.05,
      leaveChance: 0,
    };
    this._timer = null;
    this._counter = 0;
    this.simUsers = new Map(); // userId -> {uniqueId, nickname, team}
  }

  makeUser() {
    const names = this.game.cfg.simulator.names || ['Sim'];
    const base = names[randomInt(0, names.length)];
    const n = ++this._counter;
    const uniqueId = `${base.toLowerCase()}_${n}_sim`;
    const nickname = `${base} [SIM]`;
    const userId = `sim-${n}`;
    this.simUsers.set(userId, { uniqueId, nickname });
    return { userId, uniqueId, nickname, avatarUrl: simAvatarDataUrl(base, this._counter % 2 ? 'red' : 'blue') };
  }

  randomUser() {
    const ids = [...this.simUsers.keys()];
    if (ids.length === 0) return null;
    const userId = ids[randomInt(0, ids.length)];
    const u = this.simUsers.get(userId);
    const team = this.game.players.get(userId)?.team;
    return { userId, uniqueId: u.uniqueId, nickname: u.nickname, avatarUrl: simAvatarDataUrl(u.nickname.replace(' [SIM]', ''), team) };
  }

  start(overrides = {}) {
    Object.assign(this.params, overrides || {});
    if (this.running) return;
    this.running = true;
    const game = this.game;
    // Pre-spawn initial viewers quickly
    for (let i = 0; i < this.params.viewers; i++) {
      game.enqueue({ kind: 'join', ts: Date.now(), sim: true, user: this.makeUser() });
    }
    this._timer = setInterval(() => this.step(), this.params.joinIntervalMs);
  }

  stop() {
    this.running = false;
    clearInterval(this._timer);
    this._timer = null;
  }

  step() {
    const game = this.game;
    const P = this.params;
    const players = [...game.players.values()].filter((p) => p.sim);

    // Keep the viewer count near the target.
    if (players.length < P.viewers) {
      game.enqueue({ kind: 'join', ts: Date.now(), sim: true, user: this.makeUser() });
    } else if (P.leaveChance > 0 && Math.random() < P.leaveChance) {
      const p = players[randomInt(0, players.length)];
      if (p) {
        this.simUsers.delete(p.userId);
        game.removePlayer(p.userId);
      }
    }

    // Likes
    if (players.length && Math.random() < P.likeChance) {
      const u = players[randomInt(0, players.length)];
      game.enqueue({
        kind: 'like', ts: Date.now(), sim: true,
        user: { userId: u.userId, uniqueId: u.uniqueId, nickname: u.nickname },
        likeCount: P.likeBatch + randomInt(0, 8),
      });
    }

    // Gifts
    if (players.length && Math.random() < P.giftChance) {
      const u = players[randomInt(0, players.length)];
      const gifts = game.cfg.simulator.gifts || [];
      const g = gifts[randomInt(0, gifts.length)] || { name: 'Rose', diamonds: 1 };
      const streak = randomInt(1, 4);
      game.enqueue({
        kind: 'gift', ts: Date.now(), sim: true,
        user: { userId: u.userId, uniqueId: u.uniqueId, nickname: u.nickname },
        giftId: g.name.replace(/\s+/g, '_').toLowerCase(),
        giftName: g.name,
        diamondCount: g.diamonds,
        giftType: 1,
        repeatCount: streak,
        repeatEnd: Math.random() < 0.7,
      });
    }

    // Team switches
    if (players.length && Math.random() < P.switchChance) {
      const u = players[randomInt(0, players.length)];
      game.enqueue({
        kind: 'chat', ts: Date.now(), sim: true,
        user: { userId: u.userId, uniqueId: u.uniqueId, nickname: u.nickname },
        comment: CHAT_LINES[randomInt(0, CHAT_LINES.length)],
      });
    }
  }

  /** Burst helpers used by tests / stress runs. */
  joinMany(n) {
    for (let i = 0; i < n; i++) {
      this.game.enqueue({ kind: 'join', ts: Date.now(), sim: true, user: this.makeUser() });
    }
  }
}
