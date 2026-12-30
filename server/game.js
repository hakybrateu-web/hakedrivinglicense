// ------------------------------------------------------------------
// game.js - GameServer: the heart of the game.
//
// Responsibilities:
//   - player management (auto join, dedupe, team balancing)
//   - team switching via chat comments
//   - like / gift processing (streaks, thresholds, weapon upgrades)
//   - special attack scheduling
//   - match machine + damage progression + leaderboards
//   - 10 Hz simulation tick and Socket.IO broadcasting (snapshots)
//   - bounded event queue so a TikTok flood can never freeze the game
// ------------------------------------------------------------------

import { EventEmitter } from 'node:events';
import {
  Player, resetIdCounter, matchTeamKeyword,
  likeUpgradesFor, normalizeGiftEvent, resolveGiftReward,
} from './players.js';
import { combatTick, placeInSpawn } from './combat.js';
import { MatchMachine } from './match.js';
import { cacheAvatar, simAvatarDataUrl } from './avatars.js';
import { loadState, saveState } from './store.js';

const MAX_QUEUE = 1200;

export class GameServer extends EventEmitter {
  constructor(cfg, opts = {}) {
    super();
    this.cfg = cfg;
    this.io = null;
    this.headless = !!opts.headless;
    this.players = new Map();        // userId -> Player
    this.byId = new Map();           // short id -> Player
    this.queue = [];
    this.rng = opts.rng || Math.random;
    this.now = Date.now();
    this.tickMs = cfg.combat.tickMs;
    this.snapshotEvery = Math.max(1, Math.round(1000 / (cfg.perf.snapshotHz || 10) / this.tickMs));
    this._tickCount = 0;
    this._lastTeam = 'blue';         // alternating tie-break
    this._joinAnnounceBudget = 0;
    this._events = [];               // events flushed to clients this tick
    this._dmgNumbers = 0;
    this._radiusBuf = [];
    this._shuttingDown = false;
    this._dirty = false;
    this.pendingStrikes = [];
    this.giftBuffers = new Map();    // `${userId}:${giftId}` -> streak buffer
    this.likeStats = { total: 0 };

    this.match = {
      number: 0, phase: 'idle', endsAt: 0,
      kos: { red: 0, blue: 0 }, damage: { red: 0, blue: 0 }, winner: null,
    };
    this.matchMachine = new MatchMachine(this);

    // persisted progression
    const restored = opts.skipRestore ? null : loadState();
    this.restoredCount = 0;
    if (restored && restored.players) {
      for (const [userId, rec] of Object.entries(restored.players)) {
        if (this._restorePlayer(userId, rec)) this.restoredCount++;
      }
    }
    if (restored && restored.portraitVersions) this.portraitVersions = restored.portraitVersions;
    else this.portraitVersions = { red: 0, blue: 0 };

    this._timer = setInterval(() => this.tick(), this.tickMs);
    this._saveTimer = setInterval(() => {
      if (this._dirty) { this.persist(); this._dirty = false; }
    }, 15000);
    if (!this.headless) {
      this._statsTimer = setInterval(() => {
        this.pushEvent({
          t: 'stats',
          vc: this.tiktok?.viewerCount || 0,
          rl: this.tiktok?.roomLikes || 0,
          dia: this.tiktok?.diamondsTotal || 0,
          red: this.activeCount('red'),
          blue: this.activeCount('blue'),
          sim: !!this.simulatorRef?.running,
          ts: this.tiktok?.state || 'idle',
          tu: this.tiktok?.username || '',
        });
      }, 2000);
    }
  }

  attachIo(io) { this.io = io; }

  attachTikTok(tiktok) {
    this.tiktok = tiktok;
    tiktok.on('event', (ev) => this.enqueue(ev));
  }

  // ----------------------------------------------------------------
  // Event queue (protects the simulation from TikTok event floods)
  // ----------------------------------------------------------------
  enqueue(ev) {
    if (this.queue.length >= MAX_QUEUE) {
      this.queue.splice(0, this.queue.length - MAX_QUEUE + 1);
      this._dropped = (this._dropped || 0) + 1;
    }
    this.queue.push(ev);
  }

  processQueue() {
    let budget = 300;
    while (this.queue.length > 0 && budget-- > 0) {
      const ev = this.queue.shift();
      try { this.ingest(ev); } catch (err) {
        console.error('[game] ingest error:', err.message);
      }
    }
  }

  // ----------------------------------------------------------------
  // Ingest: one normalized event (real TikTok or simulator)
  // ----------------------------------------------------------------
  ingest(ev) {
    switch (ev.kind) {
      case 'join': return this.handleJoin(ev);
      case 'chat': return this.handleChat(ev);
      case 'like': return this.handleLike(ev);
      case 'gift': return this.handleGift(ev);
      case 'stats': {
        if (this.tiktok && ev.viewerCount != null) this.tiktok.viewerCount = ev.viewerCount;
        return;
      }
      case 'follow': return this.handleSocial(ev, 'PRATI', 'follow');
      case 'share': return this.handleSocial(ev, 'DELI', 'share');
      case 'streamEnd': {
        this.pushAnnouncement('LIVE STRIM JE ZAVRŠEN', 'match');
        return;
      }
      case 'tiktokStatus': {
        this.pushEvent({ t: 'tt', state: ev.state, username: ev.username || '', msg: ev.message || '', vc: ev.viewerCount || 0 });
        return;
      }
      default: return;
    }
  }

  // ----------------------------------------------------------------
  // Teams & joining
  // ----------------------------------------------------------------
  teamName(team) { return (this.cfg.teams[team] || {}).name || team.toUpperCase(); }

  teamCounts() {
    let red = 0, blue = 0;
    for (const p of this.players.values()) {
      if (p.team === 'red') red++; else blue++;
    }
    return { red, blue };
  }

  activeCount(team) {
    let n = 0;
    for (const p of this.players.values()) if (p.team === team) n++;
    return n;
  }

  pickTeam() {
    const max = this.cfg.combat.maxPlayersPerTeam;
    const { red, blue } = this.teamCounts();
    if (red >= max && blue >= max) return null;
    if (red >= max) return 'blue';
    if (blue >= max) return 'red';
    if (red === blue) {
      // Alternating assignment: give the opposite of the last assigned team.
      const t = this._lastTeam === 'red' ? 'blue' : 'red';
      this._lastTeam = t;
      return t;
    }
    const t = red < blue ? 'red' : 'blue';
    this._lastTeam = t;
    return t;
  }

  handleJoin(ev) {
    const user = ev.user || {};
    const userId = String(user.userId || user.uniqueId || '').trim();
    if (!userId) return;

    // Duplicate prevention: same TikTok user -> same player, always.
    let p = this.players.get(userId);
    if (p) {
      // Existing viewer came back (repeated MEMBER event / reconnect).
      if (!p.active && this.match.phase === 'fighting') this.activatePlayer(p);
      this.pushEvent({ t: 'pjoin', id: p.id }); // let clients re-show them
      this.maybeCacheAvatar(p, ev);
      return;
    }

    if (!this.cfg.autoJoin) return;
    const team = this.pickTeam();
    if (!team) {
      this.pushAnnouncement('ARENA JE PUNA!', 'match');
      return;
    }

    p = new Player({
      userId,
      uniqueId: user.uniqueId || userId,
      nickname: user.nickname || user.uniqueId || userId,
      team,
      sim: !!ev.sim,
    });
    p.maxHp = this.cfg.combat.baseHp + (p.level - 1) * this.cfg.combat.hpPerLevel;
    p.hp = p.maxHp;
    this.players.set(userId, p);
    this.byId.set(p.id, p);
    this._dirty = true;

    if (ev.sim) {
      p.avatarUrl = simAvatarDataUrl(p.nickname, team);
    }
    this.maybeCacheAvatar(p, ev);
    placeInSpawn(this, p);
    p.active = true;

    this.pushEvent({
      t: 'pjoin',
      id: p.id,
      name: p.nickname,
      user: p.uniqueId,
      team: p.team,
      sim: p.sim,
      lvl: p.level,
      dmg: Math.round(p.damageTotal),
      r: Math.round(p.sizeForLevel(this.cfg)),
      avatar: p.avatarFile || p.avatarUrl || null,
      x: Math.round(p.x), y: Math.round(p.y),
    });
    if (p.damageTotal > 0) {
      this.pushAnnouncement(`${p.nickname} SE VRACA! ŠTETA: ${fmtK(p.damageTotal)}`, 'join');
    } else {
      this.pushAnnouncement(`${p.nickname} SE PRIDRUZUJE TIMU ${this.teamName(team)}!`, 'join');
    }
  }

  maybeCacheAvatar(p, ev) {
    const url = ev?.user?.avatarUrl || p.avatarUrl;
    if (!url || p.avatarFile) return;
    if (p.avatarPending) return;
    p.avatarPending = true;
    cacheAvatar(p.userId, url)
      .then((file) => {
        p.avatarPending = false;
        if (file) {
          p.avatarFile = file;
          p.avatarUrl = url;
          this.pushEvent({ t: 'pavatar', id: p.id, avatar: file });
        }
      })
      .catch(() => { p.avatarPending = false; });
  }

  activatePlayer(p) {
    p.active = true;
    p.alive = true;
    p.hp = p.maxHp;
    placeInSpawn(this, p);
    p.cooldownUntil = this.now + 600;
  }

  handleChat(ev) {
    const user = ev.user || {};
    const userId = String(user.userId || user.uniqueId || '').trim();
    if (!userId) return;
    const p = this.players.get(userId);
    if (!p) return; // only players who joined can switch (auto-join handles the rest)

    const sw = this.cfg.teamSwitch;
    if (!sw.enabled) return;

    let target = null;
    if (matchTeamKeyword(ev.comment, sw.redKeywords)) target = 'red';
    else if (matchTeamKeyword(ev.comment, sw.blueKeywords)) target = 'blue';
    if (!target || target === p.team) return;

    if (this.now - p.lastSwitchAt < sw.cooldownSec * 1000) return;
    p.lastSwitchAt = this.now;

    const from = p.team;
    p.team = target;
    placeInSpawn(this, p);
    this._dirty = true;
    this.pushEvent({ t: 'switch', id: p.id, team: target, from, name: p.nickname });
    this.pushAnnouncement(`${p.nickname} JE PRESAO U TIM ${this.teamName(target)}!`, target);
  }

  // ----------------------------------------------------------------
  // Likes: 100 likes => weapon upgrade
  // ----------------------------------------------------------------
  handleLike(ev) {
    const user = ev.user || {};
    const userId = String(user.userId || user.uniqueId || '').trim();
    if (!userId) return;
    const p = this.players.get(userId);
    const n = Math.max(0, Number(ev.likeCount ?? 0));
    if (n <= 0) return;
    this.likeStats.total += n;
    if (!p) return; // likes from non-players (no MEMBER yet) are counted globally only

    p.likes += n;
    this._dirty = true;

    const threshold = this.cfg.likes.threshold || 100;
    const upgrades = likeUpgradesFor(p.likes, threshold);
    while (p.likesSeenUpgrades < upgrades) {
      p.likesSeenUpgrades++;
      if (p.likeTier < this.cfg.likes.maxTier) {
        p.likeTier++;
        const w = this.weaponFor(p);
        this.pushEvent({ t: 'wpn', id: p.id, tier: w.id, name: w.name, src: 'like' });
        this.pushAnnouncement(`${p.nickname}: ${threshold} LAJKOVA - ORUZJE UPGRADE NA ${w.name}!`, p.team);
        this.pushEvent({ t: 'upgfx', id: p.id, kind: 'like' });
      } else {
        this.pushEvent({ t: 'upgfx', id: p.id, kind: 'maxlike' });
        this.pushAnnouncement(`${p.nickname}: MAX ORUZJE IZ LAJKOVA!`, p.team);
      }
    }
  }

  // ----------------------------------------------------------------
  // Gifts: weapon tiers + special attacks (streak safe)
  // ----------------------------------------------------------------
  handleGift(ev) {
    const user = ev.user || {};
    const userId = String(user.userId || user.uniqueId || '').trim();
    if (!userId) return;
    const p = this.players.get(userId);
    const g = normalizeGiftEvent(ev);

    // Buffer streakable gifts until repeatEnd (or timeout) so we never
    // double-award and never lose a streak across reconnects.
    const key = `${userId}:${ev.giftId ?? g.name}`;
    if (!g.finished) {
      const buf = this.giftBuffers.get(key) || { count: 0, name: g.name, diamonds: g.diamonds, user, lastTs: 0, sim: !!ev.sim };
      buf.count += g.count;
      buf.lastTs = Date.now();
      buf.user = user;
      this.giftBuffers.set(key, buf);
      return;
    }
    const buf = this.giftBuffers.get(key);
    let count = g.count;
    let name = g.name;
    if (buf) {
      count = Math.max(count, buf.count + g.count);
      name = buf.name || name;
      this.giftBuffers.delete(key);
    }
    this.awardGift(p, user, name, g.diamonds, count, ev.sim);
  }

  flushStaleGiftBuffers() {
    const now = Date.now();
    for (const [key, buf] of this.giftBuffers) {
      if (now - buf.lastTs > 15000) {
        this.giftBuffers.delete(key);
        const p = this.players.get(key.split(':')[0]);
        if (p) this.awardGift(p, buf.user, buf.name, buf.diamonds, buf.count, buf.sim);
      }
    }
  }

  awardGift(p, user, name, diamonds, count, sim) {
    if (!p) return;
    const diamondsTotal = diamonds * count;
    p.diamonds += diamondsTotal;
    this._dirty = true;

    const reward = resolveGiftReward(name, diamondsTotal, this.cfg.gifts);
    const maxTier = this.cfg.gifts.maxTier || 8;
    let upgraded = false;
    if (reward.tier > p.giftTier && reward.tier <= maxTier) {
      p.giftTier = reward.tier;
      upgraded = true;
      const w = this.weaponFor(p);
      this.pushEvent({ t: 'wpn', id: p.id, tier: w.id, name: w.name, src: 'gift' });
    }

    this.pushEvent({
      t: 'gift',
      id: p.id,
      name: p.nickname,
      team: p.team,
      gift: name,
      dia: diamondsTotal,
      sim: !!sim,
    });
    this.pushAnnouncement(`${p.nickname} JE POSLAO ${String(name).toUpperCase()}! (+${diamondsTotal} DIAMONDS)`, 'gift');

    if (upgraded) {
      const w = this.weaponFor(p);
      this.pushAnnouncement(`${p.nickname} DOBIJA ORUZJE: ${w.name}!`, p.team);
      this.pushEvent({ t: 'upgfx', id: p.id, kind: 'gift' });
    }

    if (reward.special) {
      this.triggerSpecial(reward.special, p.team, p.id, Math.min(2, 1 + diamondsTotal / 3000));
    }
  }

  // ----------------------------------------------------------------
  // Special attacks
  // ----------------------------------------------------------------
  triggerSpecial(type, team, sourceId, scale = 1) {
    const def = this.cfg.specials[type];
    if (!def) return;
    const teamPlayers = [...this.players.values()].filter((q) => q.team === team && q.alive && q.active);
    if (teamPlayers.length === 0) return;
    const enemyTeam = team === 'red' ? 'blue' : 'red';
    const enemyPlayers = [...this.players.values()].filter((q) => q.team === enemyTeam && q.alive && q.active);

    const source = this.byId.get(sourceId);
    const srcName = source ? source.nickname : this.teamName(team);
    this.pushEvent({
      t: 'sp', k: type, team, user: srcName, sim: source ? source.sim : false,
      x: 0, y: 0, dur: def.durationMs, color: def.color,
    });
    this.pushAnnouncement(`${srcName} IZBACUJE ${def.name}!`, team === 'red' ? 'red' : 'blue');

    const centroid = (list, fbTeam) => {
      if (list.length === 0) {
        const isRed = fbTeam === 'red';
        return { x: isRed ? 300 : 780, y: (this.cfg.combat.battleTop + this.cfg.combat.battleBottom) / 2 };
      }
      let x = 0, y = 0;
      for (const q of list) { x += q.x; y += q.y; }
      return { x: x / list.length, y: y / list.length };
    };

    const c = this.cfg.combat;
    const schedule = (msFromNow, kind, x, y, extra = {}) => {
      this.pendingStrikes.push({
        at: this.now + msFromNow, kind, type, team, sourceId,
        damage: (def.damage || 0) * scale, aoe: def.aoe || 100, x, y,
        shieldMs: def.durationMs, ...extra,
      });
    };
    const randEnemyPoint = () => {
      const isRed = enemyTeam === 'red';
      const x = (isRed ? 120 : 620) + this.rng() * 340;
      return { x, y: c.battleTop + 60 + this.rng() * (c.battleBottom - c.battleTop - 120) };
    };

    switch (type) {
      case 'missile':
      case 'thunder': {
        const targets = enemyPlayers.length ? enemyPlayers : teamPlayers;
        const n = Math.max(1, Math.round((def.strikes || 6) * scale));
        for (let i = 0; i < n; i++) {
          const t = targets[Math.floor(this.rng() * targets.length)];
          const pt = t ? { x: t.x, y: t.y } : randEnemyPoint();
          schedule((i * def.durationMs) / n, 'aoe', pt.x, pt.y);
        }
        break;
      }
      case 'meteor': {
        const n = Math.max(1, Math.round((def.strikes || 10) * scale));
        for (let i = 0; i < n; i++) {
          const pt = randEnemyPoint();
          schedule((i * def.durationMs) / n, 'aoe', pt.x, pt.y);
        }
        break;
      }
      case 'firelotus': {
        const ce = centroid(enemyPlayers, enemyTeam);
        schedule(300, 'aoe', ce.x, ce.y, { aoe: def.aoe });
        break;
      }
      case 'dragonpalm': {
        const ce = centroid(enemyPlayers, enemyTeam);
        schedule(400, 'beam', ce.x, ce.y, { aoe: Math.max(def.aoe, 110) });
        break;
      }
      case 'tornado': {
        const ce = centroid(enemyPlayers, enemyTeam);
        const steps = Math.max(2, Math.round(def.durationMs / 500));
        for (let i = 0; i < steps; i++) schedule(i * 500, 'pull', ce.x, ce.y);
        break;
      }
      case 'healshield': {
        schedule(200, 'heal', 0, 0, { damage: 60, shieldMs: def.durationMs });
        break;
      }
      case 'bulletstorm': {
        const until = this.now + def.durationMs;
        for (const q of teamPlayers) {
          q.rateBoostUntil = until;
          q.rateBoostMult = 3;
        }
        break;
      }
      case 'combo': {
        this.triggerSpecial('firelotus', team, sourceId, scale);
        setTimeout(() => { if (!this._shuttingDown) this.triggerSpecial('thunder', team, sourceId, scale); }, 2200);
        setTimeout(() => { if (!this._shuttingDown) this.triggerSpecial('meteor', team, sourceId, scale); }, 4200);
        break;
      }
      default: break;
    }
  }

  // ----------------------------------------------------------------
  // Weapons / progression helpers
  // ----------------------------------------------------------------
  weaponFor(p) {
    const tiers = this.cfg.weapons;
    const tier = Math.max(0, Math.min(p.weaponTier, tiers.length - 1));
    const w = tiers[tier];
    const bonus = 1 + p.likeTier * (this.cfg.likes.damageBonusPerTier || 0);
    return { ...w, damage: w.damage * bonus };
  }

  topPlayers(n, byMatch = false) {
    const list = [...this.players.values()];
    list.sort((a, b) => (byMatch ? b.damageMatch - a.damageMatch : b.damageTotal - a.damageTotal));
    return list.slice(0, n);
  }

  removePlayer(userId) {
    const p = this.players.get(userId);
    if (!p) return;
    this.players.delete(userId);
    this.byId.delete(p.id);
    this.pushEvent({ t: 'pleave', id: p.id });
  }

  // ----------------------------------------------------------------
  // Match machine callbacks
  // ----------------------------------------------------------------
  beginMatchState() {
    for (const p of this.players.values()) {
      p.damageMatch = 0;
      p.alive = true;
      p.hp = p.maxHp;
      p.shieldUntil = 0;
      p.rateBoostUntil = 0;
      p.active = true;
      p.cooldownUntil = 0;
      placeInSpawn(this, p);
    }
    this.pendingStrikes.length = 0;
    this.pushEvent({ t: 'reset' });
  }

  applyMatchEndRules() {
    const m = this.cfg.match;
    if (!m.keepProgressBetweenMatches) {
      // Session rule: wipe progression each match.
      for (const p of this.players.values()) {
        p.damageTotal = 0;
        p.kills = 0;
        p.level = 1;
        p.maxHp = this.cfg.combat.baseHp;
        if (!m.keepWeaponTierBetweenMatches) {
          p.likeTier = 0;
          p.giftTier = 0;
          p.likesSeenUpgrades = Math.floor(p.likes / (this.cfg.likes.threshold || 100));
        }
      }
    }
    this.match.kos = { red: 0, blue: 0 };
    this.match.damage = { red: 0, blue: 0 };
    this.match.winner = null;
  }

  // ----------------------------------------------------------------
  // Leaderboard broadcast
  // ----------------------------------------------------------------
  broadcastLeaderboard() {
    const top = this.topPlayers(5);
    this.pushEvent({
      t: 'lb',
      rows: top.map((p, i) => ({ i, id: p.id, name: p.nickname, team: p.team, dmg: Math.round(p.damageTotal), sim: p.sim })),
    });
  }

  // ----------------------------------------------------------------
  // Tick
  // ----------------------------------------------------------------
  tick() {
    if (this._shuttingDown) return;
    const dt = Date.now() - this.now;
    this.now = Date.now();
    this._events.length = 0;
    this._dmgNumbers = 0;
    this._joinAnnounceBudget = 3;

    this.processQueue();
    this.flushStaleGiftBuffers();
    this.matchMachine.update();

    // Pause freeze: skip combat when paused.
    if (this.match.phase !== 'paused') {
      combatTick(this);
    }

    this._tickCount++;
    if (this._tickCount % 20 === 0) this.broadcastLeaderboard();
    this.flushEvents();

    if (this._tickCount % this.snapshotEvery === 0) {
      this.broadcastSnapshot();
    }
    void dt;
  }

  pushEvent(e) {
    if (this._events.length < 220) this._events.push(e);
  }

  pushDamageNumber(victimId, n) {
    if (this._dmgNumbers >= (this.cfg.perf.maxDamageNumbersPerTick || 30)) return;
    this._dmgNumbers++;
    this.pushEvent({ t: 'dmg', id: victimId, n });
  }

  pushAnnouncement(text, kind = 'match') {
    this.pushEvent({ t: 'ann', text: String(text).slice(0, 90), kind });
  }

  flushEvents() {
    if (this.headless || !this.io || this._events.length === 0) return;
    // One batched frame per tick keeps socket.io traffic low on mobile data.
    this.io.emit('e', this._events);
    this._events = [];
  }

  broadcastSnapshot() {
    if (!this.io || this.headless) return;
    const ps = [];
    for (const p of this.players.values()) {
      if (!p.active) continue;
      let flags = 0;
      if (p.alive) flags |= 1;
      if (p.shieldUntil > this.now) flags |= 2;
      if (p.rateBoostUntil > this.now) flags |= 4;
      ps.push([
        p.id,
        Math.round(p.x),
        Math.round(p.y),
        p.alive ? Math.round((p.hp / p.maxHp) * 100) : 0,
        Math.round(p.sizeForLevel(this.cfg)),
        p.weaponTier,
        flags,
      ]);
    }
    const snap = {
      t: this.now,
      ph: this.match.phase,
      mt: this.matchMachine.remainingSec(),
      n: this.match.number,
      kos: this.match.kos,
      dmg: { red: Math.round(this.match.damage.red), blue: Math.round(this.match.damage.blue) },
      red: this.activeCount('red'),
      blue: this.activeCount('blue'),
      ps,
    };
    this.io.emit('s', snap);
  }

  // ----------------------------------------------------------------
  // Admin commands
  // ----------------------------------------------------------------
  command(cmd, args = {}) {
    switch (cmd) {
      case 'connectTiktok': return this.tiktok?.connect(args.username);
      case 'disconnectTiktok': this.tiktok?.disconnect('admin'); return true;
      case 'startMatch':
        if (this.match.phase === 'paused') this.matchMachine.resume();
        else if (this.match.phase !== 'fighting') this.matchMachine.startFighting();
        return true;
      case 'pauseMatch': return this.matchMachine.pause();
      case 'resumeMatch': return this.matchMachine.resume();
      case 'restartMatch':
        this.matchMachine.finishMatch();
        this.applyMatchEndRules();
        this.matchMachine.newMatch();
        return true;
      case 'resetScores':
        this.match.kos = { red: 0, blue: 0 };
        this.match.damage = { red: 0, blue: 0 };
        for (const p of this.players.values()) {
          p.damageMatch = 0;
          p.kills = 0;
          p.damageTotal = 0;
          p.level = 1;
          p.likeTier = 0;
          p.giftTier = 0;
          p.likes = 0;
          p.likesSeenUpgrades = 0;
          p.diamonds = 0;
          p.maxHp = this.cfg.combat.baseHp;
          p.hp = p.maxHp;
        }
        this._dirty = true;
        this.pushEvent({ t: 'reset' });
        this.pushAnnouncement('REZULTATI RESETOVANI', 'match');
        return true;
      case 'resetAll': {
        this.players.clear();
        this.byId.clear();
        this.queue.length = 0;
        resetIdCounter();
        this.applyMatchEndRules();
        this.match.kos = { red: 0, blue: 0 };
        this.match.damage = { red: 0, blue: 0 };
        this._dirty = true;
        this.pushEvent({ t: 'reset' });
        return true;
      }
      default:
        return false;
    }
  }

  // ----------------------------------------------------------------
  // Persistence
  // ----------------------------------------------------------------
  persist() {
    if (this.headless) return;
    const players = {};
    for (const [userId, p] of this.players) {
      players[userId] = {
        uniqueId: p.uniqueId, nickname: p.nickname, team: p.team,
        damageTotal: Math.round(p.damageTotal), kills: p.kills, level: p.level,
        likeTier: p.likeTier, giftTier: p.giftTier, likes: p.likes,
        likesSeenUpgrades: p.likesSeenUpgrades, diamonds: p.diamonds, sim: p.sim,
      };
    }
    saveState({ players, portraitVersions: this.portraitVersions, savedAt: new Date().toISOString() });
  }

  _restorePlayer(userId, rec) {
    if (!rec || !rec.uniqueId || !userId) return false;
    if (this.players.has(String(userId))) return false;
    const p = new Player({
      userId: String(userId),
      uniqueId: rec.uniqueId,
      nickname: rec.nickname || rec.uniqueId,
      team: rec.team === 'blue' ? 'blue' : 'red',
      sim: !!rec.sim,
    });
    p.damageTotal = Number(rec.damageTotal) || 0;
    p.kills = Number(rec.kills) || 0;
    p.level = Number(rec.level) || 1;
    p.likeTier = Number(rec.likeTier) || 0;
    p.giftTier = Number(rec.giftTier) || 0;
    p.likes = Number(rec.likes) || 0;
    p.likesSeenUpgrades = Number(rec.likesSeenUpgrades) || 0;
    p.diamonds = Number(rec.diamonds) || 0;
    p.maxHp = this.cfg.combat.baseHp + (p.level - 1) * this.cfg.combat.hpPerLevel;
    p.hp = p.maxHp;
    placeInSpawn(this, p);
    this.players.set(String(userId), p);
    this.byId.set(p.id, p);
    return true;
  }

  destroy() {
    this._shuttingDown = true;
    clearInterval(this._timer);
    clearInterval(this._saveTimer);
    clearInterval(this._statsTimer);
    this.persist();
  }
}

function fmtK(n) {
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(Math.round(n));
}
