// ------------------------------------------------------------------
// e2e.test.mjs - boots the real HTTP+Socket.IO server and drives it
// through the same interface the browser/admin panel uses.
// ------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { startServer, stopServer, cleanupData, wait } from './helpers.mjs';

test('E2E: server, sockets, admin API, simulator, portraits', async (t) => {
  const server = await startServer();
  const BASE = `http://localhost:${server.port}`;
  let socket = null;

  t.after(async () => {
    socket?.disconnect();
    await stopServer(server);
    cleanupData(server.dataDir);
  });

  // --- REST ---
  const login = await (await fetch(`${BASE}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '9999' }),
  })).json();
  assert.ok(login.token, 'login issues token');

  const wrongPin = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '0000' }),
  });
  assert.equal(wrongPin.status, 403);

  const noAuth = await fetch(`${BASE}/api/state`);
  assert.equal(noAuth.status, 401);

  const cfg = await (await fetch(`${BASE}/api/config`, { headers: { 'x-admin-token': login.token } })).json();
  assert.ok(cfg.config.combat.arenaWidth === 1080, 'config served');
  assert.equal(cfg.config.admin, undefined, 'PIN never leaks');

  // --- Socket.IO init + snapshots ---
  socket = io(BASE, { transports: ['websocket'] });
  const init = await new Promise((resolve) => socket.once('init', resolve));
  assert.ok(init.cfg, 'init has cfg');
  assert.ok(Array.isArray(init.players), 'init has players');

  const got = { snap: 0, pjoin: 0, shot: 0, dmg: 0, kill: 0, respawn: 0, lb: 0, phase: 0, sp: 0, ann: 0 };
  socket.on('s', () => got.snap++);
  socket.on('e', (list) => {
    for (const ev of list) got[ev.t] = (got[ev.t] || 0) + 1;
  });

  // --- start simulator via admin socket command ---
  const simResp = await new Promise((resolve) => {
    socket.emit('admin', { cmd: 'simStart', args: { viewers: 40 }, token: login.token }, resolve);
  });
  assert.ok(simResp.ok, 'simStart accepted');

  // public demo controls work WITHOUT a token (used by the on-page DEMO button)
  const demoResp = await new Promise((resolve) => {
    socket.emit('admin', { cmd: 'demoStop', args: {} }, resolve);
  });
  assert.ok(demoResp.ok, 'public demoStop accepted without token');
  const demoResp2 = await new Promise((resolve) => {
    socket.emit('admin', { cmd: 'demoStart', args: { viewers: 10 } }, resolve);
  });
  assert.ok(demoResp2.ok, 'public demoStart accepted without token');

  // unauthorized admin command must fail
  const badResp = await new Promise((resolve) => {
    socket.emit('admin', { cmd: 'simStop', args: {}, token: 'nope' }, resolve);
  });
  assert.equal(badResp.error, 'unauthorized');

  // --- plain-HTTP fallback: feed + admin (works when socket.io is blocked) ---
  let feed = null;
  for (let i = 0; i < 12 && !feed?.snap; i += 1) {
    feed = await (await fetch(`${BASE}/api/feed?cfg=1&seq=0`)).json();
    if (!feed.snap) await new Promise((r) => setTimeout(r, 300));
  }
  assert.ok(feed?.snap, 'feed carries the current snapshot');
  assert.ok(feed.cfg, 'feed can carry config');
  assert.ok(Array.isArray(feed.events), 'feed carries events');
  const httpAdmin = await (await fetch(`${BASE}/api/admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: 'demoStop' }),
  })).json();
  assert.ok(httpAdmin.ok, 'POST /api/admin public command works without token');
  const httpBad = await (await fetch(`${BASE}/api/admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: 'simStop', token: 'nope' }),
  })).json();
  assert.equal(httpBad.error, 'unauthorized');

  await wait(6000);
  assert.ok(got.snap > 30, `snapshots at ~10Hz, got ${got.snap}`);
  assert.ok(got.pjoin > 20, `sim viewers joined, got ${got.pjoin}`);
  assert.ok(got.shot > 5, 'shots visible');
  assert.ok(got.dmg > 5, 'damage numbers visible');
  assert.ok(got.lb > 1, 'leaderboard broadcast');

  // --- state via REST ---
  const state = await (await fetch(`${BASE}/api/state`, { headers: { 'x-admin-token': login.token } })).json();
  assert.ok(state.players.length >= 35, `players registered: ${state.players.length}`);
  const simPlayers = state.players.filter((p) => p.sim);
  assert.equal(simPlayers.length, state.players.length, 'sim players are flagged');

  // --- admin match commands ---
  for (const cmd of ['pauseMatch', 'resumeMatch', 'restartMatch']) {
    const r = await new Promise((resolve) => socket.emit('admin', { cmd, token: login.token }, resolve));
    assert.ok(r.ok, cmd + ' ok');
    await wait(150);
  }

  // --- portraits ---
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const up = await (await fetch(`${BASE}/api/portrait/blue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-admin-token': login.token },
    body: JSON.stringify({ image: png }),
  })).json();
  assert.ok(up.ok);
  const ppath = await (await fetch(`${BASE}/api/portrait-path?team=blue&v=1`)).json();
  assert.ok(ppath.path.includes('/uploads/portrait-blue.'), 'portrait path resolves');

  // --- stop simulator ---
  const stopResp = await new Promise((resolve) => socket.emit('admin', { cmd: 'simStop', token: login.token }, resolve));
  assert.ok(stopResp.ok);
});

test('E2E: persisted progression survives restart', async (t) => {
  const server = await startServer();
  const BASE = `http://localhost:${server.port}`;

  t.after(async () => {
    await stopServer(server);
    cleanupData(server.dataDir);
  });

  const login = await (await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '9999' }),
  })).json();

  // start sim, give likes/damage, wait for persist
  const socket = io(BASE, { transports: ['websocket'] });
  await new Promise((resolve) => socket.once('init', resolve));
  await new Promise((resolve) => socket.emit('admin', { cmd: 'simStart', args: { viewers: 6 }, token: login.token }, resolve));
  await wait(3000);
  const state1 = await (await fetch(`${BASE}/api/state`, { headers: { 'x-admin-token': login.token } })).json();
  assert.ok(state1.players.length >= 6);
  socket.disconnect();

  // wait > 15s persist interval? force by waiting 16s
  await wait(16000);

  // restart server on same data dir
  await stopServer(server);
  const server2 = await startServer({ DATA_DIR: server.dataDir });
  const BASE2 = `http://localhost:${server2.port}`;

  t.after(async () => {
    await stopServer(server2);
    cleanupData(server2.dataDir);
  });

  // new process => new admin session, so log in again
  const login2 = await (await fetch(`${BASE2}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '9999' }),
  })).json();

  const state2 = await (await fetch(`${BASE2}/api/state`, { headers: { 'x-admin-token': login2.token } })).json();
  assert.equal(state2.players.length, state1.players.length, 'players restored after restart');
  assert.ok(state2.players.every((p) => p.team === 'red' || p.team === 'blue'));
});
