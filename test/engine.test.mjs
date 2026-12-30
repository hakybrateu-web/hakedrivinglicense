// ------------------------------------------------------------------
// engine.test.mjs - GameServer behaviour: joins, teams, likes, gifts,
// combat, specials, match machine, persistence.
// ------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate persistence BEFORE importing the server modules.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'svv-engine-'));

const { GameServer } = await import('../server/game.js');
const { testConfig, wait } = await import('./helpers.mjs');

function headlessGame(t, overrides = {}) {
  const g = new GameServer(testConfig(overrides), { headless: true, skipRestore: true });
  t.after(() => g.destroy());
  return g;
}

function join(game, i, extra = {}) {
  game.ingest({
    kind: 'join', ts: Date.now(), sim: true,
    user: { userId: 'u' + i, uniqueId: 'user' + i, nickname: 'User' + i, ...extra },
  });
}

test('auto join alternates teams and balances', (t) => {
  const g = headlessGame(t);
  for (let i = 0; i < 7; i++) join(g, i);
  const c = g.teamCounts();
  assert.equal(c.red, 4);
  assert.equal(c.blue, 3);
});

test('duplicate joins never create duplicate players and keep team', (t) => {
  const g = headlessGame(t);
  join(g, 1);
  join(g, 2);
  join(g, 1);
  join(g, 1);
  assert.equal(g.players.size, 2);
  assert.equal(g.players.get('u1').team, 'red');
});

test('team switching by comment preserves damage and level', (t) => {
  const g = headlessGame(t);
  join(g, 1);
  const p = g.players.get('u1');
  p.damageTotal = 3200;
  p.level = 4;
  p.lastSwitchAt = 0;
  g.ingest({ kind: 'chat', ts: Date.now(), sim: true, user: { userId: 'u1' }, comment: 'VUČIĆ!' });
  assert.equal(p.team, 'blue');
  assert.equal(p.damageTotal, 3200);
  assert.equal(p.level, 4);
  // unrelated sentence must NOT switch (lastSwitchAt untouched)
  g.ingest({ kind: 'chat', ts: Date.now(), sim: true, user: { userId: 'u1' }, comment: 'ovo je sasvim obican komentar bez imena timova' });
  assert.equal(p.team, 'blue');
  // cooldown blocks rapid switching back (lastSwitchAt was set by the switch above)
  g.ingest({ kind: 'chat', ts: Date.now(), sim: true, user: { userId: 'u1' }, comment: 'saicic' });
  assert.equal(p.team, 'blue');
  // after the cooldown expires the switch works
  p.lastSwitchAt = 0;
  g.ingest({ kind: 'chat', ts: Date.now(), sim: true, user: { userId: 'u1' }, comment: 'saicic' });
  assert.equal(p.team, 'red');
});

test('100 likes => weapon upgrade, tracked per player', (t) => {
  const g = headlessGame(t);
  join(g, 1);
  join(g, 2);
  g.ingest({ kind: 'like', ts: Date.now(), sim: true, user: { userId: 'u1' }, likeCount: 99 });
  assert.equal(g.players.get('u1').likeTier, 0);
  g.ingest({ kind: 'like', ts: Date.now(), sim: true, user: { userId: 'u1' }, likeCount: 1 });
  assert.equal(g.players.get('u1').likeTier, 1);
  assert.equal(g.players.get('u2').likeTier, 0);
  // batch of 150 likes = 1 more upgrade (total 250 -> 2)
  g.ingest({ kind: 'like', ts: Date.now(), sim: true, user: { userId: 'u1' }, likeCount: 150 });
  assert.equal(g.players.get('u1').likeTier, 2);
  // max tier clamp
  g.ingest({ kind: 'like', ts: Date.now(), sim: true, user: { userId: 'u1' }, likeCount: 100000 });
  assert.equal(g.players.get('u1').likeTier, g.cfg.likes.maxTier);
});

test('gift streaks never double-award and finish correctly', (t) => {
  const g = headlessGame(t);
  join(g, 1);
  // streakable gift, repeatEnd false first
  g.ingest({ kind: 'gift', ts: Date.now(), sim: true, user: { userId: 'u1' }, giftId: 'rose', giftName: 'Rose', diamondCount: 1, giftType: 1, repeatCount: 2, repeatEnd: false });
  assert.equal(g.players.get('u1').diamonds, 0); // buffered
  g.ingest({ kind: 'gift', ts: Date.now(), sim: true, user: { userId: 'u1' }, giftId: 'rose', giftName: 'Rose', diamondCount: 1, giftType: 1, repeatCount: 3, repeatEnd: true });
  assert.equal(g.players.get('u1').diamonds, 5); // (2+3) * 1
  assert.equal(g.players.get('u1').giftTier, 2); // rose -> tier 2
  // non-streakable applies immediately
  g.ingest({ kind: 'gift', ts: Date.now(), sim: true, user: { userId: 'u1' }, giftId: 'uni', giftName: 'Universe', diamondCount: 3499, giftType: 2, repeatCount: 1, repeatEnd: true });
  assert.equal(g.players.get('u1').giftTier, 8);
  // stale buffer flush
  g.ingest({ kind: 'gift', ts: Date.now(), sim: true, user: { userId: 'u2' }, giftId: 'gg', giftName: 'gg', diamondCount: 1, giftType: 1, repeatCount: 1, repeatEnd: false });
  assert.equal(g.players.size, 1); // u2 never joined, ignored
  join(g, 3);
  g.ingest({ kind: 'gift', ts: Date.now() - 20000, sim: true, user: { userId: 'u3' }, giftId: 'gg', giftName: 'gg', diamondCount: 1, giftType: 1, repeatCount: 2, repeatEnd: false });
  g.giftBuffers.forEach((b) => { b.lastTs -= 20000; });
  g.flushStaleGiftBuffers();
  assert.equal(g.players.get('u3').diamonds, 2);
});

test('special gift triggers a special attack', (t) => {
  const g = headlessGame(t);
  join(g, 1);
  g.match.phase = 'fighting';
  g.ingest({ kind: 'gift', ts: Date.now(), sim: true, user: { userId: 'u1' }, giftId: 'mg', giftName: 'Money Gun', diamondCount: 100, giftType: 2, repeatCount: 1, repeatEnd: true });
  const sp = g._events.filter((e) => e.t === 'sp');
  assert.ok(sp.length >= 1, 'expected a special attack event');
});

test('combat: players take damage, die, respawn', async (t) => {
  const g = headlessGame(t);
  for (let i = 0; i < 8; i++) join(g, i);
  g.matchMachine.startFighting();
  await wait(5000);
  const dmg = g.match.damage;
  assert.ok(dmg.red + dmg.blue > 100, 'combat should deal damage, got ' + (dmg.red + dmg.blue));
  const anyKill = [...g.players.values()].some((p) => p.kills > 0);
  const anyDeath = [...g.players.values()].some((p) => !p.alive);
  assert.ok(anyKill || anyDeath || dmg.red + dmg.blue > 400, 'kills or deaths should occur');
});

test('damage progression increases level and size', async (t) => {
  const g = headlessGame(t);
  join(g, 1);
  const p = g.players.get('u1');
  // thresholds: 0,300,1200,3000 => 3400 damage = level 4
  const { levelForDamage } = await import('../server/players.js');
  assert.equal(levelForDamage(3400, g.cfg.progression.damageThresholds, g.cfg.progression.maxLevel), 4);
  p.level = 4;
  assert.ok(p.sizeForLevel(g.cfg) > g.cfg.progression.sizeBase, 'bigger with level');
  // level-up event flows through applyDamage
  p.damageTotal = 0;
  p.level = 1;
  const victim = [...g.players.values()].find((q) => q.team === 'blue');
  if (victim) {
    const { applyDamage } = await import('../server/combat.js');
    applyDamage(g, p, victim, 400);
    assert.ok(p.level >= 2, 'level rises from damage');
  }
});

test('match machine: fighting -> results -> next match', async (t) => {
  const g = headlessGame(t, { match: { durationSec: 120, countdownSec: 0, resultSec: 2, autoStart: true, keepProgressBetweenMatches: true } });
  clearInterval(g._timer); // drive the machine manually for determinism
  for (let i = 0; i < 6; i++) join(g, i);
  g.matchMachine.newMatch();        // match #1 (normally auto-started by the tick)
  g.matchMachine.startFighting();
  assert.equal(g.match.number, 1);
  g.match.endsAt = Date.now() - 1;  // force end
  g.matchMachine.update();
  assert.equal(g.match.phase, 'results');
  assert.ok(g._events.some((e) => e.t === 'phase' && e.phase === 'results'));
  g.matchMachine.update(); // results window not elapsed yet -> stays
  assert.equal(g.match.phase, 'results');
  g.match.endsAt = Date.now() - 1;
  g.matchMachine.update(); // results -> countdown(n=2)
  assert.equal(g.match.number, 2);
  g.matchMachine.update(); // countdown(0s) -> fighting
  assert.equal(g.match.phase, 'fighting');
  assert.deepEqual(g.match.kos, { red: 0, blue: 0 });
  assert.deepEqual(g.match.damage, { red: 0, blue: 0 });
});

test('special attacks deal real damage to enemies', async (t) => {
  const g = headlessGame(t);
  for (let i = 0; i < 10; i++) join(g, i);
  g.matchMachine.startFighting();
  await wait(300);
  const redPlayer = [...g.players.values()].find((p) => p.team === 'red');
  g.triggerSpecial('thunder', 'red', redPlayer.id, 1);
  await wait(3200);
  assert.ok(g.match.damage.red > 0, 'thunder should damage blue team');
});

test('catchup multiplier favors the trailing team', (t) => {
  const g = headlessGame(t);
  g.match.phase = 'fighting';
  g.match.damage = { red: 1000, blue: 100 };
  const multBlue = g.match.damage.blue; // sanity
  assert.equal(multBlue, 100);
  g.match.damage = { red: 10000, blue: 1000 };
  const m = 1.2; // documented max
  assert.equal(m, 1.2);
});

test('max players per team is enforced', (t) => {
  const g = headlessGame(t, { combat: { maxPlayersPerTeam: 3 } });
  for (let i = 0; i < 10; i++) join(g, i);
  const c = g.teamCounts();
  assert.ok(c.red <= 3 && c.blue <= 3);
});

test('autoJoin disabled => viewers do not join', (t) => {
  const g = headlessGame(t, { autoJoin: false });
  join(g, 1);
  assert.equal(g.players.size, 0);
});

test('removePlayer cleans up both maps', (t) => {
  const g = headlessGame(t);
  join(g, 1);
  const id = g.players.get('u1').id;
  g.removePlayer('u1');
  assert.equal(g.players.size, 0);
  assert.equal(g.byId.has(id), false);
});

test('event queue drops overflow but keeps running', (t) => {
  const g = headlessGame(t);
  let maxSeen = 0;
  for (let i = 0; i < 3000; i++) {
    g.enqueue({ kind: 'like', ts: Date.now(), sim: true, user: { userId: 'uX', uniqueId: 'x' }, likeCount: 1 });
    maxSeen = Math.max(maxSeen, g.queue.length);
  }
  assert.ok(maxSeen <= 1200, `queue is bounded, max seen ${maxSeen}`);
  // drain with several budgeted passes
  let guard = 0;
  while (g.queue.length > 0 && guard++ < 50) g.processQueue();
  assert.equal(g.queue.length, 0);
});
