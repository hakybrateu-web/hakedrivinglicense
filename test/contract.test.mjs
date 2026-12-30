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
