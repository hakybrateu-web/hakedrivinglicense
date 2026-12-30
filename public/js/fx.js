// ------------------------------------------------------------------
// fx.js - pooled visual effects: bullets, explosions, damage numbers,
// special attack visuals, screen shake. Everything is object-pooled
// so a 150-player battle never allocates per frame.
// ------------------------------------------------------------------

import {
  makeCircle, makeRing, makeGlow, makeBullet, makeMissile, makeMeteor,
  makeBolt, makeTornado, makeLotus, makeShieldBubble, makeStar,
} from './textures.js?v=25';

const TEAM_COLORS = { red: 0xff3b4e, blue: 0x2f7bff };

export class FxLayer {
  constructor(scene, cfg, quality) {
    this.scene = scene;
    this.cfg = cfg;
    this.quality = quality; // shared object {low: bool}
    this.w = cfg.combat.arenaWidth;
    this.h = cfg.combat.arenaHeight;

    // ---- textures ----
    makeBullet(scene, 'bullet_red', 0xff5b6b);
    makeBullet(scene, 'bullet_blue', 0x5b9bff);
    makeCircle(scene, 'spark_red', 6, 0xffd23b);
    makeCircle(scene, 'spark_blue', 6, 0x9fd4ff);
    makeCircle(scene, 'spark_white', 5, 0xffffff);
    makeCircle(scene, 'smoke', 12, 0x8a8f98, 0.35);
    makeRing(scene, 'boomring', 64, 8, 0xffffff);
    makeGlow(scene, 'boomglow_red', 90, '#ff5b3b');
    makeGlow(scene, 'boomglow_blue', 90, '#4b7bff');
    makeGlow(scene, 'boomglow_orange', 110, '#ff9a3b');
    makeMissile(scene, 'missile');
    makeMeteor(scene, 'meteor');
    makeBolt(scene, 'bolt');
    makeTornado(scene, 'tornado');
    makeLotus(scene, 'lotus');
    makeShieldBubble(scene, 'shield');
    makeStar(scene, 'star', 26, 0xffd23b);

    // ---- pools ----
    this.bullets = this._pool('bullet_pool', 'bullet_red', 260);
    this.booms = this._pool('boom_pool', 'boomring', 40);
    this.glows = this._pool('glow_pool', 'boomglow_orange', 24);
    this.sparks = this._pool('spark_pool', 'spark_white', 200);
    this.dmgTexts = this._poolText('dmg_pool', 28);
    this.missiles = this._pool('missile_pool', 'missile', 16);
    this.meteors = this._pool('meteor_pool', 'meteor', 24);
    this.bolts = this._pool('bolt_pool', 'bolt', 12);
    this.shields = this._pool('shield_pool', 'shield', 60);
    this.banners = []; // special FX overlays (tornado, lotus...)

    scene.events.on('shutdown', () => this.destroy());
  }

  _pool(key, texture, count) {
    const group = this.scene.add.group();
    for (let i = 0; i < count; i++) {
      const img = this.scene.add.image(-9999, -9999, texture);
      img.setActive(false).setVisible(false).setDepth(60);
      group.add(img);
    }
    this[key] = group;
    return group;
  }

  _poolText(key, count) {
    const group = this.scene.add.group();
    for (let i = 0; i < count; i++) {
      const t = this.scene.add.text(-9999, -9999, '', {
        fontFamily: 'Russo One, Arial, sans-serif',
        fontSize: '26px', fill: '#ffffff', stroke: '#000000', strokeThickness: 4,
      });
      t.setOrigin(0.5).setActive(false).setVisible(false).setDepth(80);
      group.add(t);
    }
    this[key] = group;
    return group;
  }

  _grab(pool, texture) {
    const obj = pool.getFirstDead(false);
    if (!obj) return null;
    if (texture && obj.texture.key !== texture) obj.setTexture(texture);
    obj.setActive(true).setVisible(true).setAlpha(1).setScale(1).clearTint();
    obj.setPosition(-9999, -9999);
    return obj;
  }

  // ----------------------------------------------------------------
  // Shots
  // ----------------------------------------------------------------
  shot(ev, weapons) {
    if (this.quality.low && Math.random() < 0.5) return;
    const w = (weapons && (weapons[ev.w] || weapons[0])) || { speed: 500 };
    const team = ev.team || 'red';
    const b = this._grab(this.bullets, team === 'blue' ? 'bullet_blue' : 'bullet_red');
    if (!b) return;
    b.setDepth(55);
    b.setPosition(ev.x1, ev.y1);
    b.setRotation(Math.atan2(ev.y2 - ev.y1, ev.x2 - ev.x1) + Math.PI / 2);
    const dist = Phaser.Math.Distance.Between(ev.x1, ev.y1, ev.x2, ev.y2) || 1;
    const dur = Math.max(70, (dist / (w.speed || 500)) * 1000);
    this.scene.tweens.add({
      targets: b,
      x: ev.x2, y: ev.y2,
      duration: dur,
      onComplete: () => {
        b.setActive(false).setVisible(false).setPosition(-9999, -9999);
        if (ev.a) this.explosion(ev.x2, ev.y2, 34, team, 0.7);
        else this.impactSpark(ev.x2, ev.y2, team);
      },
    });
  }

  impactSpark(x, y, team) {
    if (this.quality.low) return;
    const s = this._grab(this.sparks, team === 'blue' ? 'spark_blue' : 'spark_red');
    if (!s) return;
    s.setPosition(x, y).setScale(1).setAlpha(0.95);
    this.scene.tweens.add({
      targets: s, scale: 1.8, alpha: 0, duration: 160,
      onComplete: () => { s.setActive(false).setVisible(false).setPosition(-9999, -9999); },
    });
  }

  // ----------------------------------------------------------------
  // Explosions
  // ----------------------------------------------------------------
  explosion(x, y, r = 40, team = 'red', strength = 1) {
    const ring = this._grab(this.booms, 'boomring');
    if (ring) {
      ring.setPosition(x, y).setScale((r / 64) * 0.6);
      ring.setTint(team === 'blue' ? 0x7fb4ff : 0xffb090);
      this.scene.tweens.add({
        targets: ring, scale: (r / 64) * 1.6, alpha: 0,
        duration: 300 + strength * 120,
        onComplete: () => { ring.setActive(false).setVisible(false).setPosition(-9999, -9999); },
      });
    }
    if (strength > 0.8) {
      const glow = this._grab(this.glows, strength > 1.5 ? 'boomglow_orange' : team === 'blue' ? 'boomglow_blue' : 'boomglow_red');
      if (glow) {
        glow.setPosition(x, y).setScale(r / 60).setAlpha(0.9 * strength);
        this.scene.tweens.add({
          targets: glow, alpha: 0, scale: (r / 60) * 1.4, duration: 380,
          onComplete: () => { glow.setActive(false).setVisible(false).setPosition(-9999, -9999); },
        });
      }
      this.sparksBurst(x, y, team, Math.round(6 * strength));
    }
    if (strength >= 1.6) this.scene.cameras.main.shake(180, 0.004 * strength);
  }

  sparksBurst(x, y, team, n = 6) {
    if (this.quality.low) n = Math.ceil(n / 2);
    for (let i = 0; i < n; i++) {
      const s = this._grab(this.sparks, team === 'blue' ? 'spark_blue' : 'spark_red');
      if (!s) return;
      const a = Math.random() * Math.PI * 2;
      const d = 20 + Math.random() * 46;
      s.setPosition(x, y).setScale(0.7 + Math.random() * 0.7);
      this.scene.tweens.add({
        targets: s,
        x: x + Math.cos(a) * d, y: y + Math.sin(a) * d,
        alpha: 0, duration: 300 + Math.random() * 220,
        onComplete: () => { s.setActive(false).setVisible(false).setPosition(-9999, -9999); },
      });
    }
  }

  // ----------------------------------------------------------------
  // Damage numbers
  // ----------------------------------------------------------------
  damageNumber(id, n, viewGetter) {
    if (this.quality.low) return;
    const t = this._grab(this.dmgTexts);
    if (!t) return;
    const view = viewGetter(id);
    if (!view) { t.setActive(false).setVisible(false); return; }
    t.setText('-' + n)
      .setColor(view.team === 'blue' ? '#9fc6ff' : '#ffb3a0')
      .setPosition(view.x, view.y - view.radius - 8)
      .setAlpha(1).setScale(1);
    this.scene.tweens.add({
      targets: t, y: t.y - 60, alpha: 0, duration: 650,
      onComplete: () => { t.setActive(false).setVisible(false).setPosition(-9999, -9999); },
    });
  }

  // ----------------------------------------------------------------
  // Special attacks
  // ----------------------------------------------------------------
  specialStart(ev) {
    const kind = ev.k;
    const team = ev.team;
    if (kind === 'bulletstorm') { this.muzzleStorm(team, ev.dur); return; }
    if (kind === 'healshield') { this.healWave(team, ev.dur); return; }
    if (kind === 'combo') return; // composed of others
    if (kind === 'tornado') { this.tornadoFx(team, ev.dur); return; }
    if (kind === 'firelotus') { this.lotusFx(team); return; }
    if (kind === 'dragonpalm') { this.palmFx(team, ev.dur); return; }
    // missile / thunder / meteor: strikes arrive as boom events; add a
    // sky flash for thunder so the audience sees what is coming.
    if (kind === 'thunder') this.skyFlash(team, ev.dur);
  }

  skyFlash(team, dur) {
    const g = this.scene.add.rectangle(this.w / 2, this.h / 2, this.w, this.h, team === 'blue' ? 0x2f7bff : 0xff3b4e, 0)
      .setDepth(120).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.chain({
      targets: g,
      tweens: [
        { alpha: 0.22, duration: 120, yoyo: true, hold: 40, repeat: 1 },
        { alpha: 0, duration: 300 },
      ],
      onComplete: () => g.destroy(),
    });
    void dur;
  }

  muzzleStorm(team, dur) {
    // rapid-fire glow under every player of the team
    const until = this.scene.time.now + dur;
    this.stormUntil = this.stormUntil || {};
    this.stormUntil[team] = until;
  }

  healWave(team, dur) {
    const banner = this.scene.add.image(this.w / 2, this.h / 2, 'shield')
      .setScale(this.w / 100).setAlpha(0).setDepth(70).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({ targets: banner, alpha: 0.5, duration: 400, yoyo: true });
    this.scene.time.delayedCall(dur - 400, () => {
      this.scene.tweens.add({ targets: banner, alpha: 0, duration: 400, onComplete: () => banner.destroy() });
    });
  }

  tornadoFx(team, dur) {
    const x = team === 'red' ? this.w * 0.75 : this.w * 0.25;
    const s = this.scene.add.image(x, this.h / 2, 'tornado')
      .setDepth(90).setScale(1.4).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.95);
    this.scene.tweens.add({ targets: s, angle: 360 * 3, duration: dur, onComplete: () => s.destroy() });
    this.scene.tweens.add({ targets: s, y: this.h / 2 - 60, duration: dur / 2, yoyo: true });
    const t = this.scene.add.text(this.w / 2, 340, 'TORNADO!', {
      fontFamily: 'Russo One, Arial', fontSize: '54px', fill: '#bfeaff', stroke: '#0a2030', strokeThickness: 8,
    }).setOrigin(0.5).setDepth(130).setAlpha(0);
    this.scene.tweens.add({ targets: t, alpha: 1, duration: 200, yoyo: true, hold: 900, onComplete: () => t.destroy() });
  }

  lotusFx(team) {
    const x = team === 'red' ? this.w * 0.75 : this.w * 0.25;
    const s = this.scene.add.image(x, this.h / 2, 'lotus')
      .setDepth(92).setScale(0.4).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.9);
    this.scene.tweens.add({
      targets: s, scale: 7, alpha: 0, duration: 1100, ease: 'Cubic.easeOut',
      onComplete: () => { s.destroy(); this.explosion(x, this.h / 2, 200, team, 2.2); },
    });
  }

  palmFx(team, dur) {
    const y = this.h / 2;
    const from = team === 'red' ? -150 : this.w + 150;
    const to = team === 'red' ? this.w * 0.7 : this.w * 0.3;
    const glow = this.scene.add.image(from, y, 'boomglow_orange')
      .setDepth(91).setScale(3).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({
      targets: glow, x: to, duration: 380, ease: 'Cubic.easeIn',
      onComplete: () => {
        this.explosion(to, y, 180, team, 2);
        this.scene.tweens.add({ targets: glow, alpha: 0, scale: 5, duration: 300, onComplete: () => glow.destroy() });
      },
    });
    void dur;
  }

  missileStrike(team, tx, ty, cb) {
    const m = this._grab(this.missiles, 'missile');
    if (!m) { cb?.(); return; }
    const startX = team === 'red' ? this.w * 0.06 : this.w * 0.94;
    const startY = this.h * 0.28;
    m.setPosition(startX, startY).setRotation(Math.atan2(ty - startY, tx - startX) + Math.PI / 2);
    this.scene.tweens.add({
      targets: m, x: tx, y: ty, duration: 550, ease: 'Quad.easeIn',
      onComplete: () => {
        m.setActive(false).setVisible(false).setPosition(-9999, -9999);
        this.explosion(tx, ty, 60, team, 1.6);
        cb?.();
      },
    });
    // smoke trail
    for (let i = 0; i < 4; i++) {
      const s = this._grab(this.sparks, 'spark_white');
      if (!s) break;
      s.setPosition(startX, startY).setScale(0.8).setAlpha(0.5);
      const p = 0.2 * (i + 1);
      this.scene.tweens.add({
        targets: s,
        x: Phaser.Math.Linear(startX, tx, p), y: Phaser.Math.Linear(startY, ty, p),
        alpha: 0, duration: 480, onComplete: () => { s.setActive(false).setVisible(false).setPosition(-9999, -9999); },
      });
    }
  }

  meteorStrike(team, tx, ty) {
    const m = this._grab(this.meteors, 'meteor');
    if (!m) return;
    const sx = tx + (team === 'red' ? 150 : -150);
    m.setPosition(sx, ty - 320).setRotation(2.4).setDepth(94);
    this.scene.tweens.add({
      targets: m, x: tx, y: ty, duration: 420, ease: 'Quad.easeIn',
      onComplete: () => {
        m.setActive(false).setVisible(false).setPosition(-9999, -9999);
        this.explosion(tx, ty, 70, team, 1.8);
      },
    });
  }

  thunderStrike(team, tx, ty) {
    const b = this._grab(this.bolts, 'bolt');
    if (!b) return;
    b.setPosition(tx, ty - 210).setDepth(95).setAlpha(0).setScale(1.4).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({
      targets: b, alpha: 1, duration: 60, yoyo: true, hold: 60,
      onComplete: () => { b.setActive(false).setVisible(false).setPosition(-9999, -9999); },
    });
    this.explosion(tx, ty, 80, team, 1.7);
    this.scene.cameras.main.flash(90, team === 'blue' ? 120 : 200, 120, team === 'blue' ? 200 : 120);
  }

  boom(ev) {
    const team = ev.team || 'red';
    const kind = ev.k;
    if (kind === 'thunder') { this.thunderStrike(team, ev.x, ev.y); return; }
    if (kind === 'meteor') {
      this.meteorStrike(team, ev.x, ev.y);
      return;
    }
    if (kind === 'missile' || kind === 'combo' || kind === 'firelotus' || kind === 'dragonpalm') {
      this.explosion(ev.x, ev.y, ev.r || 60, team, 1.7);
      return;
    }
    this.explosion(ev.x, ev.y, ev.r || 50, team, 1.2);
  }

  beam(ev) {
    const team = ev.team || 'red';
    const g = this.scene.add.rectangle(team === 'red' ? this.w * 0.72 : this.w * 0.28, ev.y, this.w * 0.55, 60, team === 'blue' ? 0x4b7bff : 0xff9a3b, 0.85)
      .setDepth(96).setBlendMode(Phaser.BlendModes.ADD);
    this.scene.tweens.add({ targets: g, alpha: 0, scaleY: 2.4, duration: 420, onComplete: () => g.destroy() });
    this.explosion(ev.x, ev.y, ev.r || 110, team, 1.5);
  }

  heal(ev) {
    this.healWave(ev.team, 2200);
    for (let i = 0; i < 14; i++) {
      const s = this._grab(this.sparks, 'spark_white');
      if (!s) break;
      const x = ev.team === 'red' ? this.w * 0.25 : this.w * 0.75;
      s.setPosition(x + (Math.random() - 0.5) * 380, this.h / 2 + (Math.random() - 0.5) * 700)
        .setTint(0x7bff9a).setScale(1);
      this.scene.tweens.add({
        targets: s, y: '-=90', alpha: 0, duration: 700,
        onComplete: () => { s.setActive(false).setVisible(false).setPosition(-9999, -9999); },
      });
    }
  }

  levelUp(x, y) {
    const s = this._grab(this.sparks, 'spark_white');
    if (!s) return;
    s.setTexture('star').setPosition(x, y).setScale(1.2).setTint(0xffd23b);
    this.scene.tweens.add({
      targets: s, y: y - 70, alpha: 0, scale: 1.8, duration: 800,
      onComplete: () => { s.setActive(false).setVisible(false).setPosition(-9999, -9999); },
    });
  }

  upgradeGlow(view, team) {
    if (!view) return;
    const ring = this._grab(this.booms, 'boomring');
    if (!ring) return;
    ring.setTexture('boomring');
    ring.setPosition(view.x, view.y).setScale(view.radius / 40).setTint(team === 'blue' ? 0x66aaff : 0xff9966);
    this.scene.tweens.add({
      targets: ring, scale: view.radius / 18, alpha: 0, duration: 500,
      onComplete: () => { ring.setActive(false).setVisible(false).setPosition(-9999, -9999); },
    });
  }

  respawnFx(x, y, team) {
    const ring = this._grab(this.booms, 'boomring');
    if (!ring) return;
    ring.setPosition(x, y).setScale(0.4).setTint(team === 'blue' ? 0x2f7bff : 0xff3b4e);
    this.scene.tweens.add({
      targets: ring, scale: 1.6, alpha: 0, duration: 420,
      onComplete: () => { ring.setActive(false).setVisible(false).setPosition(-9999, -9999); },
    });
  }

  update() {
    // bulletstorm muzzle glow handled via player views (rateBoost flag)
  }

  destroy() {
    // pools are children of the scene; Phaser cleans them on shutdown
  }
}
