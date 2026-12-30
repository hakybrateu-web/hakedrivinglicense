// ------------------------------------------------------------------
// helpers.mjs - test utilities (boot a fresh game/server on a free port)
// ------------------------------------------------------------------

import { fork } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

/** Deep-copy default config with a few overrides. */
export function testConfig(overrides = {}) {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'game.default.json'), 'utf8'));
  return {
    ...cfg,
    match: { ...cfg.match, countdownSec: 0, durationSec: 120, resultSec: 2, autoStart: true },
    combat: { ...cfg.combat, tickMs: 50 },
    ...overrides,
  };
}

/** Boot the real HTTP server as a child process on an ephemeral port. */
export function startServer(extraEnv = {}) {
  const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'svv-test-'));
  return new Promise((resolve, reject) => {
    const child = fork(path.join(ROOT, 'server', 'index.js'), [], {
      env: {
        ...process.env,
        PORT: '0',
        DATA_DIR: tmpData,
        ADMIN_PIN: '9999',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    let out = '';
    const onData = (d) => {
      out += d.toString();
      const m = /Game:\s+http:\/\/localhost:(\d+)/.exec(out);
      if (m) {
        resolve({ child, port: Number(m[1]), dataDir: tmpData, log: () => out });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => reject(new Error('server exited early: ' + code + '\n' + out)));
    setTimeout(() => reject(new Error('server boot timeout\n' + out)), 15000);
  });
}

export function stopServer(server) {
  return new Promise((resolve) => {
    server.child.removeAllListeners('exit');
    server.child.on('exit', () => resolve());
    server.child.kill('SIGTERM');
    setTimeout(() => resolve(), 2000);
  });
}

/** Remove a temp data dir (safe). */
export function cleanupData(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

export async function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
