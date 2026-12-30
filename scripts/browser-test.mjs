// ------------------------------------------------------------------
// browser-test.mjs - headless Chromium smoke test of the real game page.
//
//   node server/index.js &        (server running on :3000)
//   node scripts/browser-test.mjs
//
// Boots the game in headless Chromium (Canvas renderer), starts the
// simulator via the admin socket, waits for combat and takes
// screenshots into /tmp so the UI can be verified visually.
// ------------------------------------------------------------------

import { fork } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'svv-browser-'));

const { chromium } = await import('playwright-core');
const chromiumBin = await import('@sparticuz/chromium');

// ---- boot server ----
const port = 3123;
const child = fork(path.join(ROOT, 'server', 'index.js'), [], {
  env: { ...process.env, PORT: String(port), ADMIN_PIN: '1234', SIM_AUTO: '0' },
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
});
let serverLog = '';
child.stdout.on('data', (d) => { serverLog += d; });
child.stderr.on('data', (d) => { serverLog += d; });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('server boot timeout: ' + serverLog)), 15000);
  child.on('message', () => {});
  const poll = setInterval(() => {
    if (/Game:/.test(serverLog)) { clearInterval(t); clearTimeout(t); resolve(); }
  }, 200);
  void t;
});

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

try {
  const execPath = await chromiumBin.default.executablePath();
  const browser = await chromium.launch({
    executablePath: execPath,
    args: [...chromiumBin.default.args, '--disable-gpu'],
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 405, height: 720 } });

  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(`http://localhost:${port}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);

  const hasCanvas = await page.evaluate(() => {
    const c = document.querySelector('#game canvas');
    return !!c && c.width > 100 && c.height > 100;
  });
  check('Phaser canvas mounted', hasCanvas);

  const phaserBooted = await page.evaluate(() => !!window.Phaser);
  check('Phaser loaded', phaserBooted);

  const socketReady = await page.evaluate(() => new Promise((res) => {
    const s = window.io ? undefined : null;
    void s;
    // find game scene via Phaser global
    const g = window.__game;
    if (!g) return res(false);
    res(!!g.scene);
  }));
  check('scene registry alive', socketReady);

  // ---- start simulator via admin REST + socket ----
  const simStarted = await page.evaluate(async () => {
    const login = await (await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    })).json();
    const socket = io({ transports: ['websocket'] });
    return new Promise((resolve) => {
      socket.emit('admin', { cmd: 'simStart', args: { viewers: 25 }, token: login.token }, (r) => resolve(!!r.ok));
    });
  });
  check('simulator started from the page', simStarted);

  // wait for combat + effects
  await page.waitForTimeout(6000);

  const stats = await page.evaluate(() => {
    const scene = window.__game?.scene?.scenes?.[0];
    if (!scene) return null;
    return {
      views: scene.views.size,
      fps: Math.round(scene.game.loop.actualFps),
      cfg: !!scene.cfg?.teams,
      textures: scene.textures.getTextureKeys().filter((k) => k.startsWith('av_')).length,
    };
  });
  check('players rendered', stats && stats.views >= 20, `views=${stats?.views}`);
  check('config received via init', stats?.cfg);
  check('avatar textures built', (stats?.textures || 0) > 0, `count=${stats?.textures}`);
  check('fps healthy in headless canvas', (stats?.fps || 0) > 20, `fps=${stats?.fps}`);

  await page.screenshot({ path: '/tmp/game-screenshot.png' });
  console.log('📸 saved /tmp/game-screenshot.png');

  // results overlay check: force match end via admin
  await page.evaluate(async () => {
    const login = await (await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '1234' }),
    })).json();
    const socket = io({ transports: ['websocket'] });
    socket.emit('admin', { cmd: 'restartMatch', token: login.token }, () => {});
  });
  await page.waitForTimeout(1200);

  const fatal = errors.filter((e) => !/favicon|ERR_NAME|Autoplay|audio/i.test(e));
  check('no page errors', fatal.length === 0, fatal.slice(0, 3).join(' | '));

  await browser.close();
} catch (err) {
  failures++;
  console.error('❌ browser test crashed:', err.message);
} finally {
  child.kill('SIGTERM');
}

console.log(failures === 0 ? '\nBROWSER TEST: ALL PASS' : `\nBROWSER TEST: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
