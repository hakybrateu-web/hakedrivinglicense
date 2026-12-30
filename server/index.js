// ------------------------------------------------------------------
// index.js - HTTP server, Socket.IO wiring and the admin REST API.
//
//   /            -> Phaser game (vertical 9:16)
//   /admin       -> mobile admin panel
//   /avatars/*   -> cached TikTok profile pictures
//   /api/*       -> admin REST API (PIN protected)
//
// The TikTok connection lives HERE on the backend. Browsers only get
// sanitized game events via Socket.IO - no TikTok internals, no secrets.
// ------------------------------------------------------------------

import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

import { config, ROOT_DIR } from './config.js';
import { GameServer } from './game.js';
import { TikTokManager } from './tiktok.js';
import { Simulator } from './simulator.js';
import { avatarStaticMiddleware } from './avatars.js';

// PORT=0 means "pick an ephemeral port" (used by the test-suite);
// anything else (3000 default) is used as-is.
const PORT = config.get().server.port ?? 3000;
const UPLOAD_DIR = path.join(ROOT_DIR, 'public', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
app.use(express.json({ limit: '6mb' }));
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: true },
  maxHttpBufferSize: 2e6,
  // Short ping cycle: long-poll responses return within ~8s so they
  // survive mobile-carrier and preview proxies that kill idle requests.
  pingInterval: 8000,
  pingTimeout: 6000,
  upgradeTimeout: 8000,
});

// ------------------------------------------------------------------
// Game core
// ------------------------------------------------------------------
const game = new GameServer(config.get());
const tiktok = new TikTokManager();
const simulator = new Simulator(game);
game.attachIo(io);

// ------------------------------------------------------------------
// Plain-HTTP fallback feed — works through any proxy that lets the
// page itself load (socket.io long-polling is swallowed by some
// proxies, e.g. carrier/preview gateways).
// ------------------------------------------------------------------
let lastSnap = null;
const eventBuf = []; // {i, ev} sliding window
let evSeq = 0;
const origEmit = io.emit.bind(io);
io.emit = (ev, payload) => {
  if (ev === 's') lastSnap = payload;
  else if (ev === 'e' && Array.isArray(payload)) {
    for (const e of payload) {
      eventBuf.push({ i: ++evSeq, ev: e });
      if (eventBuf.length > 500) eventBuf.shift();
    }
  }
  return origEmit(ev, payload);
};

app.get('/api/feed', (req, res) => {
  const since = Number(req.query.seq) || 0;
  const events = [];
  for (const x of eventBuf) if (x.i > since) events.push(x.ev);
  const out = { seq: evSeq, snap: lastSnap, events };
  if (req.query.cfg) {
    out.cfg = config.publicView();
    out.tiktok = tiktok.statusView();
  }
  res.json(out);
});
game.attachTikTok(tiktok);
game.simulatorRef = simulator;

tiktok.on('status', ({ state, message }) => {
  console.log(`[tiktok] ${state}: ${message}`);
  // A real LIVE just started → stop demo bots so they never mix with
  // real viewers (spec: demo entities are removed, real data untouched).
  if (state === 'connected' && simulator.running) {
    simulator.stop();
    game.pushAnnouncement('LIVE POKRENUT — DEMO GLEDAOCI UKLONJENI', 'match');
  }
});

// ------------------------------------------------------------------
// Admin auth (PIN -> session token, kept in memory)
// ------------------------------------------------------------------
const adminTokens = new Map(); // token -> expiresAt

function issueToken() {
  const token = crypto.randomBytes(24).toString('hex');
  adminTokens.set(token, Date.now() + 12 * 3600 * 1000);
  return token;
}

function checkAuth(req) {
  const token = req.get('x-admin-token') || req.query.token || '';
  const exp = adminTokens.get(token);
  if (!exp || exp < Date.now()) return false;
  return true;
}

function authMiddleware(req, res, next) {
  if (!checkAuth(req)) return res.status(401).json({ error: 'unauthorized' });
  next();
}

// ------------------------------------------------------------------
// REST API
// ------------------------------------------------------------------
app.post('/api/login', (req, res) => {
  const pin = String(req.body?.pin ?? '');
  if (pin !== String(config.get().admin.pin)) {
    return res.status(403).json({ error: 'wrong-pin' });
  }
  res.json({ token: issueToken() });
});

app.get('/api/config', authMiddleware, (req, res) => {
  res.json({ config: config.publicView(), tiktok: tiktok.statusView() });
});

app.post('/api/config', authMiddleware, (req, res) => {
  try {
    const patch = req.body?.config;
    if (!patch || typeof patch !== 'object') return res.status(400).json({ error: 'bad-config' });
    delete patch.admin; // never allow remote PIN change via API
    const merged = config.update(patch);
    game.cfg = merged;
    res.json({ ok: true, config: config.publicView() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/portrait-path', (req, res) => {
  const team = req.query.team === 'blue' ? 'blue' : 'red';
  for (const ext of ['png', 'jpg', 'webp']) {
    if (fs.existsSync(path.join(UPLOAD_DIR, `portrait-${team}.${ext}`))) {
      return res.json({ path: `/uploads/portrait-${team}.${ext}?v=${req.query.v || 0}` });
    }
  }
  res.json({ path: null });
});

app.post('/api/portrait/:team', authMiddleware, (req, res) => {
  const team = req.params.team === 'red' ? 'red' : 'blue';
  const data = String(req.body?.image || '');
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/.exec(data);
  if (!m) return res.status(400).json({ error: 'bad-image' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) return res.status(413).json({ error: 'too-large' });
  const ext = m[1] === 'png' ? 'png' : m[1] === 'webp' ? 'webp' : 'jpg';
  fs.writeFileSync(path.join(UPLOAD_DIR, `portrait-${team}.${ext}`), buf);
  game.portraitVersions[team] = (game.portraitVersions[team] || 0) + 1;
  game.pushEvent({ t: 'portrait', team, v: game.portraitVersions[team] });
  res.json({ ok: true, version: game.portraitVersions[team] });
});

app.get('/api/state', authMiddleware, (req, res) => {
  const players = [...game.players.values()].map((p) => ({
    id: p.id, name: p.nickname, user: p.uniqueId, team: p.team, sim: p.sim,
    dmg: Math.round(p.damageTotal), kills: p.kills, level: p.level,
    tier: p.weaponTier, likes: p.likes, diamonds: p.diamonds,
    alive: p.alive, hp: Math.round(p.hp),
  }));
  res.json({
    tiktok: tiktok.statusView(),
    sim: { running: simulator.running, params: simulator.params },
    match: {
      phase: game.match.phase, number: game.match.number,
      kos: game.match.kos, damage: game.match.damage,
      remainingSec: game.matchMachine.remainingSec(),
    },
    counts: game.teamCounts(),
    players,
  });
});

// ------------------------------------------------------------------
// Static files
// ------------------------------------------------------------------
app.use('/avatars/:file', avatarStaticMiddleware);
// HTML/JS/CSS always revalidate (etag) so updates show instantly;
// heavy binary assets (fonts, images, audio) cache for an hour.
app.use(express.static(path.join(ROOT_DIR, 'public'), {
  setHeaders(res, filePath) {
    if (/\.(html|js|css|json|webmanifest)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-store');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
  },
}));

// ------------------------------------------------------------------
// Socket.IO
// ------------------------------------------------------------------
io.on('connection', (socket) => {
  let isAdmin = false;

  // Full state for newly connected clients (players, config, match).
  socket.emit('init', {
    cfg: config.publicView(),
    match: {
      phase: game.match.phase, number: game.match.number,
      kos: game.match.kos, damage: game.match.damage,
      remainingSec: game.matchMachine.remainingSec(),
    },
    counts: game.teamCounts(),
    players: [...game.players.values()].filter((p) => p.active).map((p) => ({
      id: p.id, name: p.nickname, user: p.uniqueId, team: p.team, sim: p.sim,
      lvl: p.level, dmg: Math.round(p.damageTotal), tier: p.weaponTier,
      r: Math.round(p.sizeForLevel(config.get())),
      x: Math.round(p.x), y: Math.round(p.y), hp: Math.round((p.hp / p.maxHp) * 100),
      avatar: p.avatarFile || p.avatarUrl || null,
    })),
    portraitVersions: { ...game.portraitVersions },
    tiktok: tiktok.statusView(),
    sim: simulator.running,
  });

  socket.on('auth', (token, cb) => {
    isAdmin = adminTokens.has(String(token)) && adminTokens.get(String(token)) > Date.now();
    cb?.({ ok: isAdmin });
  });

  socket.on('admin', ({ cmd, args, token } = {}, cb) => dispatchAdmin({ cmd, args, token }, cb));
});

// Shared admin command dispatch — used by Socket.IO AND the plain-HTTP
// fallback (POST /api/admin) so commands work through any proxy.
function dispatchAdmin({ cmd, args, token } = {}, cb) {
  // ---- public demo controls: affect ONLY the built-in simulator ----
  if (cmd === 'demoStart') {
    simulator.start({ viewers: Math.min(120, Math.max(2, Number(args?.viewers) || 40)) });
    game.pushAnnouncement('DEMO MOD POKRENUT [SIM]', 'match');
    return cb?.({ ok: true, running: true });
  }
  if (cmd === 'demoStop') {
    simulator.stop();
    game.pushAnnouncement('DEMO MOD ZAUSTAVLJEN [SIM]', 'match');
    return cb?.({ ok: true, running: false });
  }

  if (!adminTokens.has(String(token)) || adminTokens.get(String(token)) < Date.now()) {
    cb?.({ error: 'unauthorized' });
    return;
  }
  try {
    let ok = true;
    switch (cmd) {
      case 'connectTiktok': {
        if (!args?.username || !String(args.username).trim()) {
          cb?.({ error: 'Unesi TikTok korisničko ime (bez @)' });
          return;
        }
        tiktok.connect(String(args.username))
          .then((r) => cb?.(r.ok ? { ok: true, state: r.state } : { error: r.error || `status: ${r.state}` }))
          .catch((e) => cb?.({ error: e.message }));
        return;
      }
      case 'diagnose': {
        tiktok.diagnose().then((r) => cb?.(r)).catch((e) => cb?.({ error: e.message }));
        return;
      }
      case 'disconnectTiktok': game.command('disconnectTiktok'); break;
      case 'startMatch': game.command('startMatch'); break;
      case 'pauseMatch': game.command('pauseMatch'); break;
      case 'resumeMatch': game.command('resumeMatch'); break;
      case 'restartMatch': game.command('restartMatch'); break;
      case 'resetScores': game.command('resetScores'); break;
      case 'resetAll': game.command('resetAll'); break;
      case 'simStart':
        simulator.start(args || {});
        game.pushAnnouncement('SIMULACIJA POKRENUTA [SIM]', 'match');
        break;
      case 'simStop':
        simulator.stop();
        game.pushAnnouncement('SIMULACIJA ZAUSTAVLJENA [SIM]', 'match');
        break;
      case 'simParams': Object.assign(simulator.params, args || {}); break;
      case 'announce': game.pushAnnouncement(String(args.text || '').slice(0, 90), 'match'); break;
      case 'snapshot': break; // clients always receive snapshots
      default: ok = false;
    }
    cb?.({ ok });
  } catch (err) {
    cb?.({ error: err.message });
  }
}

// HTTP twin of the admin socket — same auth, same commands.
app.post('/api/admin', (req, res) => {
  let done = false;
  dispatchAdmin(req.body || {}, (result) => {
    done = true;
    if (!res.headersSent) res.json(result || { ok: true });
  });
  setTimeout(() => {
    if (!done && !res.headersSent) res.json({ error: 'komanda istekla (timeout)' });
  }, 25000);
});

// ------------------------------------------------------------------
// Boot
// ------------------------------------------------------------------
httpServer.listen(PORT, '0.0.0.0', () => {
  const bound = httpServer.address().port;
  console.log('==========================================================');
  console.log('  SAICIC VS VUCIC - TikTok LIVE Battle Arena');
  console.log(`  Game:     http://localhost:${bound}/`);
  console.log(`  Admin:    http://localhost:${bound}/admin/  (PIN: ${config.get().admin.pin})`);
  console.log('==========================================================');
  if (process.env.TIKTOK_USERNAME) {
    tiktok.connect(process.env.TIKTOK_USERNAME).catch((e) => console.error('[tiktok]', e.message));
  }
  if (process.env.SIM_AUTO === '1' || config.get().simulator.autoStart) {
    simulator.start({ viewers: config.get().simulator.autoViewers || 60 });
    console.log('[sim] simulator auto-started (SIM_AUTO=1)');
  }
});

function shutdown() {
  console.log('\n[server] shutting down...');
  simulator.stop();
  tiktok.disconnect('shutdown');
  game.destroy();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { game, tiktok, simulator, io };
