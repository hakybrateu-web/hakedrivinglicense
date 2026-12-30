// ------------------------------------------------------------------
// contract.test.mjs - server events must always have client handlers,
// and client-facing config fields must exist.
// ------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function read(...p) {
  return fs.readFileSync(path.join(ROOT, ...p), 'utf8');
}

test('every server event type has a client handler', () => {
  const server = read('server', 'game.js') + read('server', 'combat.js') + read('server', 'match.js');
  const client = read('public', 'js', 'game.js');

  const serverTypes = new Set();
  for (const m of server.matchAll(/pushEvent\(\s*\{\s*t:\s*'([a-zA-Z]+)'/g)) serverTypes.add(m[1]);

  const clientCases = new Set();
  for (const m of client.matchAll(/case '([a-zA-Z]+)'\s*:/g)) clientCases.add(m[1]);

  const missing = [...serverTypes].filter((t) => !clientCases.has(t));
  assert.deepEqual(missing, [], `client must handle: ${missing.join(', ')}`);
  assert.ok(serverTypes.size >= 15, 'sanity: plenty of event types found');
});

test('snapshot rows carry all fields the client interpolates', () => {
  const gameSrc = read('server', 'game.js');
  const clientSrc = read('public', 'js', 'game.js');
  // server pushes [id,x,y,hp,radius,tier,flags]
  assert.ok(gameSrc.includes('p.weaponTier'), 'snapshot includes weapon tier');
  assert.ok(gameSrc.includes('sizeForLevel'), 'snapshot includes radius');
  // client reads row[0..6]
  for (const i of [0, 1, 2, 3, 4, 5, 6]) {
    assert.ok(clientSrc.includes(`row[${i}]`), `client reads row[${i}]`);
  }
});

test('client vendor libraries exist and are non-trivial', () => {
  for (const f of ['vendor/phaser.min.js', 'vendor/socket.io.min.js', 'assets/background.jpg', 'assets/commander-red.jpg', 'assets/commander-blue.jpg']) {
    const st = fs.statSync(path.join(ROOT, 'public', f));
    assert.ok(st.size > 10000, `${f} present`);
  }
  for (const f of ['russo-one-latin-400-normal.woff2', 'russo-one-latin-ext-400-normal.woff2', 'russo-one-cyrillic-400-normal.woff2']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'fonts', f)), f);
  }
});

test('audio assets exist and carry licences (music, ambience, sfx)', () => {
  for (const f of ['audio/music/war_drum_march.ogg', 'audio/ambience/crowd.ogg', 'audio/sfx/approve.ogg', 'audio/sfx/arrive.ogg', 'audio/sfx/bong.ogg', 'audio/sfx/click.ogg', 'audio/sfx/desk_bell.ogg', 'audio/sfx/vehicle_pop.ogg', 'audio/sfx/car_horn.ogg']) {
    const st = fs.statSync(path.join(ROOT, 'public', 'assets', f));
    assert.ok(st.size > 2000, `${f} present`);
  }
  // every audio file the client references must exist on disk
  const sfxSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'sfx.js'), 'utf8');
  const refs = [...sfxSrc.matchAll(/'assets\/audio\/([a-z_/]+\.ogg)'/g)].map((m) => m[1]);
  assert.ok(refs.length >= 10, `sfx.js references audio files (found ${refs.length})`);
  for (const rel of refs) {
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'assets', 'audio', rel)), `referenced audio missing: ${rel}`);
  }
  for (const f of ['kenney-casino-audio-LICENSE.txt', 'kenney-interface-sounds-LICENSE.txt', 'war-drum-march-CC0.txt', 'opengameart-busy-cyberworld-crowd-CC0.txt']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'assets', 'licenses', f)), `licence file missing: ${f}`);
  }
});

test('game page exposes demo button and audio unlock wiring', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  assert.ok(html.includes('demoBtn'), 'demo button present');
  assert.ok(html.includes('sndHint'), 'audio unlock hint present');
  assert.ok(html.includes('musBtn'), 'music toggle present');
  const indexSrc = fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8');
  assert.ok(/cmd === 'demoStart'/.test(indexSrc), 'public demoStart command exists');
  assert.ok(/case 'diagnose'/.test(indexSrc), 'diagnose command exists');
});

test('plain-HTTP fallback exists (feed + admin) for proxy-hostile networks', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8');
  assert.ok(/app\.get\('\/api\/feed'/.test(src), 'GET /api/feed route');
  assert.ok(/app\.post\('\/api\/admin'/.test(src), 'POST /api/admin route');
  assert.ok(/function dispatchAdmin/.test(src), 'shared dispatchAdmin used by socket+http');
  const gameJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'game.js'), 'utf8');
  assert.ok(/startHttpFallback/.test(gameJs), 'client HTTP fallback loop');
  assert.ok(/svvAdminCmd/.test(gameJs), 'client universal admin command');
  const panel = fs.readFileSync(path.join(ROOT, 'public', 'admin', 'index.html'), 'utf8');
  assert.ok(/adminRaw/.test(panel), 'panel sends commands via HTTP fallback');
  assert.ok(/ttBtn/.test(fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')), 'on-page TikTok connect');
});

test('real commander portraits are shipped and wired into the HUD', () => {
  for (const f of ['portraits/saicic-original.jpg', 'portraits/vucic-original.jpg']) {
    const st = fs.statSync(path.join(ROOT, 'public', 'assets', f));
    assert.ok(st.size > 15000, `${f} present (original photo)`);
  }
  const gameJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'game.js'), 'utf8');
  assert.ok(/portraits\/saicic-original\.jpg/.test(gameJs), 'preload uses the real photo');
  assert.ok(/portraits\/vucic-original\.jpg/.test(gameJs), 'preload uses the real photo');
  assert.ok(/cmd_red_round/.test(gameJs), 'circular portrait crop built');
  const ui = fs.readFileSync(path.join(ROOT, 'public', 'js', 'ui.js'), 'utf8');
  assert.ok(/RED TEAM/.test(ui), 'SAICIC — RED TEAM label');
  assert.ok(/BLUE TEAM/.test(ui), 'VUCIC — BLUE TEAM label');
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'game.default.json'), 'utf8'));
  assert.equal(cfg.teams.red.name, 'SAICIC');
  assert.equal(cfg.teams.blue.name, 'VUCIC');
});

test('stream view hides operator controls; admin view is opt-in', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  assert.ok(/admin=1/.test(html), 'admin view gated by ?admin=1');
  assert.ok(/demoBtn.*adminBtn|demoBtn', 'adminBtn'/.test(html) || /\['demoBtn', 'adminBtn', 'ttBtn', 'netChip'\]/.test(html), 'operator controls hidden in stream view');
  const server = fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8');
  assert.ok(/DEMO GLEDAOCI UKLONJENI/.test(server), 'demo bots removed when real LIVE connects');
});

test('idle attract mode, initials fallback and screen shake exist', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'public', 'js', 'ui.js'), 'utf8');
  assert.ok(/showIdle/.test(ui), 'idle attract overlay');
  assert.ok(/ČEKAJU GLEDAOCI/.test(ui), 'idle waiting text');
  const tex = fs.readFileSync(path.join(ROOT, 'public', 'js', 'textures.js'), 'utf8');
  assert.ok(/initials/.test(tex), 'initials avatar fallback');
  const gameJs = fs.readFileSync(path.join(ROOT, 'public', 'js', 'game.js'), 'utf8');
  assert.ok(/shake\(/.test(gameJs), 'screen shake juice');
  assert.ok(/ELIMINISAO PROTIVNIKA/.test(gameJs), 'KO notification');
  assert.ok(/UPGRADE!/.test(gameJs), 'upgrade notification');
  assert.ok(/NEW LEVEL!/.test(gameJs), 'level notification');
});

test('config exposes every knob the admin panel edits', () => {
  const cfg = JSON.parse(read('config', 'game.default.json'));
  assert.ok(cfg.teams.red.name && cfg.teams.blue.name);
  assert.ok(Array.isArray(cfg.progression.damageThresholds));
  assert.ok(Array.isArray(cfg.gifts.byDiamonds));
  assert.ok(typeof cfg.gifts.byName === 'object');
  assert.ok(cfg.match.durationSec > 0 && cfg.likes.threshold === 100);
  assert.ok(['missile', 'bulletstorm', 'thunder', 'tornado', 'firelotus', 'meteor', 'dragonpalm', 'healshield', 'combo']
    .every((k) => cfg.specials[k]), 'all specials defined');
  assert.ok(cfg.weapons.length >= 9, '9 weapon tiers');
  // every special mapped somewhere in the gift legend or byDiamonds
  const mapped = new Set();
  for (const l of cfg.gifts.legend || []) mapped.add(l.special);
  for (const d of cfg.gifts.byDiamonds || []) if (d.special) mapped.add(d.special);
  for (const v of Object.values(cfg.gifts.byName || {})) if (v.special) mapped.add(v.special);
  for (const s of Object.keys(cfg.specials)) {
    if (s === 'combo') continue; // combo is composed of others
    assert.ok(mapped.has(s), `special ${s} reachable via gift mapping`);
  }
});
