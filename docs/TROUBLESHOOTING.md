# Troubleshooting

## TikTok connection

**"Connection failed: UserOfflineError / FetchIsLiveError"**
The username is not LIVE right now, or the username is misspelled. The server
keeps polling every 15 s and connects automatically once the stream starts.

**"SignError" / repeated reconnects**
TikTok request signing goes through Euler Stream. Get a free API key at
eulerstream.com, put `API_KEY=...` in `.env` and restart.

**"Gave up reconnecting"**
Network instability or TikTok rate-limiting your IP. Press DISKONEKCIJA, wait
a minute, then KONEKCIJA again. Avoid running multiple server instances that
connect to the same TikTok account from one IP.

**Members/likes/gifts not arriving**
- Confirm the admin panel status is `connected` and the LIVE is running.
- TikTok delivers `MEMBER` events only for viewers that "join" the live —
  viewers already watching before the game connected will appear when they
  interact (like/comment/gift).
- Likes can arrive as batches (`likeCount` > 1) — this is normal and handled.
- Some regions require the streamer to enable third-party LIVE tools.

**Gifts never trigger specials**
Specials are mapped by gift name (`gifts.byName`) first, then by diamond value
(`gifts.byDiamonds`). If TikTok renames a gift in your region, add the local
name in the admin panel → *Mapa poklona*. Check the server log — every gift is
processed with its normalized name and diamond value.

## Game / rendering

**Black screen on the phone**
- Must be served over HTTP (not `file://`). Use the server URL.
- Chrome on Android is supported; very old WebViews may fail — use Chrome.
- Check `chrome://flags` WebGL is not disabled — although CANVAS rendering is
  the default, textures still need basic canvas support.

**"VEZA PREKINUTA" in the game**
The Socket.IO link dropped. The client reconnects automatically. If the phone
sleeps, tap the screen to wake the connection.

**Low FPS**
- The game auto-reduces quality ("PERFORMANS MOD" banner).
- Force it: admin → *Kvalitet* → `low` → save.
- Close other apps; keep the phone cool (thermal throttling is the #1 cause).
- Reduce max players per team (admin → *Max igrača po timu*).

**Avatars not showing**
Avatars are downloaded by the server from TikTok's CDN. If TikTok blocks the
server's IP, players keep the fallback team disc. Reconnect TikTok; avatars
retry on the next join. Check `data/avatars/` for downloaded files.

## Admin panel

**401 / wrong PIN**
Default PIN is `1234` (or `ADMIN_PIN` env). The PIN is set once at server
start — changing it in config files requires a restart for security.

**Config changes don't apply**
Most settings apply instantly (they are broadcast with the next snapshot).
Port changes require a restart. Save via **SAČUVAJ PODEŠAVANJA** — the button
flashes *SAČUVANO ✓* on success.

**Portraits don't change**
Upload a JPG/PNG/WebP under 5 MB. The game fetches `/api/portrait-path` and
caches by version — viewers see the new portrait on reconnect or match reset.

## Server

**`EADDRINUSE`**
Another process holds port 3000. Change `PORT` in `.env` or stop the other one.

**Progression disappeared after restart**
State persists to `data/state.json` every 15 s and on shutdown. If you run the
server in Docker/on a free host with an ephemeral filesystem, mount a volume
and point `DATA_DIR` to it. "RESTART MATCH" and "RESET SVEGA" intentionally
wipe match state — check which button you pressed.

**High memory**
Each cached avatar is kept on disk (not RAM). If `data/avatars` grows very
large after many shows, delete old files — players re-download on demand.

## Still stuck?

Run `npm test` (all 24 tests must pass) and `npm run stress` — if those pass
on your machine, the engine is healthy and the issue is connectivity/config.
Check the server console; every TikTok state change and every ingest error is
logged.
