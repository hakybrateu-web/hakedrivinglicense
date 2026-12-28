# Driving License Club — TikTok LIVE game

A 2D cartoon driving-license office game for TikTok LIVE (9:16, built for
screen capture in TikTok LIVE Studio or OBS). Real viewers who JOIN your
LIVE walk into the office with their real profile picture and username,
queue up in JOIN order, get a random vehicle and a personal fictional
driving license, then drive away in that vehicle.

This copy is **fully portable outside Arena AI**: all assets, the font,
audio, database migrations and configuration examples are included.
See `docs/REPAIR-AUDIT.md` for what was broken in the original 183 KB
export and how it was repaired, and `docs/ASSET-SOURCES.md` for the
provenance of every asset file.

## Quick start

Prerequisites: **Node.js 22 LTS** (20 works, with an engine warning from
one transitive dependency) and npm. Postgres is optional for running the
game (see below), but needed for license-history persistence.

```bash
npm install            # or: npm ci   (package-lock.json is included)

# --- database (Postgres) ---
docker compose up -d db          # bundled Postgres 17 on :5432
cp .env.example .env
npm run db:migrate               # creates `viewers` + `licenses` tables

# --- run ---
npm run dev                      # http://localhost:3000  (development)
# or production:
npm run build
npm run start                    # http://localhost:3000
```

Then open the page in Chrome, press **▶ PLAY**, open **📡 TIKTOK CONNECT**,
enter the @username of the account that is LIVE and press **CONNECT**.
Every real JOIN (`member`) event is queued in arrival order (300+ viewers
supported, duplicates per session ignored), with the viewer's real TikTok
profile picture proxied through `/api/avatar`.

No TikTok handy? The connection panel has clearly-labelled **DEMO** buttons
(+1 / +8 / +300 stress test) that add demo viewers instead. Demo viewers are
automatically disabled while a real LIVE session is active.

### TikTok signing / Euler Stream key (optional)

`tiktok-live-connector` signs requests through a public endpoint that can
rate-limit. For reliable connections set `TIKTOK_EULER_API_KEY` in `.env`
(or paste a key in the in-game connection panel). Without a key the game
still works, connection attempts may occasionally fail with a rate-limit
message — press CONNECT again.

## Database

- **Engine:** PostgreSQL via Drizzle ORM (`src/db/schema.ts`):
  - `viewers` — every accepted JOIN (session_id + user_key unique)
  - `licenses` — every issued license (license_no unique)
- **Config:** `DATABASE_URL` in `.env` (see `.env.example`). Defaults to
  `postgresql://postgres:postgres@127.0.0.1:5432/app_db`, which matches
  `docker-compose.yml`.
- **Migrations:** generated SQL lives in `drizzle/`; apply with
  `npm run db:migrate`. `npm run db:generate` after editing the schema,
  `npm run db:push` for quick prototyping, `npm run db:studio` for a GUI.
- **Optional at runtime:** if `DATABASE_URL` is unset or Postgres is
  unreachable, the server still boots and the game runs normally — the
  queue is in-memory and authoritative; only license-history persistence
  is skipped. `GET /api/health` reports `{ok:false, database:"unavailable"}`
  (HTTP 500) in that case instead of crashing.

## Project structure

```
src/
  app/            Next.js app router: layout, page, globals.css (Lilita One @font-face)
  app/api/        avatar proxy · licenses · health · tiktok connect/disconnect/status/stream (SSE)
  components/     GameApp.tsx — HUD, menus, panels (connect/waiting/history/settings/how)
  db/             Drizzle schema + pool (schema.ts, index.ts)
  game/           Canvas engine: engine.ts (loop + per-viewer transaction),
                  scene.ts (office art + asset loading), character.ts (procedural people),
                  vehicles.ts (24 vehicles), license.ts (license card),
                  queue.ts, avatars.ts, audio.ts (Web Audio SFX/music/engines),
                  tiktokClient.ts (browser SSE client), util.ts
  server/tiktok/  manager.ts — owns the single TikTokLiveConnection, dedupe, diagnostics,
                                best-effort DB persistence, SSE fan-out
public/
  assets/vehicles/  24 vehicle PNGs        assets/env/      8 env PNGs (Kenney Racing Pack)
  assets/audio/     sfx/ (31) · music/ · ambience/
  assets/licenses/  upstream license/credit files for every asset pack
  fonts/            LilitaOne-Regular.ttf (+ OFL license)
drizzle/          generated SQL migrations + journal
docker-compose.yml  local Postgres 17     .env.example  config template
docs/             REPAIR-AUDIT.md · ASSET-SOURCES.md
```

## Notes for streaming

- Capture the 9:16 page in **Chrome** (TikTok LIVE Studio / OBS window or
  display capture). The frame is capped at 9:16 and scales to the window.
- Audio starts after the first tap/click (browser autoplay rule); SFX and
  music have independent toggles/volumes in Settings (persisted locally).
- The server must stay running while you stream: the TikTok connection,
  JOIN dedupe and SSE delivery live server-side. One Node process = one
  LIVE session at a time.

## Verification performed for this portable release

- `npm run typecheck` — passes.
- `npm run build` — passes, with and without `DATABASE_URL` set.
- Runtime (production build, no DB): `/` 200; all 66 asset URLs 200;
  `/api/tiktok/status` and SSE `/api/tiktok/stream` respond;
  `/api/health` + licenses degrade gracefully.
- Runtime (production build + real Postgres 17 + `npm run db:migrate`):
  `/api/health` → `{ok:true}`; license POST/GET persist and dedupe correctly.
- Headless-Chrome playthrough: menu → PLAY → demo queue → vehicle reveal →
  license handover, with zero console/page/network errors.
- Known pre-existing issue (untouched, original code): `npm run lint`
  reports 20 errors in `src/components/GameApp.tsx` (React hooks/refs lint
  rules) — the app builds and runs correctly regardless.
