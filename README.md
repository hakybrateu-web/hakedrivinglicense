# SAICIC VS VUČIĆ — TikTok LIVE Battle Arena

A complete, self-contained **TikTok LIVE interactive battle game**. Real viewers
automatically become fighters in a two-team arcade arena: they join by watching,
their real TikTok profile pictures become their characters, likes upgrade their
weapons, gifts trigger spectacular special attacks, and actual damage dealt
levels them up on a persistent POWER leaderboard.

Built for **Android mobile browsers** (primary target: Honor 8X-class devices,
stable 30 FPS with 60 FPS on stronger phones) and for streaming to TikTok LIVE.

```
┌─────────────────────────────────────────────┐
│  SAIČIĆ   [red army]   VS   [blue army]  VUČIĆ │
│        automatic 5-minute matches           │
│   💯 likes → weapon tiers                    │
│   🎁 gifts → specials: rockets, thunder...   │
│   📊 damage → levels, size, leaderboard      │
└─────────────────────────────────────────────┘
```

---

## Features

| Requirement | Status |
|---|---|
| Real TikTok LIVE connection (username based) | ✅ `tiktok-live-connector` v2 on the backend |
| Automatic viewer joining (MEMBER event) | ✅ no comment/button/gift required |
| Real profile pictures, cached server-side | ✅ downloaded once, served from `/avatars/` |
| Balanced alternating team assignment | ✅ fewer-players rule + alternating tie-break |
| Duplicate viewer prevention | ✅ TikTok userId dedupe, rejoin keeps progression |
| Team switch by comment (`SAICIC` / `VUČIĆ`) | ✅ diacritics/case tolerant, cooldown, strict matching |
| Automatic combat, KOs, respawns | ✅ server-authoritative 10 Hz simulation |
| 100 likes = weapon upgrade (per viewer) | ✅ streak/batch safe counters |
| Gifts → weapon tiers + special attacks | ✅ diamond-value + gift-name mapping, configurable |
| Special attacks with real gameplay effects | ✅ rockets, bullet storm, thunder, tornado, fire lotus, meteors, dragon palm, heal & shield, combo |
| Damage → level/size/leaderboard progression | ✅ cumulative, persistent across restarts |
| 5-minute matches, auto next match | ✅ countdown → fighting → results → next |
| 150+ viewers | ✅ stress-tested (see `docs/TESTING.md`) |
| Android Chrome, Canvas rendering, quality auto-scaling | ✅ Phaser 3 Canvas mode + FPS monitor |
| Mobile admin panel | ✅ `/admin` — connect, match control, config, portraits, simulator |
| Fake-viewer simulator | ✅ clearly labelled `[SIM]`, never mixed with real events |
| Free / open-source only | ✅ MIT + OFL assets, no paid services |

---

## Quick start (local)

Requirements: **Node.js 20+** (Node 22 recommended), npm.

```bash
npm install
npm start
```

- Game:     <http://localhost:3000/>
- Admin:    <http://localhost:3000/admin/> (default PIN `1234`)

On the admin panel:

1. Type your TikTok username (without `@`) and press **KONEKCIJA**.
   - Status shows the live connection state. If it fails, the panel shows
     the exact reason (channel not LIVE / signing needs a free API key /
     server network blocked) — use the **🩺 DIJAGNOSTIKA** button to test
     reachability of tiktok.com, eulerstream.com and the webcast API
     from the server.
2. Go LIVE on TikTok. New viewers appear in the arena automatically.
   If the channel was offline, the server polls every 15 s and connects
   the moment you go live (status: **ČEKAM LIVE**).
3. Use **START / PAUZA / RESTART** to control matches.
4. Test everything without a live stream with the **SIMULATOR** card
   (simulated players are always labelled `[SIM]`), or simply tap the
   **🤖 DEMO** button directly on the game page — no login required.

> **Note:** the game must be streamed into TikTok from your phone with the game
> visible on screen (screen-record / camera capture of the phone screen showing
> the game), or cast the game page to OBS via a screen window. The TikTok
> connection itself runs on the server — the browser only shows the arena.

Open the game on the phone you stream from, tap the ⛶ button for fullscreen,
and keep the page open. Everything else happens automatically.

## Demo mode (fake viewers, no TikTok)

Tap **🤖 DEMO** on the game page: ~40 fake viewers instantly join, alternate
teams, send likes/gifts and trigger special attacks — the whole game without a
LIVE stream. Tap again to stop. Demo players are always marked `[SIM]` /
`🤖` and never mix with real TikTok viewers.

## Sound & music

The game plays a **procedural war-battle music loop** (taiko drums, war
horns, military snare — composed in code for this project, CC0), a crowd
ambience bed and sound effects (joins, gifts, weapon upgrades, hits,
explosions, specials, match jingles). Browsers require one tap before
audio starts — the game shows a **TAP ZA ZVUK** hint. Two buttons on the
game screen: **🔊** toggles effects, **🎵** toggles music/ambience
(preferences are remembered).

## Networking that survives hostile proxies

The client tries Socket.IO (polling → WebSocket upgrade). If a carrier or
preview proxy swallows the handshake, the game **automatically switches to
plain-HTTP** (`GET /api/feed`, `POST /api/admin`) — the same paths that
already deliver the page. The on-screen chip shows the active channel:
`NET: POLL ✓` / `NET: WS ✓` / `NET: HTTP ✓` / `NET: OFF`.

## TikTok connection from the game screen

Tap **📡 TIKTOK** on the game page: enter your TikTok username (+ admin PIN,
default 1234, only the first time) and tap **SPOJI SE**. The answer is the
real connection result with a friendly Serbian error if it fails
(not LIVE / signing key / network). The full panel with **🩺 DIJAGNOSTIKA**
is still available under **🎯 ADMIN**.

---

## Configuration

All game rules live in [`config/game.default.json`](config/game.default.json).
The admin panel writes overrides to `data/config.json` (survives restarts).

- **match** — duration, countdown, results time, keep-progress rules
- **likes** — threshold (default 100 likes → +1 weapon tier), max tier
- **gifts.byName** — map TikTok gift names to weapon tiers / specials
- **gifts.byDiamonds** — fallback mapping by diamond value
- **progression.damageThresholds** — damage needed for each level
- **combat** — respawn delay, HP, catch-up rubber-banding, arena size, max players
- **teamSwitch** — keywords per team, cooldown
- **perf.quality** — `auto` (FPS-driven), `low`, `high`

Environment variables (see `.env.example`): `PORT`, `ADMIN_PIN`,
`TIKTOK_USERNAME`, `API_KEY` (free Euler Stream key — only needed if TikTok
signing is blocked in your region), `SIM_AUTO`, `SIM_VIEWERS`, `DATA_DIR`.

---

## Project layout

```
config/game.default.json   all balance/gameplay configuration
server/
  index.js                 HTTP + Socket.IO + admin REST API
  game.js                  GameServer: joins, likes, gifts, specials, snapshots
  combat.js                server-authoritative battle simulation (10 Hz)
  match.js                 match state machine
  players.js               player model + progression rules
  tiktok.js                TikTok LIVE connection manager (backend only)
  simulator.js             fake viewers for testing (labelled [SIM])
  avatars.js               profile picture cache + serving
  config.js / store.js     config layering + JSON persistence
public/
  index.html               the game (vertical 9:16, Phaser CANVAS)
  js/game.js               Phaser client: snapshots, interpolation, HUD
  js/ui.js                 HUD panels, announcements, leaderboards
  js/fx.js                 pooled bullets/explosions/special FX
  js/textures.js           runtime-generated textures
  admin/index.html         mobile admin panel
  assets/                  background + commander emblems (original art)
  vendor/                  phaser.min.js, socket.io.min.js (bundled)
  fonts/                   Russo One (OFL licence)
test/                      unit + engine + e2e test suite (node --test)
scripts/                   stress.mjs (150-player load test), package-zip.mjs
docs/                      TESTING.md, DEPLOYMENT.md, TROUBLESHOOTING.md
```

---

## How the TikTok integration works

1. The **backend** loads `tiktok-live-connector` and connects to
   `TikTokLiveConnection(uniqueId)` — username based, no login required.
2. It subscribes to `MEMBER`, `CHAT`, `LIKE`, `GIFT`, `ROOM_USER`,
   `FOLLOW`, `SHARE` and `STREAM_END` events and normalizes them
   (gift streaks via `repeatEnd`, like batches via `likeCount`).
3. A **bounded event queue** feeds the game simulation (protects against floods).
4. The browser receives only sanitized game events over Socket.IO
   (`init`, 10 Hz snapshots, batched game events) — TikTok internals and
   secrets never reach the client.
5. Profile pictures are downloaded once by the backend and served from
   `/avatars/<userId>.jpg` with long cache headers.

The connector's WebSocket signing uses the free Euler Stream service. If TikTok
or Euler rate-limits you, create a **free** API key at eulerstream.com and set
`API_KEY=` in `.env`. See `docs/TROUBLESHOOTING.md`.

---

## Testing

```bash
npm test          # unit + engine + e2e (24 tests)
npm run stress    # 150+ viewer load test of the simulation
```

Full manual test matrix: [`docs/TESTING.md`](docs/TESTING.md).

The built-in **simulator** generates joins, likes, gifts and team switches
without TikTok. Simulated players are flagged `sim: true` and always shown
with a `[SIM]` badge in-game and in the admin panel, so simulated and real
activity can never be confused. **Passing simulator tests does not prove
TikTok connectivity** — verify with a real LIVE session (see TESTING.md §3).

---

## Packaging & deployment

```bash
npm run zip       # builds dist/saicic-vs-vucic.zip (source + assets + docs)
```

Deployment options (free tiers) and a VPS guide: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
Troubleshooting: [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md).

---

## Credits & licences

- [`zerodytrash/TikTok-Live-Connector`](https://github.com/zerodytrash/TikTok-Live-Connector) — AGPL-3.0, used as an npm dependency (unmodified).
- [`phaser`](https://github.com/phaserjs/phaser) — MIT, bundled `vendor/phaser.min.js`.
- [`socket.io`](https://github.com/socketio/socket.io) — MIT, bundled `vendor/socket.io.min.js`.
- Russo One font — SIL Open Font License (bundled woff2).
- Audio (licence texts in `public/assets/licenses/`):
  - *War Drum March* — original procedural composition generated for this
    project (numpy/soundfile, no third-party samples), CC0
  - *Scifi City ambient loop* — TinyWorlds, OpenGameArt, CC0 (crowd ambience)
  - *Casino Audio* & *Interface Sounds* — Kenney.nl, CC0 (sound effects)
- Background arena + commander emblems — original AI-generated artwork created for this project, MIT, no real persons depicted.
- Reference projects studied (not copied): TikTok-Chat-Reader, TikTokLive (python), k0d1r/, ymetdev/, obulut05/, northoniserhardt/ live-game repos, KayKit assets (not used — all visuals are generated at runtime).

This project: MIT licence. Game concept recreated generically — no branding,
photographs or likeness of any real person is used or endorsed.
