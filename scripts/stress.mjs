// ------------------------------------------------------------------
// stress.mjs - 150+ viewer load test of the server simulation.
//
//   node scripts/stress.mjs            (uses the default config)
//   node scripts/stress.mjs --viewers 200 --seconds 30
//
// Boots a headless GameServer, joins N simulated viewers, floods
// likes/gifts and reports FPS-equivalent tick timing + memory.
// ------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'svv-stress-'));

const { GameServer } = await import(path.join(ROOT, 'server', 'game.js'));
const { Simulator } = await import(path.join(ROOT, 'server', 'simulator.js'));

const args = process.argv.slice(2);
function argValue(name, def) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : def;
}

const VIEWERS = argValue('--viewers', 150);
const SECONDS = argValue('--seconds', 20);

const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'game.default.json'), 'utf8'));
cfg.combat.tickMs = 100;
cfg.match.countdownSec = 0;

console.log(`\n== STRESS TEST == viewers: ${VIEWERS}, duration: ${SECONDS}s, tick: ${cfg.combat.tickMs}ms\n`);

const game = new GameServer(cfg, { headless: true, skipRestore: true });
const sim = new Simulator(game);
game.simulatorRef = sim;

const tickTimes = [];
let lastTick = Date.now();
const origTick = game.tick.bind(game);
game.tick = () => {
  const t0 = process.hrtime.bigint();
  origTick();
  const t1 = process.hrtime.bigint();
  const now = Date.now();
  tickTimes.push({ delta: now - lastTick, work: Number(t1 - t0) / 1e6 });
  lastTick = now;
};

console.log('Phase 1: mass joining...');
sim.start({ viewers: VIEWERS, joinIntervalMs: 30, likeChance: 0.9, giftChance: 0.25, switchChance: 0.1 });
sim.joinMany(30); // burst join

await new Promise((r) => setTimeout(r, SECONDS * 1000));

// ---- report ----
const deltas = tickTimes.slice(100).map((t) => t.delta); // skip warmup
const work = tickTimes.slice(100).map((t) => t.work);
const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const p95 = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length * 0.95)] || 0; };

console.log('\n---- RESULTS ----');
console.log(`players joined:      ${game.players.size}`);
console.log(`team split:          ${JSON.stringify(game.teamCounts())}`);
console.log(`match phase:         ${game.match.phase}`);
console.log(`KOs:                 ${JSON.stringify(game.match.kos)}`);
console.log(`total damage:        ${Math.round(game.match.damage.red + game.match.damage.blue)}`);
console.log(`likes processed:     ${game.likeStats.total}`);
console.log(`gifts buffered:      ${game.giftBuffers.size}`);
console.log(`tick interval avg:   ${avg(deltas).toFixed(1)}ms (target ${cfg.combat.tickMs}ms)`);
console.log(`tick interval p95:   ${p95(deltas).toFixed(1)}ms`);
console.log(`tick work avg:       ${avg(work).toFixed(2)}ms`);
console.log(`tick work p95:       ${p95(work).toFixed(2)}ms`);
console.log(`memory (heap used):  ${(process.memoryUsage().heapUsed / 1048576).toFixed(1)} MB`);
console.log(`events dropped:      ${game._dropped || 0}`);

const levelCounts = {};
for (const p of game.players.values()) levelCounts[p.level] = (levelCounts[p.level] || 0) + 1;
console.log(`level distribution:  ${JSON.stringify(levelCounts)}`);
const tierCounts = {};
for (const p of game.players.values()) tierCounts[p.weaponTier] = (tierCounts[p.weaponTier] || 0) + 1;
console.log(`weapon tiers:        ${JSON.stringify(tierCounts)}`);

console.log('\nVerdict:', avg(deltas) < cfg.combat.tickMs * 1.5 && avg(work) < 25
  ? 'PASS - server keeps up with 150+ viewers'
  : 'WARN - tick overruns, reduce quality settings or players');

sim.stop();
game.destroy();
console.log('');
