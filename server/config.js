// ------------------------------------------------------------------
// config.js - configuration loading / merging / persistence
//
// Layering:
//   1. config/game.default.json  (shipped defaults, never edited)
//   2. data/config.json          (runtime overrides made in the admin panel)
//   3. environment variables     (PORT, ADMIN_PIN, ...)
// ------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT_DIR, 'data');

const DEFAULTS_PATH = path.join(ROOT_DIR, 'config', 'game.default.json');
const USER_PATH = path.join(DATA_DIR, 'config.json');

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(target, patch) {
  if (!isPlainObject(patch)) return target;
  const out = Array.isArray(target) ? [...target] : { ...(target || {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

class ConfigStore {
  constructor() {
    this._saveTimer = null;
    this.load();
  }

  load() {
    let defaults = {};
    try {
      defaults = JSON.parse(fs.readFileSync(DEFAULTS_PATH, 'utf8'));
    } catch (err) {
      console.error('[config] failed to read game.default.json:', err.message);
    }

    let user = {};
    try {
      if (fs.existsSync(USER_PATH)) {
        user = JSON.parse(fs.readFileSync(USER_PATH, 'utf8'));
      }
    } catch (err) {
      console.error('[config] failed to read data/config.json, ignoring user overrides:', err.message);
    }

    this.defaults = defaults;
    this.userOverrides = isPlainObject(user) ? user : {};
    this.applyEnvironment();
  }

  applyEnvironment() {
    const env = process.env;
    this.current = clone(deepMerge(this.defaults, this.userOverrides));
    if (env.PORT !== undefined && env.PORT !== '') {
      const p = parseInt(env.PORT, 10);
      if (!Number.isNaN(p)) this.current.server.port = p;
    }
    if (env.ADMIN_PIN) this.current.admin.pin = String(env.ADMIN_PIN);
    if (env.SIM_AUTO === '1' || env.SIM_AUTO === 'true') this.current.simulator.autoStart = true;
    if (env.SIM_VIEWERS) this.current.simulator.autoViewers = parseInt(env.SIM_VIEWERS, 10) || 60;
  }

  get() {
    return this.current;
  }

  /** Deep-merge a patch from the admin panel into the user overrides. */
  update(patch) {
    this.userOverrides = deepMerge(this.userOverrides, patch);
    this.applyEnvironment();
    this.save();
    return clone(this.current);
  }

  /** Replace user overrides wholesale. */
  replace(patch) {
    this.userOverrides = isPlainObject(patch) ? clone(patch) : {};
    this.applyEnvironment();
    this.save();
    return clone(this.current);
  }

  reset() {
    this.userOverrides = {};
    this.applyEnvironment();
    this.save();
    return clone(this.current);
  }

  save() {
    // Debounced atomic write.
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const tmp = USER_PATH + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(this.userOverrides, null, 2));
        fs.renameSync(tmp, USER_PATH);
      } catch (err) {
        console.error('[config] failed to persist config:', err.message);
      }
    }, 250);
  }

  /** Serializable view for the admin panel (no secrets). */
  publicView() {
    const c = clone(this.current);
    delete c.admin;
    return c;
  }
}

export const config = new ConfigStore();
