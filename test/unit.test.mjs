// ------------------------------------------------------------------
// unit.test.mjs - pure logic: keywords, likes, gifts, progression
// ------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeText, matchTeamKeyword, likeUpgradesFor, normalizeGiftEvent,
  resolveGiftReward, levelForDamage, Player,
} from '../server/players.js';

test('normalizeText folds serbian diacritics and case', () => {
  assert.equal(normalizeText('VUČIĆ!!!'), 'vucic');
  assert.equal(normalizeText('ŠAičić'), 'saicic');
  assert.equal(normalizeText('  Žđ  '), 'zdj');
});

test('team switch keywords match strict comment variants', () => {
  const red = ['saicic', 'crveni', 'red'];
  const blue = ['vucic', 'plavi', 'blue'];
  assert.equal(matchTeamKeyword('saicic', red), true);
  assert.equal(matchTeamKeyword('SAICIC!', red), true); // trailing punctuation tolerated
  assert.equal(matchTeamKeyword('SAIČIĆ', red), true);
  assert.equal(matchTeamKeyword('VUČIĆ :)', blue), true); // emoji tolerated
  assert.equal(matchTeamKeyword('idem na crvene jer je bolji tim saicic x', red), false);
  assert.equal(matchTeamKeyword('vucic je najbolji predsednik i dalje', blue), false);
  assert.equal(matchTeamKeyword('saicic x', red), true); // short tail allowed
  assert.equal(matchTeamKeyword('plavi', blue), true);
});

test('like upgrades accumulate every threshold', () => {
  assert.equal(likeUpgradesFor(99, 100), 0);
  assert.equal(likeUpgradesFor(100, 100), 1);
  assert.equal(likeUpgradesFor(250, 100), 2);
  assert.equal(likeUpgradesFor(1000, 100), 10);
});

test('normalizeGiftEvent handles streakable + repeatEnd', () => {
  const ev = normalizeGiftEvent({
    giftId: 5, giftName: 'Rose', diamondCount: 1, giftType: 1,
    repeatCount: 4, repeatEnd: true,
  });
  assert.equal(ev.name, 'Rose');
  assert.equal(ev.diamonds, 1);
  assert.equal(ev.count, 4);
  assert.equal(ev.streakable, true);
  assert.equal(ev.finished, true);

  const mid = normalizeGiftEvent({ giftId: 5, giftName: 'Rose', diamondCount: 1, giftType: 1, repeatCount: 2, repeatEnd: false });
  assert.equal(mid.finished, false);

  const oneShot = normalizeGiftEvent({ giftId: 9, giftName: 'Universe', diamondCount: 3499, giftType: 2, repeatCount: 1 });
  assert.equal(oneShot.finished, true);
  assert.equal(oneShot.streakable, false);
});

test('resolveGiftReward prefers name match over diamonds', () => {
  const cfg = {
    byName: { rose: { tier: 2, special: null } },
    byDiamonds: [{ minDiamonds: 1, tier: 6, special: 'missile' }],
  };
  const r = resolveGiftReward('ROSE', 1, cfg);
  assert.equal(r.tier, 2);
  assert.equal(r.matched, 'name');
  const r2 = resolveGiftReward('unknown-gift', 100, cfg);
  assert.equal(r2.tier, 6);
  assert.equal(r2.special, 'missile');
  const r3 = resolveGiftReward('unknown-gift', 0, cfg);
  assert.equal(r3.tier, 1);
});

test('levelForDamage maps thresholds', () => {
  const th = [0, 300, 1200, 3000, 6000];
  assert.equal(levelForDamage(0, th, 15), 1);
  assert.equal(levelForDamage(299, th, 15), 1);
  assert.equal(levelForDamage(300, th, 15), 2);
  assert.equal(levelForDamage(6000, th, 15), 5);
  assert.equal(levelForDamage(999999, th, 6), 5); // capped by threshold table
  assert.equal(levelForDamage(6000, th, 3), 3);   // maxLevel caps harder
});

test('weaponTier is the max of like and gift tiers', () => {
  const cfg = { progression: { sizeBase: 34, sizePerLevel: 3, sizeMax: 80 } };
  const p = new Player({ userId: 'x', uniqueId: 'x', nickname: 'x', team: 'red' });
  p.likeTier = 2;
  p.giftTier = 5;
  assert.equal(p.weaponTier, 5);
  p.giftTier = 1;
  assert.equal(p.weaponTier, 2);
  p.level = 4;
  assert.equal(p.sizeForLevel(cfg), 34 + 3 * 3);
});
