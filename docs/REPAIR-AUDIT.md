# Repair audit — from the 183 KB Arena export to a portable project

Date: 2026-12-21. Input: `project-original.zip` (179 KB on disk,
SHA-256 `142bfe84b8dddef7c32de88a1d6c39ed531619d83145c5ef19ae90c5a5ef4bec`,
57 entries / 37 files, all source code + license texts — no binaries).

The existing game code was **kept as-is** (design, animations, TikTok
integration, queue, license generation, vehicles data, audio engine).
Changes were limited to: restoring the missing asset files the code
already references, database/configuration portability fixes, generated
migrations, and documentation. No game logic was rewritten.

## 1. Architecture found in the ZIP

- **Stack:** Next.js 16.4.6 (App Router, Turbopack) + React 19 + TypeScript,
  Tailwind CSS v4 (`@tailwindcss/postcss`), Drizzle ORM 0.45.2 + `pg`,
  `tiktok-live-connector` ^2.6.0. Node-only ESM TikTok libs are kept
  external via `serverExternalPackages` in `next.config.ts` (correct, kept).
- **Game (client):** `src/game/engine.ts` (requestAnimationFrame loop +
  per-viewer transaction state machine: call → desk → greet → vehicle
  select (slot-machine reveal) → print → stamp → handover → walk to
  vehicle → drive off), `scene.ts` (office pre-rendered to offscreen
  canvases at 2×; loads vehicle/env PNGs), `character.ts` (fully procedural
  canvas characters — no sprite assets needed), `avatars.ts` (real TikTok
  pictures via `/api/avatar` proxy, silhouette fallback), `queue.ts`
  (in-memory JOIN-order queue, dedupe per session), `license.ts`
  (canvas license card), `audio.ts` (Web Audio: SFX bus + looping music +
  engine loops pitched per vehicle), `vehicles.ts` (24 vehicle definitions).
- **UI:** `src/components/GameApp.tsx` — 9:16 frame, start menu, HUD,
  panels (TikTok connect + diagnostics, waiting list, license history,
  settings, how-to-play), demo-viewer buttons.
- **TikTok (server):** `src/server/tiktok/manager.ts` owns one
  `TikTokLiveConnection`, listens only to `member` JOIN events, dedupes,
  fans out over SSE (`/api/tiktok/stream`, replay via `?since=seq`).
  Browser side: `src/game/tiktokClient.ts` (EventSource + auto-reconnect).
- **API routes:** `/api/avatar` (allow-listed CDN proxy + cache),
  `/api/licenses` (GET history / POST issued license), `/api/health`,
  `/api/tiktok/connect|disconnect|status|stream`.
- **Database:** Postgres via Drizzle (`src/db/schema.ts`):
  `viewers` (session_id+user_key unique, seq, status) and `licenses`
  (license_no unique, vehicle/category/class, source). The manager
  persists viewers best-effort; the in-memory queue stays authoritative.

## 2. Missing assets (the core problem)

Every asset URL referenced by the code was absent from the ZIP —
**66 of 66 missing, 0 present**:

| Group | Count | Referenced from |
|---|---|---|
| `public/assets/vehicles/*.png` | 24 | `vehicles.ts` (`/assets/vehicles/${id}.png`), `GameApp.tsx` history icons |
| `public/assets/env/*.png` | 8 | `scene.ts` `envNames` (road_vertical, grass, arrow_white, cone_straight, tires_red, barrel_red, tree_large, tree_small) |
| `public/assets/audio/sfx/*.ogg` | 31 | `audio.ts` `SFX_NAMES` |
| `public/assets/audio/music/happy_clappy_loop.ogg` | 1 | `audio.ts` |
| `public/assets/audio/ambience/crowd.ogg` | 1 | `audio.ts` |
| `public/fonts/LilitaOne-Regular.ttf` | 1 | `globals.css` `@font-face` (only the OFL license text was in the ZIP) |

The ZIP's `public/` contained only license text files. The game therefore
ran in Arena only because the previous session's workspace held the binary
assets, which the ZIP export did not include. A workspace/env search at
repair time found **none** of the missing files anywhere on disk, so there
was nothing to copy locally — they had to be restored from their upstream
packs (see `ASSET-SOURCES.md` for the per-file provenance and the
confidence notes; exact-name matches where the packs provide them,
semantic/colour/display-name matches otherwise — nothing was invented or
AI-generated).

Effect of the missing files in the original code: vehicle/env images fail
to load silently (`loadImg` resolves on error; the renderer guards on
`naturalWidth`), so vehicles were invisible; audio fetches 404 (caught);
the Lilita One font fell back to Arial Black/Impact.

## 3. Arena-specific dependencies & portability defects found

1. **`src/db/index.ts` threw at import time** when `DATABASE_URL` was unset
   (`throw new Error("DATABASE_URL is required")`). Since
   `/api/tiktok/*`, `/api/licenses` and `/api/health` all (transitively)
   import it, the whole API layer — and the production build's
   page-data collection — died without Arena's injected env var.
   → Fixed: falls back to the local default URL with a console warning;
   the game runs without a database (see §4).
2. **Arena-named global** `__arenaNextJsPostgresqlPool` in `src/db/index.ts`.
   → Renamed to `__dlcPostgresPool` (legacy name still honoured on read).
3. **`drizzle.config.json` hard-coded**
   `postgresql://postgres:postgres@127.0.0.1:5432/app_db` — no env support,
   and there were **no migrations at all** (`drizzle/` absent), no
   `db:migrate` scripts.
   → Replaced with `drizzle.config.ts` reading `DATABASE_URL` (dotenv +
   same default); migrations generated into `drizzle/`; scripts added:
   `db:generate`, `db:migrate`, `db:push`, `db:studio`.
4. **No `.env.example`, no `docker-compose.yml`** — a fresh checkout had no
   way to know `DATABASE_URL` / `TIKTOK_EULER_API_KEY` were needed.
   → Added both (Postgres 17 service matching the default URL).
5. **No lockfile, no README, no `.gitignore`** in the ZIP; `package.json`
   still carried the template name `nextjs-postgresql-template`.
   → `package-lock.json` generated by a real install and included;
   `.gitignore` + `README.md` added; package renamed `driving-license-club`.
6. Not Arena-specific (kept): `serverExternalPackages` for the TikTok
   Node-only libs; SSE streaming; same-origin `/api/avatar` proxy (needed
   because TikTok CDN blocks hot-linking — also required outside Arena).

## 4. Database architecture after repair

Unchanged schema/logic; only configuration and lifecycle fixed:

- `src/db/index.ts` — env-driven pool, local-default fallback, no import-time
  throw, dev pool cached on `globalThis` (HMR-safe).
- `drizzle.config.ts` — `DATABASE_URL` from env, `out: ./drizzle`.
- `drizzle/0000_stiff_wiccan.sql` — generated migration creating
  `licenses` + `viewers` (+ unique indexes) exactly matching
  `src/db/schema.ts`. Apply with `npm run db:migrate`.
- Runtime degradation (by original design, now actually reachable):
  manager persistence is best-effort; `/api/licenses` returns
  `{ok:false, rows:[], total:0}`; `/api/health` returns 500 with
  `{ok:false, database:"unavailable"}` instead of crashing the process.

## 5. Repair plan executed

1. Inventory ZIP, enumerate every referenced asset/env/font/audio path from
   source (vehicles.ts, scene.ts, audio.ts, globals.css) → 66 missing.
2. Identify upstream packs from the license files shipped in the ZIP
   (Kenney Racing/Casino/Interface/RPG, Devil's Workshop, UnLuckY Studio)
   plus name-exact CC0 matches (GGBotNet car SFX — all 9 `car_*` files;
   jcrown41 front-view tractor for `tractor_red`/`turn=false`; OwlishMedia
   HappyClappyLoop; TinyWorlds crowd ambience; Google Fonts Lilita One).
3. Download each pack, map every game asset to its source file
   (`docs/ASSET-SOURCES.md`), copy/trim/transcode into `public/`.
4. Fix DB/env portability (§3), generate migrations, add Docker/.env/README.
5. Verify (below), then package one ZIP **without** `node_modules`/`.next`
   but **with** `package-lock.json`, and re-verify from a clean extraction.

## 6. Verification performed

- `npm run typecheck` — **pass**.
- `npm run build` — **pass** with and without `DATABASE_URL`
  (previously impossible without it, per §3.1).
- Production server, no DB: `GET /` 200; **all 66 asset URLs 200**;
  `/api/tiktok/status` 200 idle; SSE stream emits `status`+`synced`;
  `/api/health` 500 graceful; `/api/licenses` GET/POST graceful `ok:false`;
  avatar proxy 400/403 guards intact.
- Production server + real Postgres 17 + `npm run db:migrate`:
  `/api/health` → `{ok:true, database:"connected"}`; license POST persists,
  duplicate POST dedupes (on-conflict-do-nothing), GET returns the row.
- Headless Chrome playthrough (540×960): menu renders with Lilita One;
  PLAY → 6 demo viewers queue → "A Blue Rider! Motorcycle" reveal →
  license application card → "Handing over license" with the blue pickup
  on the platform → zero console/page/network errors. Screenshots reviewed
  (road lane, cones, arrows, vehicles, license card all render correctly).
- `npm run lint` — 20 pre-existing errors + 8 warnings, all in the original
  `src/components/GameApp.tsx` (hooks/refs-in-render rules) and unused
  eslint-disable directives in `manager.ts`. Left untouched to preserve
  the original game code; builds and runs correctly.
- Not tested here: an actual TikTok LIVE connection (requires a live
  account + network access to TikTok's signing service). The connect
  flow, SSE replay and diagnostics endpoints were exercised locally;
  `tiktok-live-connector` itself is an unmodified upstream dependency.

## 7. Honest caveats on restored assets

- Exact-original matches: Kenney env objects (5/8 by filename), GGBotNet
  car SFX (9/9 by filename), Kenney cloth/click/toggle/bong/select,
  UnLuckY ambulance/police/taxi/viper identities, Devil's pink/orange
  pickups and yellow bus (proven by the in-game display names
  "Pink Pickup"/"Orange Hauler"/"School Bus"), Kenney car/moto colours
  (proven by ids + display names such as "Orange Cruiser" for Kenney's
  orange-rendering `car_red`).
- Best-match restorations from the same licensed packs (original variant
  numbers were not recorded in the ZIP): Kenney variants for
  `super_yellow`/`suv_black`/`suv_green`; UnLuckY `Audi`/`Car` for the two
  sports cars; semantic SFX picks (stamp, approve, printer, desk_bell,
  arrive, vehicle_pop, queue_move, paper_*). These are real files from
  the original packs, chosen to match each sound's in-game role.
- `tractor_red` and `crowd.ogg` had no source among the ZIP's license
  files; both were restored from CC0 OpenGameArt packs that match the
  game's expectations (front-view red tractor for the `turn=false`
  vehicle; crowd ambience loop). Their credit notes are included in
  `public/assets/licenses/`.

## Post-delivery fix: TikTok joins stalling in busy LIVE rooms

**Symptom:** connecting to a LIVE with ~1000 viewers showed exactly 1 viewer, then "waiting for the visitors" forever.

**Root cause (verified against `tiktok-live-connector@2.6.0` / `tiktok-live-proto@0.2.4`):**
the library's modern (non-legacy) events emit raw proto-v3 payloads. The original code read
`user.uniqueId` / `user.userId` (legacy-only fields); modern payloads carry
`user.displayId` (@handle), `user.id` / `user.idStr`, `user.secUid`, and avatars as
`profilePictureUrl(s)` or `avatarLarge/Medium/Thumb.urlList`. Identity extraction therefore
produced empty/constant values, so nearly every join was dropped as missing-identity/duplicate.
Also, TikTok only sends `member` (enter-room) notifications sporadically in large rooms.

**Fix (`src/server/tiktok/manager.ts`, panel in `GameApp.tsx`):**
- Accept both modern and legacy identity/avatar fields; dedupe on numeric id, @handle, or secUid.
- First-chat fallback: a viewer's first chat message also joins the queue (same dedupe index);
  the streamer themselves are never queued.
- New diagnostics: chat messages received, joins accepted via first chat, events without identity.
  (`ROOM_USER` viewer count now also reads proto `totalUser`.)

**Verification:** typecheck + production build pass; simulated-event test (25 checks: modern/legacy
payloads, chat-first joins, cross-signal dedupe, 500-viewer burst, join order, SSE join per accept)
all passed; production server smoke-tested (status API + SSE expose the new counters).
