// ------------------------------------------------------------------
// avatars.js - profile picture download, disk cache and serving.
//
// TikTok CDN urls are signed and temporary, so we download each
// viewer's picture exactly ONCE and serve it from our own server.
// That protects the phone from downloading the same image repeatedly.
// ------------------------------------------------------------------

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const AVATAR_DIR = path.join(process.env.DATA_DIR || path.join(process.cwd(), 'data'), 'avatars');

fs.mkdirSync(AVATAR_DIR, { recursive: true });

/** Pick the best url out of a TikTok profilePicture structure. */
export function extractAvatarUrl(user) {
  if (!user) return null;
  const pp = user.profilePicture || user.avatarLarger || user.avatarThumb;
  const urls = pp && (pp.urls || pp.url_list);
  if (Array.isArray(urls) && urls.length > 0) return urls.find(Boolean) || null;
  if (typeof pp === 'string') return pp;
  return user.profilePictureUrl || user.avatar || null;
}

const pending = new Set();

/** Download + cache an avatar. Returns the local serving path (or null). */
export async function cacheAvatar(userId, url) {
  if (!url || !userId) return null;
  const id = String(userId).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!id) return null;
  for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif']) {
    if (fs.existsSync(path.join(AVATAR_DIR, id + ext))) return `/avatars/${id}${ext}`;
  }
  if (pending.has(id)) return null;
  pending.add(id);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36' } });
    clearTimeout(timer);
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
    const ext = { 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/jpeg': '.jpg' }[type] || '.jpg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) return null;
    const file = id + ext;
    fs.writeFileSync(path.join(AVATAR_DIR, file), buf);
    return `/avatars/${file}`;
  } catch (err) {
    return null;
  } finally {
    pending.delete(id);
  }
}

export function avatarExists(userId) {
  const id = String(userId).replace(/[^a-zA-Z0-9_-]/g, '');
  for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif']) {
    if (fs.existsSync(path.join(AVATAR_DIR, id + ext))) return `/avatars/${id}${ext}`;
  }
  return null;
}

/** Deterministic SVG avatar for simulated viewers (clearly not real photos). */
export function simAvatarDataUrl(name, team) {
  const palette = team === 'red'
    ? ['#7a1220', '#a31525', '#c31f33', '#8f1a2a']
    : ['#122a5a', '#173f8f', '#1f55c9', '#0f2450'];
  const bg = palette[Math.floor(crypto.randomInt(0, palette.length))];
  const initial = String(name || '?').trim().charAt(0).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">` +
    `<defs><clipPath id="c"><circle cx="64" cy="64" r="62"/></clipPath></defs>` +
    `<g clip-path="url(#c)"><rect width="128" height="128" fill="${bg}"/>` +
    `<circle cx="64" cy="96" r="34" fill="rgba(255,255,255,0.18)"/>` +
    `<circle cx="64" cy="50" r="22" fill="rgba(255,255,255,0.25)"/>` +
    `<text x="64" y="86" font-family="Arial, sans-serif" font-size="56" font-weight="bold" fill="#ffffff" text-anchor="middle">${initial}</text></g></svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

/** Generic placeholder data URL used until a real avatar loads. */
export function genericAvatarDataUrl(team) {
  const bg = team === 'red' ? '#3a0d14' : '#0d1c3a';
  const fg = team === 'red' ? '#ff6070' : '#5a9bff';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">` +
    `<rect width="128" height="128" fill="${bg}"/>` +
    `<circle cx="64" cy="50" r="24" fill="${fg}" opacity="0.85"/>` +
    `<path d="M20 118 Q64 66 108 118 Z" fill="${fg}" opacity="0.85"/></svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

/** Express middleware serving cached avatars with long-lived cache headers. */
export function avatarStaticMiddleware(req, res, next) {
  const name = String(req.params.file || '').replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!name) return next();
  const file = path.join(AVATAR_DIR, name);
  if (!fs.existsSync(file)) return res.status(404).end();
  const ext = path.extname(file).toLowerCase();
  const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
  res.setHeader('Content-Type', types[ext] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  fs.createReadStream(file).pipe(res);
}
