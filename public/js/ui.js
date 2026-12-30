// ------------------------------------------------------------------
// ui.js - HUD: team header, timer, tug-of-war score bar, announcements,
// power leaderboard, gift legend, match results overlay.
// ------------------------------------------------------------------

import { makePanel, makeCircle, makeRing } from './textures.js?v=26';

const FONT = 'Russo One, Arial, sans-serif';

function fmtK(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(Math.round(n || 0));
}

export class Hud {
  constructor(scene, W, H, cfg) {
    this.scene = scene;
    this.W = W;
    this.H = H;
    this.cfg = cfg;
    this.d = 130; // HUD depth

    this._textures(scene);
    this._buildTop(scene);
    this._buildBottom(scene);
    this._buildAnnouncer(scene);
    this._buildResults(scene);
    this._buildOverlayText(scene);

    this.annQueue = [];
    this.annActive = null;
    this.bannerQueue = [];
    this.bannerActive = null;
  }

  _textures(scene) {
    makePanel(scene, 'panel_dark', 100, 100, 18, 0x05070d, 0.82, 0x2a3550, 1, 3);
    makePanel(scene, 'panel_red', 100, 100, 18, 0x2a0408, 0.85, 0xff3b4e, 1, 3);
    makePanel(scene, 'panel_blue', 100, 100, 18, 0x03081e, 0.85, 0x2f7bff, 1, 3);
    makeCircle(scene, 'hud_dot_red', 10, 0xff3b4e);
    makeCircle(scene, 'hud_dot_blue', 10, 0x2f7bff);
    makeRing(scene, 'hud_ring', 64, 6, 0xffffff);
  }

  _buildTop(scene) {
    const W = this.W;
    const topH = 300;

    // Team panels
    this.redPanel = scene.add.image(12, 12, 'panel_red').setOrigin(0, 0).setDisplaySize(W / 2 - 70, 176).setDepth(this.d).setAlpha(0.95);
    this.bluePanel = scene.add.image(W / 2 + 58, 12, 'panel_blue').setOrigin(0, 0).setDisplaySize(W / 2 - 70, 176).setDepth(this.d).setAlpha(0.95);

    // Real commander portraits (circular crops of the supplied photos)
    // with glow, team ring and crown decorations outside the photo.
    const py = 100;
    const glowR = scene.add.image(100, py, 'glow_red').setDepth(this.d).setDisplaySize(210, 210).setAlpha(0.4);
    const glowB = scene.add.image(W - 100, py, 'glow_blue').setDepth(this.d).setDisplaySize(210, 210).setAlpha(0.4);
    scene.tweens.add({ targets: [glowR, glowB], alpha: { from: 0.28, to: 0.5 }, scale: { from: 0.96, to: 1.05 }, duration: 1100, yoyo: true, repeat: -1 });
    this.redPortrait = scene.add.image(100, py, 'cmd_red_round').setDepth(this.d + 1).setDisplaySize(150, 150);
    this.bluePortrait = scene.add.image(W - 100, py, 'cmd_blue_round').setDepth(this.d + 1).setDisplaySize(150, 150);
    const ringR = scene.add.image(100, py, 'hud_ring').setDepth(this.d + 2).setDisplaySize(164, 164).setTint(0xff3b4e);
    const ringB = scene.add.image(W - 100, py, 'hud_ring').setDepth(this.d + 2).setDisplaySize(164, 164).setTint(0x2f7bff);
    scene.tweens.add({ targets: [ringR, ringB], alpha: { from: 0.95, to: 0.55 }, duration: 900, yoyo: true, repeat: -1 });
    scene.add.image(100, py - 92, 'crown').setDepth(this.d + 3).setDisplaySize(64, 44).setTint(0xffd23b);
    scene.add.image(W - 100, py - 92, 'crown').setDepth(this.d + 3).setDisplaySize(64, 44).setTint(0xffd23b);

    this.redName = this._text(scene, 196, 26, this.cfg.teams.red.name, '#ff6577', 42, { x: 0 });
    this.blueName = this._text(scene, W - 196, 26, this.cfg.teams.blue.name, '#65a0ff', 42, { x: 1 });
    this.redSub = this._text(scene, 196, 66, 'RED TEAM', '#ff9aa5', 20, { x: 0 });
    this.blueSub = this._text(scene, W - 196, 66, 'BLUE TEAM', '#9cc2ff', 20, { x: 1 });
    this.redKos = this._text(scene, 196, 102, '0 KO', '#ffffff', 34, { x: 0 });
    this.blueKos = this._text(scene, W - 196, 102, '0 KO', '#ffffff', 34, { x: 1 });
    this.redCount = this._text(scene, 196, 146, '0 IGRAČA', '#ffb3ab', 24, { x: 0 });
    this.blueCount = this._text(scene, W - 196, 146, '0 IGRAČA', '#a9c4ff', 24, { x: 1 });

    // Center column: timer + match number + VS
    this.centerPanel = scene.add.image(W / 2, 12, 'panel_dark').setOrigin(0, 0).setDisplaySize(118, 190).setDepth(this.d);
    this.timer = this._text(scene, W / 2, 26, '5:00', '#ffd23b', 46, { x: 0.5 });
    this.matchNo = this._text(scene, W / 2, 88, 'MEČ 1', '#8fa3c8', 20, { x: 0.5 });
    this.vs = this._text(scene, W / 2, 120, 'VS', '#ffffff', 40, { x: 0.5 });
    this.vs.setColor('#ffd23b');

    // tug-of-war score bar
    const barY = 214;
    scene.add.image(W / 2 - 250, barY, 'panel_dark').setOrigin(0.5).setDisplaySize(500, 30).setDepth(this.d);
    this.tugRed = scene.add.rectangle(W / 2 - 250, barY, 0, 20, 0xff3b4e).setOrigin(0.5).setDepth(this.d + 1);
    this.tugBlue = scene.add.rectangle(W / 2 + 250, barY, 0, 20, 0x2f7bff).setOrigin(0.5).setDepth(this.d + 1);
    this.tugRedLabel = this._text(scene, W / 2 - 250, barY, '0', '#ffb3ab', 18, { x: 0.5, y: 0.5 });
    this.tugBlueLabel = this._text(scene, W / 2 + 250, barY, '0', '#a9c4ff', 18, { x: 0.5, y: 0.5 });

    // viewers + status line
    this.statusLine = this._text(scene, W / 2, 252, 'SPAJANJE...', '#8fa3c8', 22, { x: 0.5 });
    this.viewerLine = this._text(scene, W / 2, 280, '', '#c6d4f0', 20, { x: 0.5 });
  }

  _buildBottom(scene) {
    const W = this.W;
    const H = this.H;
    const y = H - 355;

    // POWER leaderboard (left)
    this.lbPanel = scene.add.image(12, y, 'panel_dark').setOrigin(0, 0).setDisplaySize(420, 330).setDepth(this.d).setAlpha(0.9);
    this.lbTitle = this._text(scene, 30, y + 12, '👑 TOP IGRAČI - ŠTETA', '#ffd23b', 26, { x: 0 });
    this.lbRows = [];
    for (let i = 0; i < 5; i++) {
      const ry = y + 58 + i * 52;
      const rank = this._text(scene, 34, ry, `${i + 1}.`, '#c6d4f0', 26, { x: 0, y: 0.5 });
      const dot = scene.add.image(70, ry + 2, 'hud_dot_red').setDepth(this.d + 1);
      const name = this._text(scene, 92, ry, '', '#ffffff', 26, { x: 0, y: 0.5 });
      const dmg = this._text(scene, 410, ry, '', '#ffd23b', 26, { x: 1, y: 0.5 });
      this.lbRows.push({ rank, dot, name, dmg });
    }

    // Gift legend / special attacks (right)
    this.giftPanel = scene.add.image(W - 432, y, 'panel_dark').setOrigin(0, 0).setDisplaySize(420, 330).setDepth(this.d).setAlpha(0.9);
    this.giftTitle = this._text(scene, W - 414, y + 12, '🔥 POSEBNI NAPADI', '#ff9a3b', 26, { x: 0 });
    this.legendRows = [];
    const legend = (this.cfg.gifts && this.cfg.gifts.legend) || [];
    for (let i = 0; i < 6; i++) {
      const ry = y + 56 + i * 44;
      const l = legend[i] || { name: '—', minDiamonds: 0 };
      const nm = this._text(scene, W - 414, ry, `${l.name}`, '#ffffff', 24, { x: 0, y: 0.5 });
      const dia = this._text(scene, W - 30, ry, `${l.minDiamonds || 0}💠`, '#ffd23b', 22, { x: 1, y: 0.5 });
      this.legendRows.push({ nm, dia });
    }

    this.feedY = y;
    this.feed = []; // last special notifications (drawn above panels)
  }

  _buildAnnouncer(scene) {
    const W = this.W;
    this.annBanner = scene.add.image(W / 2, 330, 'panel_dark').setOrigin(0.5).setDisplaySize(0, 56).setDepth(140).setAlpha(0.95);
    this.annText = this._text(scene, W / 2, 330, '', '#ffffff', 26, { x: 0.5, y: 0.5 });
    this.annText.setDepth(141);
    this.annText.setAlpha(0);
    this.annBanner.setAlpha(0);
  }

  _buildResults(scene) {
    const W = this.W;
    const H = this.H;
    this.resultGroup = scene.add.container(0, 0).setDepth(150).setVisible(false);

    const dim = scene.add.rectangle(W / 2, H / 2, W, H, 0x000000, 0.72);
    this.resultTitle = this._text(scene, W / 2, H * 0.3, '', '#ffd23b', 72, { x: 0.5 });
    this.resultSub = this._text(scene, W / 2, H * 0.3 + 70, '', '#ffffff', 34, { x: 0.5 });
    this.resultRows = [];
    for (let i = 0; i < 5; i++) {
      const t = this._text(scene, W / 2, H * 0.42 + i * 56, '', '#ffffff', 30, { x: 0.5 });
      this.resultRows.push(t);
    }
    this.resultNext = this._text(scene, W / 2, H * 0.42 + 310, '', '#8fa3c8', 26, { x: 0.5 });
    this.resultGroup.add([dim, this.resultTitle, this.resultSub, ...this.resultRows, this.resultNext]);
  }

  _buildOverlayText(scene) {
    const W = this.W;
    this.bigText = this._text(scene, W / 2, this.H * 0.42, '', '#ffd23b', 90, { x: 0.5 });
    this.bigText.setDepth(145).setAlpha(0);
    this.bigSub = this._text(scene, W / 2, this.H * 0.42 + 90, '', '#ffffff', 40, { x: 0.5 });
    this.bigSub.setDepth(145).setAlpha(0);
  }

  _text(scene, x, y, str, color, size, origin = {}) {
    const t = scene.add.text(x, y, str, {
      fontFamily: FONT, fontSize: size + 'px', fill: color,
      stroke: '#04060c', strokeThickness: Math.max(3, Math.round(size / 9)),
    });
    t.setOrigin(origin.x ?? 0, origin.y ?? 0);
    t.setDepth(this.d + 3);
    return t;
  }

  // ----------------------------------------------------------------
  // Updates
  // ----------------------------------------------------------------
  updateTop(snap, cfg) {
    const secs = Math.max(0, snap.mt | 0);
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    this.timer.setText(`${m}:${String(s).padStart(2, '0')}`);
    this.matchNo.setText(`MEČ ${snap.n || 1}`);
    this.redKos.setText(`${snap.kos?.red || 0} KO`);
    this.blueKos.setText(`${snap.kos?.blue || 0} KO`);
    this.redCount.setText(`${snap.red || 0} IGRAČA`);
    this.blueCount.setText(`${snap.blue || 0} IGRAČA`);

    const r = Math.max(1, snap.dmg?.red || 0);
    const b = Math.max(1, snap.dmg?.blue || 0);
    const total = r + b;
    const rw = Math.round((r / total) * 470);
    const bw = Math.round((b / total) * 470);
    this.tweensSafe(this.tugRed, rw);
    this.tweensSafe(this.tugBlue, bw);
    this.tugRedLabel.setText(fmtK(r));
    this.tugBlueLabel.setText(fmtK(b));

    const phases = {
      countdown: 'PRIpreMA... BORBA USKORO!',
      fighting: 'BORBA U TOKU!',
      results: 'KRAJ MEČA!',
      paused: 'PAUZA',
      idle: 'ČEKA SE MEČ...',
    };
    this.statusLine.setText(phases[snap.ph] || '');
  }

  tweensSafe(rect, targetW) {
    const w = Phaser.Math.Linear(rect.width, targetW, 0.25);
    rect.setSize(Math.max(0, w), 20);
  }

  updateViewers(tt) {
    if (!tt) return;
    const parts = [];
    if (tt.sim) parts.push('🤖 SIM AKTIVAN');
    if (tt.state === 'connected') parts.push(`● LIVE @${tt.username}`);
    else if (tt.state === 'connecting') parts.push('○ SPAJAM NA TIKTOK...');
    else if (tt.state === 'idle') parts.push('○ TIKTOK NIJE SPOJEN');
    else if (tt.state) parts.push(`○ ${tt.state.toUpperCase()}`);
    if (tt.viewerCount) parts.push(`👀 ${tt.viewerCount}`);
    if (tt.roomLikes) parts.push(`❤ ${tt.roomLikes}`);
    this.viewerLine.setText(parts.join('   '));
  }

  updateLeaderboard(rows) {
    for (let i = 0; i < this.lbRows.length; i++) {
      const row = this.lbRows[i];
      const d = rows && rows[i];
      if (!d) {
        row.name.setText('');
        row.dmg.setText('');
        row.dot.setVisible(false);
        continue;
      }
      row.name.setText((d.name || '').slice(0, 14));
      row.dmg.setText(fmtK(d.dmg));
      row.dot.setVisible(true);
      row.dot.setTexture(d.team === 'blue' ? 'hud_dot_blue' : 'hud_dot_red');
    }
  }

  setTeamNames(cfg) {
    if (!cfg?.teams) return;
    this.redName.setText(cfg.teams.red?.name || 'RED');
    this.blueName.setText(cfg.teams.blue?.name || 'BLUE');
  }

  rebuildLegend(cfg) {
    const legend = (cfg?.gifts && cfg.gifts.legend) || [];
    for (let i = 0; i < this.legendRows.length; i++) {
      const row = this.legendRows[i];
      const l = legend[i];
      if (!l) {
        row.nm.setText('—');
        row.dia.setText('');
        continue;
      }
      row.nm.setText(String(l.name || l.special || '—').slice(0, 18));
      row.dia.setText(l.minDiamonds ? `${l.minDiamonds}💠` : '');
    }
  }

  updatePortraitTextures(texKey, team) {
    if (team === 'red') this.redPortrait.setTexture(texKey);
    else this.bluePortrait.setTexture(texKey);
  }

  // ----------------------------------------------------------------
  // Announcements / banners / feed
  // ----------------------------------------------------------------
  announce(text, kind) {
    if (!text) return;
    this.annQueue.push({ text, kind });
    if (!this.annActive) this._nextAnnouncement();
  }

  // ----------------------------------------------------------------
  // Idle attract mode: animated waiting screen when the arena is empty
  // ----------------------------------------------------------------
  showIdle(on) {
    const scene = this.scene;
    if (on && !this.idleGroup) {
      const g = scene.add.container(0, 0).setDepth(this.d + 60);
      const dim = scene.add.rectangle(this.W / 2, this.H / 2, this.W, this.H, 0x04060c, 0.55);
      const ring1 = scene.add.image(this.W / 2, this.H * 0.40, 'hud_ring').setDisplaySize(300, 300).setTint(0xff3b4e);
      const ring2 = scene.add.image(this.W / 2, this.H * 0.40, 'hud_ring').setDisplaySize(300, 300).setTint(0x2f7bff);
      const title = this._text(scene, this.W / 2, this.H * 0.40, 'ČEKAJU GLEDAOCI...', '#ffd23b', 54, { x: 0.5, y: 0.5 });
      const sub = this._text(scene, this.W / 2, this.H * 0.48, 'POŠALJI ❤️ NA LIVE I UĐI U ARENU', '#c6d4f0', 26, { x: 0.5, y: 0.5 });
      const sub2 = this._text(scene, this.W / 2, this.H * 0.53, 'SAICIC = CRVENI  ·  VUCIC = PLAVI', '#8fa3c8', 22, { x: 0.5, y: 0.5 });
      g.add([dim, ring1, ring2, title, sub, sub2]);
      this.idleGroup = g;
      this.idleTweens = [
        scene.tweens.add({ targets: ring1, scale: { from: 0.9, to: 1.25 }, alpha: { from: 0.8, to: 0.15 }, duration: 1400, yoyo: true, repeat: -1 }),
        scene.tweens.add({ targets: ring2, scale: { from: 1.25, to: 0.9 }, alpha: { from: 0.15, to: 0.8 }, duration: 1400, yoyo: true, repeat: -1 }),
        scene.tweens.add({ targets: title, alpha: { from: 1, to: 0.55 }, duration: 900, yoyo: true, repeat: -1 }),
      ];
      g.setVisible(false);
    }
    if (this.idleGroup) {
      const vis = !!on;
      this.idleGroup.setVisible(vis);
      for (const t of this.idleTweens) t.paused = !vis;
    }
  }

  _nextAnnouncement() {
    const item = this.annQueue.shift();
    if (!item) { this.annActive = null; return; }
    this.annActive = item;
    const colors = {
      red: ['#ff6577', 'panel_red'],
      blue: ['#65a0ff', 'panel_blue'],
      gift: ['#ffd23b', 'panel_dark'],
      match: ['#ffffff', 'panel_dark'],
      join: ['#c6d4f0', 'panel_dark'],
    };
    const [color, panel] = colors[item.kind] || colors.match;
    const text = item.text;
    this.annText.setText(text).setColor(color);
    this.annText.setAlpha(1);
    const w = Math.min(this.W - 40, this.annText.width + 60);
    this.annBanner.setTexture(panel);
    this.annBanner.setDisplaySize(w, 58);
    this.annBanner.setAlpha(0.95);
    this.annBanner.x = this.W / 2;
    this.annText.x = this.W / 2;
    this.scene.tweens.add({
      targets: [this.annBanner, this.annText],
      alpha: 0, delay: 1900, duration: 300,
      onComplete: () => {
        this.annActive = null;
        this._nextAnnouncement();
      },
    });
  }

  feedSpecial(text, team) {
    // transient floating row above the right panel
    const y = this.feedY - 30 - this.feed.length * 40;
    const t = this.scene.add.text(this.W - 30, y, text, {
      fontFamily: FONT, fontSize: '22px',
      fill: team === 'blue' ? '#8fc2ff' : '#ffab9c',
      stroke: '#04060c', strokeThickness: 4,
    }).setOrigin(1, 0.5).setDepth(139);
    this.feed.push(t);
    this.scene.tweens.add({
      targets: t, alpha: 0, delay: 2600, duration: 400,
      onComplete: () => { this.feed.shift(); t.destroy(); this.feed.forEach((f, i) => f.y = this.feedY - 30 - i * 40); },
    });
  }

  big(text, sub, color = '#ffd23b', hold = 1400) {
    this.bigText.setText(text).setColor(color).setAlpha(1).setScale(0.6);
    this.bigSub.setText(sub || '').setAlpha(sub ? 1 : 0);
    this.scene.tweens.add({ targets: this.bigText, scale: 1, duration: 260, ease: 'Back.easeOut' });
    this.scene.tweens.add({
      targets: [this.bigText, this.bigSub],
      alpha: 0, delay: hold, duration: 320,
      onComplete: () => { this.bigText.setAlpha(0); this.bigSub.setAlpha(0); },
    });
  }

  countdownTick(n) {
    this.big(String(n), '', '#ffd23b', 700);
  }

  showResults(data) {
    const g = this.resultGroup;
    const winner = data.winner;
    const cfg = this.cfg;
    this.resultTitle.setText(winner ? `${cfg.teams[winner].name} POBJEĐUJE!` : 'NEREŠENO!');
    this.resultTitle.setColor(winner === 'red' ? '#ff6577' : winner === 'blue' ? '#65a0ff' : '#c6d4f0');
    this.resultSub.setText(`KO: ${data.kos?.red || 0} - ${data.kos?.blue || 0}    ŠTETA: ${fmtK(data.damage?.red || 0)} - ${fmtK(data.damage?.blue || 0)}`);
    (data.top || []).forEach((row, i) => {
      const t = this.resultRows[i];
      if (!t) return;
      const name = (row.name || '').slice(0, 12);
      t.setText(`${i + 1}.  ${name}  ${fmtK(row.dmg)}`);
      t.setColor(row.team === 'blue' ? '#8fc2ff' : '#ffab9c');
      t.setVisible(true);
    });
    for (let i = (data.top || []).length; i < this.resultRows.length; i++) this.resultRows[i].setVisible(false);
    this.resultNext.setText('NOVI MEČ POČINJE USKORO...');
    g.setVisible(true).setAlpha(0);
    this.scene.tweens.add({ targets: g, alpha: 1, duration: 350 });
  }

  hideResults() {
    this.resultGroup.setVisible(false);
  }

  update() {
    // banner pulse
  }
}
