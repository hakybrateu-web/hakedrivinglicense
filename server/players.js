// ------------------------------------------------------------------
// players.js - player model + damage/like/gift progression rules
// ------------------------------------------------------------------

let NEXT_ID = 1;
export function resetIdCounter() { NEXT_ID = 1; }

/** Fold Serbian diacritics + lowercase for keyword matching. */
export function normalizeText(s) {
  if (!s) return '';
  return String(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/č/g, 'c').replace(/ć/g, 'c').replace(/š/g, 's')
    .replace(/ž/g, 'z').replace(/đ/g, 'dj')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Match a chat comment against team-switch keywords (strict, no partial sentences). */
export function matchTeamKeyword(comment, keywords) {
  const norm = normalizeText(comment);
  if (!norm) return false;
  for (const kw of keywords) {
    const k = normalizeText(kw);
    if (!k) continue;
    // exact match, or keyword + at most a short tail like "na crvene" is NOT allowed,
    // but "saicic!!", "saicic :)" (trailing symbols) are allowed.
    if (norm === k) return true;
  }
  // allow trailing punctuation/emoji remnants: "saicic x" style short appends
  const tokens = norm.split(' ');
  if (tokens.length === 2 && tokens[0] && keywords.some((kw) => normalizeText(kw) === tokens[0]) && tokens[1].length <= 3) {
    return true;
  }
  return false;
}

export class Player {
  constructor({ userId, uniqueId, nickname, team, sim = false }) {
    this.id = NEXT_ID++;              // short numeric id used in snapshots
    this.userId = String(userId);     // stable TikTok user id (dedupe key)
    this.uniqueId = uniqueId;
    this.nickname = nickname || uniqueId;
    this.team = team;                 // 'red' | 'blue'
    this.sim = sim;                   // true => created by the simulator

    // TikTok profile picture
    this.avatarUrl = null;            // original CDN url
    this.avatarFile = null;           // cached local file name (served by /avatars/)

    // progression (persists across matches within a session)
    this.damageTotal = 0;             // cumulative damage dealt (all matches)
    this.damageMatch = 0;             // damage dealt this match
    this.kills = 0;                   // eliminations
    this.level = 1;
    this.likeTier = 0;                // weapon tier earned through likes
    this.giftTier = 0;                // weapon tier earned through gifts
    this.likes = 0;                   // accumulated likes
    this.likesSeenUpgrades = 0;       // how many threshold upgrades were already granted
    this.diamonds = 0;                // diamonds sent (session)

    // combat state (per match)
    this.hp = 100;
    this.maxHp = 100;
    this.x = 0;
    this.y = 0;
    this.spawnX = 0;
    this.spawnY = 0;
    this.targetX = 0;
    this.targetY = 0;
    this.cooldownUntil = 0;
    this.respawnAt = 0;
    this.alive = true;
    this.shieldUntil = 0;
    this.rateBoostUntil = 0;
    this.rateBoostMult = 1;
    this.active = false;              // in the current match (respawned/joined)
    this.lastSwitchAt = 0;
    this.joinedAt = Date.now();
  }

  get weaponTier() {
    return Math.max(this.likeTier, this.giftTier);
  }

  sizeForLevel(cfg) {
    const p = cfg.progression;
    return Math.min(p.sizeBase + (this.level - 1) * p.sizePerLevel, p.sizeMax);
  }
}

/** Damage -> level (index into thresholds, 1-based level). */
export function levelForDamage(damage, thresholds, maxLevel) {
  let lvl = 1;
  for (let i = 0; i < thresholds.length; i++) {
    if (damage >= thresholds[i]) lvl = i + 1;
  }
  return Math.min(lvl, maxLevel);
}

/** How many like-threshold upgrades a like count grants. */
export function likeUpgradesFor(totalLikes, threshold) {
  if (threshold <= 0) return 0;
  return Math.floor(totalLikes / threshold);
}

/** Resolve a TikTok gift payload -> {name, diamonds, count, streakable, finished}. */
export function normalizeGiftEvent(data) {
  const gift = data.gift || {};
  const ext = data.extendedGiftInfo || data.extended_gift_info || {};
  const name =
    data.giftName ||
    gift.gift_name ||
    gift.name ||
    ext.gift_name ||
    ext.name ||
    (data.giftId != null ? `gift_${data.giftId}` : 'gift');
  const diamonds = Number(
    data.diamondCount ?? gift.diamond_count ?? ext.diamond_count ?? ext.diamondCount ?? 0
  );
  const giftType = Number(data.giftType ?? gift.gift_type ?? gift.type ?? 0);
  // giftType 1 = streakable repeatable gift
  const streakable = giftType === 1;
  const repeatEnd = data.repeatEnd ?? gift.repeat_end ?? true;
  const count = Math.max(1, Number(data.repeatCount ?? gift.repeat_count ?? 1));
  return { name: String(name), diamonds, count, streakable, finished: !streakable || !!repeatEnd };
}

/** Pick the weapon tier + special attack for a gift. */
export function resolveGiftReward(name, diamonds, giftsCfg) {
  const key = normalizeText(name);
  for (const [k, v] of Object.entries(giftsCfg.byName || {})) {
    if (normalizeText(k) === key) return { tier: v.tier || 0, special: v.special || null, matched: 'name' };
  }
  const table = [...(giftsCfg.byDiamonds || [])].sort((a, b) => b.minDiamonds - a.minDiamonds);
  for (const row of table) {
    if (diamonds >= row.minDiamonds) {
      return { tier: row.tier || 0, special: row.special || null, matched: 'diamonds' };
    }
  }
  return { tier: 1, special: null, matched: 'fallback' };
}
