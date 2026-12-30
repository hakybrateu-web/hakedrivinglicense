# Troubleshooting

## TikTok connection

**The panel says the connection failed**
Since the fix, the KONEKCIJA button reports the *real* result. Read the red
message under the buttons — it tells you exactly which category of problem
you have. Use **🩺 DIJAGNOSTIKA** to test reachability of tiktok.com,
eulerstream.com and the webcast API from the server itself.

**"Kanal trenutno NIJE LIVE" / status ČEKAM LIVE**
The username is valid but not streaming right now. The server polls every
15 s and connects automatically the moment the LIVE starts — just go live
and watch the status flip to `connected`.

**"SignError" / signing blocked**
TikTok request signing goes through Euler Stream. Get a free API key at
eulerstream.com, put `API_KEY=...` in `.env` and restart the server.

**DIJAGNOSTIKA shows ❌ for everything**
The machine running the server cannot reach TikTok at all:
- On a VPS/hosting: open outbound TCP 443 in the firewall, or the provider
  blocks TikTok (some datacenter IPs are blocked by TikTok — try a
  home/office machine or a different host).
- Locally: check your internet, VPN or antivirus firewall.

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

## Sound

**No sound at all**
Browsers block audio until the first tap — look for the **TAP ZA ZVUK**
hint and tap anywhere once. Then check the 🔊 (effects) and 🎵 (music)
buttons on the right edge; a muted state is remembered between visits.

**Music but no effects (or vice versa)**
The two buttons control them separately. Toggle each one.

**Sounds stutter on a slow phone**
Effects are rate-limited automatically during heavy battles. If it is still
rough, switch quality to `low` in the admin panel — audio load stays, visual
load drops.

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
