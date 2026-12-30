// ------------------------------------------------------------------
// game.js - Phaser client. Renders the server simulation and shows
// real TikTok viewers as circular fighters. All combat decisions are
// made by the server; the client only interpolates snapshots and
// plays effects.
// ------------------------------------------------------------------

import { FxLayer } from './fx.js?v=26';
import { Hud } from './ui.js?v=26';
import SFX from './sfx.js?v=26';
import {
  makeRing, makeGlow, makeCrown, buildAvatarDisc, makeCircle,
} from './textures.js?v=26';

const W = 1080;
const H = 1920;
const FONT = 'Russo One, Arial, sans-serif';
const TEAM_COLOR = { red: 0xff3b4e, blue: 0x2f7bff };

const quality = { low: false, level: 0 };

class BattleScene extends Phaser.Scene {
  constructor() {
    super('battle');
  }

  preload() {
    this.load.image('bg', 'assets/background.jpg');
    // real commander portraits supplied by the operator (original photo pixels)
    this.load.image('cmd_red', 'assets/portraits/saicic-original.jpg');
    this.load.image('cmd_blue', 'assets/portraits/vucic-original.jpg');
  }

  create() {
    this.cameras.main.setBackgroundColor('#04060c');
    this.cfg = window.GAME_CFG || defaultCfg();

    // static textures
    makeRing(this, 'ring_red', 64, 7, 0xff3b4e);
    makeRing(this, 'ring_blue', 64, 7, 0x2f7bff);
    makeGlow(this, 'glow_red', 70, '#ff3b4e');
    makeGlow(this, 'glow_blue', 70, '#2f7bff');
    makeCrown(this, 'crown');
    makeCircle(this, 'discblank', 8, 0xffffff);
    makeCircle(this, 'wpndot', 9, 0xffffff);

    // circular crops of the real commander portraits (header + arena)
    buildAvatarDisc(this, 'cmd_red_round', 'cmd_red', 256, 0xff3b4e);
    buildAvatarDisc(this, 'cmd_blue_round', 'cmd_blue', 256, 0x2f7bff);

    // background
    this.add.image(W / 2, H / 2, 'bg').setDisplaySize(W, H).setDepth(0);
    const divider = this.add.rectangle(W / 2, H / 2, 10, H, 0x8fd4ff, 0.22).setDepth(1).setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: divider, alpha: { from: 0.12, to: 0.3 }, duration: 1200, yoyo: true, repeat: -1 });

    this.hud = new Hud(this, W, H, this.cfg);
    this.fx = new FxLayer(this, this.cfg, quality);

    // players
    this.views = new Map();   // id -> view
    this.freeViews = [];
    this.avatars = new Map(); // url -> texture source key
    this.avatarQueue = [];
    this.avatarLoading = 0;
    this.avatarKeys = 0;

    this.snapshot = null;

    // demo/idle tracking
    this.demoActive = false;
    this._emptySince = 0;
    window.addEventListener('svv-demo-state', (e) => { this.demoActive = !!e.detail; });

    // FPS-based quality scaling
    this.fpsHistory = [];
    this._fpsTimer = 0;

    this.connectNetwork();

    this.events.on('shutdown', () => {
      try { this.socket?.disconnect(); } catch (e) { /* ignore */ }
    });
  }

  // screen shake for powerful impacts — skipped in low quality mode
  shake(intensity, durationMs) {
    if (!quality.low && this.cameras?.main) {
      this.cameras.main.shake(durationMs, intensity);
    }
  }

  // ----------------------------------------------------------------
  // Networking
  // ----------------------------------------------------------------
  connectNetwork() {
    // Polling first: works through every proxy/hosting, then upgrades to
    // WebSocket. WebSocket-first hangs forever on proxies that swallow
    // the upgrade handshake (seen on preview hosts).
    this.socket = io({
      transports: ['polling', 'websocket'],
      upgrade: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 2000,
      timeout: 10000,
    });
    const s = this.socket;
    let errCount = 0;
    s.io.on('reconnect', () => { errCount = 0; });

    // on-screen connection chip — always visible, tells the operator
    // exactly which transport is active and how fresh the data is
    const chip = document.getElementById('netChip');
    const setChip = (t, c) => {
      if (!chip) return;
      chip.textContent = t;
      chip.style.color = c;
      chip.style.borderColor = c;
    };
    setChip('SPAJO...', '#8fa3c8');
    this._lastSnap = 0;
    this._setChip = setChip;

    s.on('connect', () => {
      const t = s.io.engine.transport.name;
      setChip(t === 'websocket' ? 'NET: WS ✓' : 'NET: POLL ✓', '#43e97b');
    });
    s.io.engine.on('upgrade', () => setChip('NET: WS ✓', '#43e97b'));

    s.on('connect_error', (err) => {
      errCount += 1;
      // lock to polling after two failures — most proxy-friendly transport
      if (errCount >= 2 && s.io.opts.transports.length > 1) {
        s.io.opts.transports = ['polling'];
      }
      setChip(`NET: OFF (${errCount})`, '#ff3b4e');
      try {
        this.hud.statusLine.setText(`SERVER NE ODGOVARA (${errCount}). POKUSAVAM...`);
        this.hud.statusLine.setColor(0xff3b4e);
      } catch (e) { /* hud not ready yet */ }
    });

    s.on('init', (msg) => {
      window.GAME_CFG = msg.cfg || window.GAME_CFG || defaultCfg();
      this.cfg = window.GAME_CFG;
      this.hud.cfg = this.cfg;
      this.hud.setTeamNames(this.cfg);
      this.hud.rebuildLegend(this.cfg);
      this.hud.updateViewers(msg.tiktok);
      (msg.players || []).forEach((p) => this.ensureView(p, true));
      this.applyPortraitVersions(msg.portraitVersions || {});
    });

    s.on('s', (snap) => {
      this.snapshot = snap;
      this._lastSnap = Date.now();
      this.hud.updateTop(snap, this.cfg);
    });

    s.on('e', (events) => {
      if (!Array.isArray(events)) return;
      for (const ev of events) this.handleEvent(ev);
    });

    s.on('disconnect', () => {
      this.hud.viewerLine.setText('VEZA PREKINUTA - REKONEKCIJA...');
    });

    // Some proxies (carrier / preview gateways) swallow socket.io polling
    // and the handshake hangs silently. If we are not connected shortly
    // after boot, fall back to plain-HTTP fetching of the same feed —
    // it works everywhere the page itself loads.
    setTimeout(() => {
      if (!this.socket.connected) this.startHttpFallback();
    }, 5000);
  }

  async startHttpFallback() {
    if (this.httpMode || this.socket.connected) return;
    this.httpMode = true;
    this.httpSeq = 0;
    this._setChip?.('NET: HTTP ...', '#ffd23b');
    try {
      const d = await (await fetch('/api/feed?cfg=1&seq=0', { cache: 'no-store' })).json();
      if (this.socket.connected) { this.httpMode = false; return; }
      if (d.cfg) {
        window.GAME_CFG = d.cfg || window.GAME_CFG || defaultCfg();
        this.cfg = window.GAME_CFG;
        this.hud.cfg = this.cfg;
        this.hud.setTeamNames(this.cfg);
        this.hud.rebuildLegend(this.cfg);
        this.hud.updateViewers(d.tiktok || {});
      }
      if (d.snap) { this.snapshot = d.snap; this.hud.updateTop(d.snap, this.cfg); }
      this.httpSeq = d.seq || 0;
      this._setChip('NET: HTTP ✓', '#43e97b');
      this.httpLoop();
    } catch (e) {
      this._setChip?.('NET: OFF, POKUSAVAM...', '#ff3b4e');
      setTimeout(() => this.startHttpFallback(), 2000);
    }
  }

  async httpLoop() {
    while (this.httpMode && !this.socket.connected) {
      try {
        const r = await fetch(`/api/feed?seq=${this.httpSeq}`, { cache: 'no-store' });
        const d = await r.json();
        if (!this.httpMode || this.socket.connected) break;
        if (d.snap) {
          this._lastSnap = Date.now();
          this.snapshot = d.snap;
          this.hud.updateTop(d.snap, this.cfg);
        }
        for (const ev of d.events || []) this.handleEvent(ev);
        if (typeof d.seq === 'number') this.httpSeq = d.seq;
        this._setChip('NET: HTTP ✓', '#43e97b');
        await new Promise((res) => setTimeout(res, 400));
      } catch (e) {
        this._setChip('NET: HTTP RETRY', '#ff3b4e');
        await new Promise((res) => setTimeout(res, 1500));
      }
    }
    if (this.socket.connected) this.httpMode = false;
  }

  applyPortraitVersions(versions) {
    for (const team of ['red', 'blue']) {
      const v = versions[team] || 0;
      if (v > 0) this.loadPortrait(team, v);
    }
  }

  loadPortrait(team, v) {
    fetch(`/api/portrait-path?team=${team}&v=${v}`)
      .then((r) => r.json())
      .then((j) => {
        if (!j.path) return;
        const key = `portrait_${team}_v${v}`;
        if (this.textures.exists(key)) {
          this.hud.updatePortraitTextures(key, team);
          return;
        }
        this.load.image(key, j.path);
        this.load.once(`filecomplete-image-${key}`, () => this.hud.updatePortraitTextures(key, team));
        this.load.start();
      })
      .catch(() => {});
  }

  // ----------------------------------------------------------------
  // Player views
  // ----------------------------------------------------------------
  ensureView(p, instant = false) {
    let view = this.views.get(p.id);
    if (view) {
      this.updateViewFromData(view, p);
      return view;
    }
    view = this.freeViews.pop();
    if (!view) {
      view = {
        id: p.id,
        root: this.add.container(0, 0).setDepth(10),
        glow: this.add.image(0, 0, 'glow_red'),
        disc: this.add.image(0, 0, 'discblank'),
        ring: this.add.image(0, 0, 'ring_red'),
        hp: this.add.graphics(),
        nameText: this.add.text(0, 0, '', {
          fontFamily: FONT, fontSize: '20px', fill: '#ffffff',
          stroke: '#04060c', strokeThickness: 4,
        }).setOrigin(0.5),
        lvl: this.add.text(0, 0, '', {
          fontFamily: FONT, fontSize: '15px', fill: '#ffd23b',
          stroke: '#04060c', strokeThickness: 3,
        }).setOrigin(0.5),
        wpn: this.add.image(0, 0, 'wpndot'),
        crown: this.add.image(0, 0, 'crown').setVisible(false),
        shield: this.add.image(0, 0, 'shield').setAlpha(0.8).setVisible(false),
      };
      view.root.add([view.glow, view.disc, view.ring, view.hp, view.nameText, view.lvl, view.wpn, view.crown, view.shield]);
    } else {
      view.root.setVisible(true).setAlpha(1).setScale(1);
      view.crown.setVisible(false);
      view.shield.setVisible(false);
      view._shieldOn = false;
      view._alive = true;
      view._tierDraw = -1;
      view._hpDraw = -1;
      view.avatarKey = null; // stale texture of the previous occupant
      view.disc.setTexture('discblank');
      this.tweens.killTweensOf([view.disc, view.ring, view.nameText, view.lvl, view.shield, view.root]);
    }
    view.id = p.id;
    view.nickname = p.name || '?';
    view.sim = !!p.sim;
    view.team = p.team || 'red';
    view.radius = p.radius || 34;
    view.x = p.x || W / 2;
    view.y = p.y || H / 2;
    view.tx = view.x;
    view.ty = view.y;
    view.hpTarget = p.hp != null ? p.hp : 100;
    view.hpPct = view.hpTarget;
    view.lvlTxt = p.lvl != null ? `L${p.lvl}` : '';
    view.tier = p.tier != null ? p.tier : 0;
    view.nameDirty = true;
    view.scaleDirty = true;
    view.avatarWanted = null;

    if (p.avatar) this.queueAvatar(view, p.avatar);
    else if (!view.avatarKey) this.setFallbackAvatar(view);

    this.views.set(p.id, view);
    return view;
  }

  /** Canvas display name: [SIM] suffix becomes a robot badge. */
  displayName(view) {
    const nm = view.nickname || '?';
    return view.sim ? nm.replace(/\s*\[SIM\]\s*$/i, ' 🤖') : nm;
  }

  updateViewFromData(view, p) {
    view.nickname = p.name || view.nickname;
    view.sim = !!p.sim;
    if (p.team && p.team !== view.team) this.setTeam(view, p.team);
    if (p.radius && p.radius !== view.radius) {
      view.radius = p.radius;
      view.scaleDirty = true;
    }
    if (p.lvl != null) {
      view.lvlTxt = `L${p.lvl}`;
      view.nameDirty = true;
    }
    if (p.tier != null) view.tier = p.tier;
    if (p.hp != null) view.hpTarget = p.hp;
    if (p.avatar && p.avatar !== view.avatarWanted) this.queueAvatar(view, p.avatar);
    view.nameDirty = true;
  }

  setTeam(view, team) {
    view.team = team;
    view.ring.setTexture('ring_' + team);
    view.glow.setTexture('glow_' + team);
    if (!view.avatarKey || !this.textures.exists(view.avatarKey)) this.setFallbackAvatar(view);
  }

  setFallbackAvatar(view) {
    const key = `fallback_${view.team}`;
    if (!this.textures.exists(key)) buildAvatarDisc(this, key, null, 96, TEAM_COLOR[view.team], initialsOf(view.nickname));
    view.avatarKey = key;
    view.disc.setTexture(key);
    view.scaleDirty = true;
  }

  queueAvatar(view, url) {
    if (!url) return;
    view.avatarWanted = url;
    if (this.avatars.has(url)) {
      this.applyAvatar(view, this.avatars.get(url));
      return;
    }
    this.avatarQueue.push({ viewId: view.id, url });
    this.pumpAvatarQueue();
  }

  pumpAvatarQueue() {
    if (this.avatarLoading >= 4) return;
    const item = this.avatarQueue.shift();
    if (!item) return;
    const view = this.views.get(item.viewId);
    if (!view || view.avatarWanted !== item.url) {
      this.pumpAvatarQueue();
      return;
    }
    this.avatarLoading++;

    const finish = (srcKey) => {
      this.avatarLoading--;
      if (srcKey) {
        this.avatars.set(item.url, srcKey);
        const v = this.views.get(item.viewId);
        if (v && v.avatarWanted === item.url) this.applyAvatar(v, srcKey);
      }
      this.pumpAvatarQueue();
    };

    if (item.url.startsWith('data:')) {
      const key = 'avdata' + (++this.avatarKeys);
      this.textures.addBase64(key, item.url);
      let settled = false;
      const onAdd = (k) => {
        if (k !== key || settled) return;
        settled = true;
        this.textures.off(Phaser.Textures.Events.ADD, onAdd);
        finish(key);
      };
      this.textures.on(Phaser.Textures.Events.ADD, onAdd);
      this.time.delayedCall(2000, () => {
        if (!settled) {
          settled = true;
          this.textures.off(Phaser.Textures.Events.ADD, onAdd);
          finish(this.textures.exists(key) ? key : null);
        }
      });
      return;
    }

    const key = 'avurl' + (++this.avatarKeys);
    this.load.image(key, item.url);
    let settled = false;
    const onDone = (file) => {
      if (file.key !== key || settled) return;
      settled = true;
      finish(this.textures.exists(key) ? key : null);
    };
    this.load.once(Phaser.Loader.Events.FILE_COMPLETE, onDone);
    this.load.once(Phaser.Loader.Events.FILE_LOAD_ERROR, onDone);
    this.load.start();
    this.time.delayedCall(10000, () => {
      if (!settled) {
        settled = true;
        finish(null);
      }
    });
  }

  applyAvatar(view, srcKey) {
    const size = view.radius >= 50 ? 120 : 96;
    const key = `av_${view.id}_${size}`;
    buildAvatarDisc(this, key, srcKey, size, TEAM_COLOR[view.team], initialsOf(view.nickname));
    view.avatarKey = key;
    view.disc.setTexture(key);
    view.scaleDirty = true;
    // pop-in
    view.disc.setScale(view.disc.scale * 0.6);
    this.tweens.add({ targets: view.disc, scale: view.disc.scale / 0.6, duration: 200, ease: 'Back.easeOut' });
  }

  // ----------------------------------------------------------------
  // Events
  // ----------------------------------------------------------------
  handleEvent(ev) {
    switch (ev.t) {
      case 'pjoin': {
        const view = this.ensureView({
          id: ev.id, name: ev.name, team: ev.team, sim: ev.sim,
          lvl: ev.lvl, radius: ev.r, x: ev.x, y: ev.y, avatar: ev.avatar,
        });
        view.root.setScale(0.2);
        this.tweens.add({ targets: view.root, scale: 1, duration: 320, ease: 'Back.easeOut' });
        SFX.join();
        break;
      }
      case 'pavatar': {
        const view = this.views.get(ev.id);
        if (view) this.queueAvatar(view, ev.avatar);
        break;
      }
      case 'pleave': {
        const view = this.views.get(ev.id);
        if (view) {
          this.views.delete(ev.id);
          this.tweens.add({
            targets: view.root, alpha: 0, scale: 0.4, duration: 260,
            onComplete: () => {
              view.root.setVisible(false).setAlpha(1).setScale(1);
              this.freeViews.push(view);
            },
          });
        }
        break;
      }
      case 'switch': {
        const view = this.views.get(ev.id);
        if (view) {
          this.setTeam(view, ev.team);
          this.fx.upgradeGlow(view, ev.team);
          this.hud.announce(`${view.nickname} MENJA TIM!`, ev.team);
          SFX.teamSwitch();
        }
        break;
      }
      case 'wpn': {
        const view = this.views.get(ev.id);
        if (view) {
          this.fx.upgradeGlow(view, view.team);
          this.hud.feedSpecial(`🔫 ${view.nickname.slice(0, 12)} → ${ev.name}`, view.team);
          this.hud.announce(`🔥 ${view.nickname} UPGRADE! [${ev.name}]`, view.team);
          SFX.upgrade();
        }
        break;
      }
      case 'upgfx': {
        const view = this.views.get(ev.id);
        if (view) this.fx.upgradeGlow(view, view.team);
        break;
      }
      case 'lvl': {
        const view = this.views.get(ev.id);
        if (view) {
          view.lvlTxt = `L${ev.l}`;
          view.nameDirty = true;
          this.fx.levelUp(view.x, view.y - view.radius - 12);
          // announce level-ups, but never flood the notification queue
          if (Date.now() - (this._lastLvlAnn || 0) > 3000) {
            this._lastLvlAnn = Date.now();
            this.hud.announce(`⭐ NEW LEVEL! ${view.nickname} → L${ev.l}`, view.team);
          }
          SFX.play('toggle', 0.6);
        }
        break;
      }
      case 'shot': {
        this.fx.shot(ev, this.cfg?.weapons);
        SFX.shoot();
        break;
      }
      case 'dmg': this.fx.damageNumber(ev.id, ev.n, (id) => this.views.get(id)); break;
      case 'kill': {
        const view = this.views.get(ev.id);
        if (view) {
          this.fx.explosion(ev.x, ev.y, view.radius, view.team, 1.2);
          this.shake(0.0035, 140);
          // KO announcement with rate limit — the rest go to the side feed
          if (Date.now() - (this._lastKillAnn || 0) > 4000) {
            this._lastKillAnn = Date.now();
            this.hud.announce(`💥 ${view.nickname} ELIMINISAO PROTIVNIKA!`, view.team);
          } else {
            this.hud.feedSpecial(`💥 KO: ${view.nickname.slice(0, 12)}`, view.team);
          }
          SFX.kill();
        }
        break;
      }
      case 'respawn': {
        const view = this.views.get(ev.id);
        if (view) {
          view.tx = ev.x; view.ty = ev.y;
          view.x = ev.x; view.y = ev.y;
          this.fx.respawnFx(ev.x, ev.y, view.team);
        }
        break;
      }
      case 'boom': {
        this.fx.boom(ev);
        if (ev.k === 'thunder') { SFX.thunder(); this.shake(0.006, 220); }
        else { SFX.boom(); this.shake(0.0025, 120); }
        break;
      }
      case 'beam': this.fx.beam(ev); SFX.boom(); this.shake(0.005, 200); break;
      case 'heal': this.fx.heal(ev); SFX.upgrade(); break;
      case 'sp': {
        this.fx.specialStart(ev);
        this.hud.feedSpecial(`⚡ ${ev.user}: ${spName(this.cfg, ev.k)}`, ev.team);
        this.shake(0.007, 280);
        SFX.special();
        break;
      }
      case 'gift': {
        this.hud.announce(`🎁 ${ev.name} POSLAO ${String(ev.gift).toUpperCase()}! (+${ev.dia}💠)${ev.sim ? ' [SIM]' : ''}`, 'gift');
        const view = this.views.get(ev.id);
        if (view) this.fx.upgradeGlow(view, ev.team);
        SFX.gift();
        break;
      }
      case 'ann': {
        this.hud.announce(ev.text, ev.kind);
        // demo state also arrives via announcements (works over plain HTTP)
        if (/DEMO MOD POKRENUT/.test(ev.text || '')) window.dispatchEvent(new CustomEvent('svv-demo-state', { detail: true }));
        if (/DEMO MOD ZAUSTAVLJEN/.test(ev.text || '')) window.dispatchEvent(new CustomEvent('svv-demo-state', { detail: false }));
        break;
      }
      case 'lb': this.hud.updateLeaderboard(ev.rows); break;
      case 'stats': {
        this.hud.updateViewers({
          state: ev.ts, username: ev.tu, viewerCount: ev.vc, roomLikes: ev.rl, sim: ev.sim,
        });
        window.dispatchEvent(new CustomEvent('svv-demo-state', { detail: !!ev.sim }));
        break;
      }
      case 'tt': {
        this.hud.updateViewers({ state: ev.state, username: ev.username, viewerCount: ev.vc });
        break;
      }
      case 'phase': {
        if (ev.phase === 'countdown') {
          this.hud.hideResults();
          this.hud.big(`MEČ ${ev.n}`, 'PRIPREMA...', '#ffffff', 900);
          SFX.match();
        } else if (ev.phase === 'fighting') {
          this.hud.big('BORBA!', '', '#ff3b4e', 800);
          SFX.match();
        } else if (ev.phase === 'results') {
          this.hud.showResults(ev);
          SFX.win();
        } else if (ev.phase === 'paused') {
          this.hud.big('PAUZA', '', '#c6d4f0', 800);
        }
        break;
      }
      case 'reset': {
        for (const view of this.views.values()) {
          view.hpPct = 100;
          view.hpTarget = 100;
        }
        this.hud.hideResults();
        break;
      }
      case 'portrait': this.loadPortrait(ev.team, ev.v); break;
      default: break;
    }
  }

  // ----------------------------------------------------------------
  // Per-frame update
  // ----------------------------------------------------------------
  update(time, delta) {
    // ---- idle attract mode: empty arena while waiting for viewers ----
    const playerCount = this.snapshot?.ps?.length || 0;
    if (this.socket?.connected && playerCount === 0 && !this.demoActive) {
      if (!this._emptySince) this._emptySince = time;
      this.hud.showIdle(time - this._emptySince > 2500);
    } else {
      this._emptySince = 0;
      this.hud.showIdle(false);
    }

    // ---- net chip data-freshness check (every ~1s) ----
    this._chipTimer = (this._chipTimer || 0) + delta;
    if (this._chipTimer > 1000) {
      this._chipTimer = 0;
      const connected = this.socket?.connected;
      if (connected && this._lastSnap) {
        const age = Math.round((Date.now() - this._lastSnap) / 1000);
        if (age > 12) this._setChip(`NET: PODACI STAJE (${age}s)`, '#ff3b4e');
      }
    }

    // ---- quality auto scaling ----
    this._fpsTimer += delta;
    if (this._fpsTimer > 2500) {
      this._fpsTimer = 0;
      const fps = Math.round(this.game.loop.actualFps);
      this.fpsHistory.push(fps);
      if (this.fpsHistory.length > 4) this.fpsHistory.shift();
      const mode = this.cfg?.perf?.quality ?? 'auto';
      if (mode === 'low' && !quality.low) {
        quality.level = 2;
        quality.low = true;
        this.applyQualityLevel();
      } else if (mode === 'auto') {
        const avg = this.fpsHistory.reduce((a, b) => a + b, 0) / this.fpsHistory.length;
        if (avg < 25 && quality.level < 2) {
          quality.level++;
          quality.low = true;
          this.applyQualityLevel();
        }
      }
    }

    // ---- apply latest snapshot ----
    const snap = this.snapshot;
    if (snap) {
      const seen = new Set();
      for (const row of snap.ps) {
        const id = row[0];
        seen.add(id);
        let view = this.views.get(id);
        if (!view) {
          view = this.ensureView({
            id, name: '?',
            team: row[1] < this.cfg?.combat?.arenaWidth / 2 ? 'red' : 'blue',
            x: row[1], y: row[2], radius: row[4],
          });
        }
        view.tx = row[1];
        view.ty = row[2];
        view.hpTarget = row[3];
        if (row[4] && row[4] !== view.radius) {
          view.radius = row[4];
          view.scaleDirty = true;
        }
        view.tier = row[5];
        view.flags = row[6];
      }
      for (const [id, view] of this.views) {
        view.root.setVisible(seen.has(id));
      }
    }

    const k = Math.min(1, delta / 90);
    const crownCandidates = [];
    for (const view of this.views.values()) {
      if (!view.root.visible) continue;
      view.x += (view.tx - view.x) * k;
      view.y += (view.ty - view.y) * k;
      view.hpPct += ((view.hpTarget ?? 100) - view.hpPct) * Math.min(1, k * 1.6);
      view.root.setPosition(Math.round(view.x), Math.round(view.y));

      if (view.scaleDirty) {
        const d = view.radius * 2;
        view.disc.setDisplaySize(d, d);
        view.ring.setDisplaySize(d + 10, d + 10);
        view.ring.setTexture(view.team === 'blue' ? 'ring_blue' : 'ring_red');
        view.glow.setDisplaySize(d * 2.1, d * 2.1);
        view.glow.setTexture(view.team === 'blue' ? 'glow_blue' : 'glow_red');
        view.glow.setAlpha(0.55);
        view.shield.setDisplaySize(d * 1.3, d * 1.3);
        view.scaleDirty = false;
      }

      if (view.nameDirty) {
        const nm = this.displayName(view);
        view.nameText.setText(nm.length > 13 ? nm.slice(0, 13) : nm);
        view.nameText.y = view.radius + 8;
        view.lvl.setText(view.lvlTxt || '');
        view.lvl.y = -view.radius - 18;
        view.nameDirty = false;
      }

      // hp bar
      if (Math.abs((view._hpDraw ?? -1) - view.hpPct) > 1.5) {
        view._hpDraw = view.hpPct;
        const g = view.hp;
        g.clear();
        const w = view.radius * 2;
        const y = -view.radius - 10;
        g.fillStyle(0x000000, 0.55);
        g.fillRect(-w / 2, y - 4, w, 9);
        const pct = Math.max(0, Math.min(100, view.hpPct)) / 100;
        g.fillStyle(pct > 0.5 ? 0x43e97b : pct > 0.25 ? 0xffd23b : 0xff3b4e, 1);
        g.fillRect(-w / 2 + 1, y - 3, (w - 2) * pct, 7);
        g.lineStyle(1, 0x0a0f1e, 0.9);
        g.strokeRect(-w / 2, y - 4, w, 9);
      }

      // weapon dot + tier tint
      const tier = view.tier || 0;
      view.wpn.setPosition(view.radius + 5, view.radius - 8);
      if (tier !== (view._tierDraw ?? -1)) {
        view._tierDraw = tier;
        if (tier >= 7) view.wpn.setTint(0xff3860);
        else if (tier >= 5) view.wpn.setTint(0xff9a3b);
        else if (tier >= 3) view.wpn.setTint(0xffd23b);
        else if (tier >= 1) view.wpn.setTint(0xaaff7b);
        else view.wpn.setTint(0xffffff);
      }
      view.wpn.setVisible(!quality.low || tier >= 5);

      // shield bubble
      const shieldOn = (view.flags & 2) !== 0;
      if (shieldOn !== (view._shieldOn ?? false)) {
        view._shieldOn = shieldOn;
        view.shield.setVisible(shieldOn);
        if (shieldOn) this.tweens.add({ targets: view.shield, alpha: { from: 0.9, to: 0.45 }, duration: 500, yoyo: true, repeat: -1 });
        else {
          this.tweens.killTweensOf(view.shield);
          view.shield.setAlpha(0.8);
        }
      }

      // alive / dead dimming
      const alive = (view.flags & 1) !== 0;
      if (!alive && view._alive !== false) {
        view._alive = false;
        view.disc.setAlpha(0.15);
        view.ring.setAlpha(0.15);
        view.nameText.setAlpha(0.15);
        view.lvl.setAlpha(0.15);
      } else if (alive && view._alive === false) {
        view._alive = true;
        view.disc.setAlpha(1);
        view.ring.setAlpha(1);
        view.nameText.setAlpha(1);
        view.lvl.setAlpha(1);
      }

      if (view.radius >= 46) crownCandidates.push(view);
      // hide small names in low quality
      view.nameText.setVisible(!(quality.low && view.radius < 40));
    }

    // crown the biggest fighter
    crownCandidates.sort((a, b) => b.radius - a.radius);
    for (const view of crownCandidates) view.crown.setVisible(false);
    if (crownCandidates[0] && !quality.low) {
      const v = crownCandidates[0];
      v.crown.setVisible(true);
      v.crown.setPosition(0, -v.radius - 22);
      v.crown.setDisplaySize(v.radius * 0.9, v.radius * 0.65);
    }
  }

  applyQualityLevel() {
    const hideGlows = quality.level >= 2;
    for (const view of this.views.values()) view.glow.setVisible(!hideGlows);
    this.hud.announce('PERFORMANS MOD', 'match');
  }
}

function spName(cfg, k) {
  return cfg?.specials?.[k]?.name || k.toUpperCase();
}

// first letters of up to two name words — used by the initials avatar fallback
function initialsOf(nickname) {
  const words = String(nickname || '').trim().split(/[\s_.\-]+/).filter(Boolean);
  if (!words.length) return '';
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return words[0].slice(0, 2).toUpperCase();
}

function defaultCfg() {
  return {
    teams: { red: { name: 'SAIČIĆ' }, blue: { name: 'VUČIĆ' } },
    weapons: [],
    gifts: { legend: [] },
    specials: {},
    combat: { arenaWidth: W, arenaHeight: H, battleTop: 360, battleBottom: 1540 },
    perf: { quality: 'auto' },
  };
}

// ----------------------------------------------------------------
// Boot
// ----------------------------------------------------------------
window.addEventListener('DOMContentLoaded', () => {
  // ---- audio: preferences, unlock on first gesture, UI buttons ----
  try {
    SFX.setSfxEnabled(localStorage.getItem('svv_sfx') !== '0');
    SFX.setMusicEnabled(localStorage.getItem('svv_music') !== '0');
  } catch (e) { /* ignore */ }
  const sndBtn = document.getElementById('sndBtn');
  const musBtn = document.getElementById('musBtn');
  const hint = document.getElementById('sndHint');
  const refreshBtns = () => {
    if (sndBtn) sndBtn.textContent = SFX.sfxEnabled ? '🔊' : '🔇';
    if (musBtn) musBtn.textContent = SFX.musicEnabled ? '🎵' : '🎵🚫';
  };
  refreshBtns();

  const unlockAudio = () => {
    SFX.unlock();
    if (hint) hint.remove();
    window.removeEventListener('pointerdown', unlockAudio);
    window.removeEventListener('touchstart', unlockAudio);
  };
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('touchstart', unlockAudio, { passive: true });

  if (sndBtn) sndBtn.addEventListener('click', () => {
    SFX.unlock();
    SFX.setSfxEnabled(!SFX.sfxEnabled);
    refreshBtns();
    SFX.uiClick();
  });
  if (musBtn) musBtn.addEventListener('click', () => {
    SFX.unlock();
    SFX.setMusicEnabled(!SFX.musicEnabled);
    refreshBtns();
    SFX.uiClick();
  });

  // ---- DEMO button: fake viewers battle, no TikTok needed ----
  const demoBtn = document.getElementById('demoBtn');
  const setDemoState = (on) => {
    if (!demoBtn) return;
    demoBtn.classList.toggle('active', on);
    demoBtn.textContent = on ? '🤖 DEMO ✕' : '🤖 DEMO';
  };
  window.addEventListener('svv-demo-state', (e) => setDemoState(!!e.detail));
  // Universal admin command: Socket.IO when connected, plain HTTP otherwise —
  // so DEMO works even when a proxy blocks socket.io entirely.
  window.svvAdminCmd = (cmd, args, cb) => {
    const scene = window.__game?.scene?.scenes?.[0];
    const sock = scene?.socket;
    if (sock?.connected) {
      sock.emit('admin', { cmd, args: args || {} }, (r) => cb?.(r));
      return;
    }
    fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, args: args || {} }),
    }).then((r) => r.json()).then((r) => cb?.(r)).catch(() => cb?.({ error: 'offline' }));
  };
  if (demoBtn) demoBtn.addEventListener('click', () => {
    SFX.unlock();
    SFX.uiClick();
    const cmd = demoBtn.classList.contains('active') ? 'demoStop' : 'demoStart';
    window.svvAdminCmd(cmd, { viewers: 40 });
    setDemoState(cmd === 'demoStart');
  });

  // ---- on-page TikTok connect (plain HTTP, no panel needed) ----
  const ttBtn = document.getElementById('ttBtn');
  const ttBox = document.getElementById('ttBox');
  const ttGo = document.getElementById('ttGo');
  const ttClose = document.getElementById('ttClose');
  const ttMsg2 = document.getElementById('ttMsg2');
  const friendlyErr = (m) => {
    const s = String(m || '');
    if (/NIJE LIVE|UserOffline|not.*live|FetchIsLive/i.test(s)) return 'Kanal trenutno NIJE LIVE. Pokreni LIVE strim — server proba svakih 15s.';
    if (/SignError|euler|403|quota/i.test(s)) return 'TikTok potpisivanje blokirano. Besplatan ključ na eulerstream.com → .env → API_KEY= → restart.';
    if (/ENOTFOUND|TLS|network|socket|ETIMEDOUT|Room ID|fetchRoomId/i.test(s)) return 'Server ne može da priđe TikTok servisima (firewall/VPN/internet).';
    if (/EnterRoom/i.test(s)) return 'Ne mogu da uđem u sobu. Proveri da je kanal zaista LIVE.';
    return s.slice(0, 140);
  };
  if (ttBtn && ttBox) {
    ttBtn.addEventListener('click', () => { SFX.unlock(); SFX.uiClick(); ttBox.hidden = !ttBox.hidden; });
    ttClose?.addEventListener('click', () => { ttBox.hidden = true; });
    ttGo?.addEventListener('click', async () => {
      const username = (document.getElementById('ttUser2')?.value || '').trim().replace(/^@/, '');
      const pin = (document.getElementById('ttPin2')?.value || localStorage.getItem('svv_pin') || '1234').trim();
      if (!username) {
        ttMsg2.textContent = 'Unesi TikTok korisničko ime!';
        ttMsg2.style.color = '#ff3b4e';
        return;
      }
      ttMsg2.textContent = 'Povezujem se na @' + username + '...';
      ttMsg2.style.color = '#8fa3c8';
      try {
        let token = localStorage.getItem('svv_token');
        if (!token) {
          const lr = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
          const lj = await lr.json();
          if (lj.token) {
            token = lj.token;
            localStorage.setItem('svv_token', token);
            localStorage.setItem('svv_pin', pin);
          } else {
            ttMsg2.textContent = 'Pogrešan PIN! (podrazumevano: 1234)';
            ttMsg2.style.color = '#ff3b4e';
            return;
          }
        }
        const resp = await fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd: 'connectTiktok', args: { username }, token }) });
        const d = await resp.json();
        if (d.ok) {
          ttMsg2.textContent = `POVEZANO ✓ @${username} — gledaoci automatski ulaze u arenu.`;
          ttMsg2.style.color = '#43e97b';
        } else {
          const f = friendlyErr(d.error);
          ttMsg2.textContent = f;
          ttMsg2.style.color = /NIJE LIVE/.test(f) ? '#ffd23b' : '#ff3b4e';
        }
      } catch (e) {
        ttMsg2.textContent = 'Greška mreže — pokušaj ponovo.';
        ttMsg2.style.color = '#ff3b4e';
      }
    });
  }

  const start = () => {
    new Phaser.Game({
      type: Phaser.CANVAS,
      parent: 'game',
      width: W,
      height: H,
      backgroundColor: '#04060c',
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
      render: { antialias: true, roundPixels: false },
      fps: { target: 60, min: 30 },
      scene: [BattleScene],
    });
  };

  if (document.fonts && document.fonts.ready) {
    Promise.all([
      document.fonts.load('20px "Russo One"'),
      document.fonts.ready,
    ]).then(start).catch(start);
  } else {
    start();
  }
});
