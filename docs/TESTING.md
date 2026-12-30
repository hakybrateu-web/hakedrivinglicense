# Testing guide — SAICIC VS VUČIĆ

## 1. Automated test suite

```bash
npm test
```

Runs 24 tests with the Node.js built-in test runner:

| File | What it covers |
|---|---|
| `test/unit.test.mjs` | keyword matching (diacritics, strictness), like thresholds, gift streak normalization, gift→tier resolution, damage→level mapping, weapon tier rules |
| `test/engine.test.mjs` | alternating team assignment, duplicate joins, team switching + cooldown, like upgrades per player, gift streak buffering (no double awards), stale streak flush, special attacks trigger, combat damage/kills/respawns, damage→level→size progression, match machine (results → next match), specials deal damage, max players, autoJoin toggle, player removal, event-queue overflow |
| `test/e2e.test.mjs` | boots the real HTTP+Socket.IO server: login/PIN, admin REST auth, config read/write, simulator via socket commands, snapshots at 10 Hz, joins/shots/damage/leaderboard on the wire, match admin commands, portrait upload + serving, progression persistence across a full server restart |

## 2. Load test

```bash
npm run stress                          # 150 viewers / 20 s
node scripts/stress.mjs --viewers 250 --seconds 30
```

Reports tick interval vs. target, tick work time, memory, damage/KOs,
level + weapon tier distribution and events dropped.
**Acceptance:** tick interval avg ≤ 150 ms (at 100 ms target), tick work
avg < 25 ms, zero critical drops. Verified result with 180 players:
tick work 0.5 ms avg / 0.8 ms p95, 12 MB heap — PASS.

## 3. Real TikTok LIVE verification (manual, required once)

The simulator cannot prove TikTok connectivity. Do this once before a real show:

1. `npm start`, open `/admin`, enter PIN.
2. Type a TikTok username that is currently LIVE (yours or a friend's) → **KONEKCIJA**.
   - Status must show `connected` and room id in the log.
3. Open the game page (`/`) on a phone/second window.
4. From another TikTok account (or ask viewers to):
   - **join the LIVE** → a new fighter appears within ~2 s, correct team, real avatar;
   - **re-enter** the stream → no duplicate player, same team;
   - **comment** `SAICIC` or `VUČIĆ` → character switches sides with animation;
   - **like** the stream (tap ❤) → after 100 likes the weapon-upgrade banner shows;
   - **send a Rose / Finger Heart / Money Gun / Universe** → weapon tiers,
     gift announcement and (for bigger gifts) special attacks fire.
5. If any step fails, see `docs/TROUBLESHOOTING.md`.

## 4. Browser / Android manual checks

| Check | How | Expected |
|---|---|---|
| Canvas fallback | open `/` in Chrome with WebGL blocked (chrome://flags → disable WebGL) | game still renders (Phaser CANVAS mode is default) |
| Fullscreen | tap ⛶ on Android | immersive 9:16, no browser bars |
| Portrait fit | rotate device | Phaser Scale.FIT letterboxes |
| Quality auto-scaling | watch for "PERFORMANS MOD" banner | appears after sustained < 25 FPS; names of small players hide, glows off |
| 150 players | run the simulator with 150 viewers and open `/` | UI stays responsive; snapshot interpolation keeps motion smooth |
| Avatars cached | DevTools → Network | each avatar loads once from `/avatars/...`, then memory cache |

## 5. Simulator safety rules

- Every simulated player is created with `sim: true` and nickname suffix `[SIM]`.
- The in-game viewer line shows `🤖 SIM AKTIVAN` while the simulator runs.
- Simulated gift announcements include `[SIM]` in the banner text.
- Simulator events never touch the TikTok connection stats (diamonds/likes counters on the admin panel show **real** traffic only).

## 6. ZIP completeness

```bash
npm run zip
```

Verify the archive contains: all `server/`, `public/` (including vendor libs,
fonts and assets), `config/`, `test/`, `scripts/`, `docs/`, `package.json`,
`package-lock.json`, `.env.example`, README. It must **not** contain
`node_modules`, `data/`, `dist/` or uploaded portraits (`public/uploads`).
