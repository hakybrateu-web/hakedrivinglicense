# Deployment — free options

The whole stack is one Node.js process (HTTP + Socket.IO + TikTok connector).
It needs ~100 MB RAM and no database.

## Option A — your own PC / laptop (recommended for streaming)

Best latency and zero cost. The streamer's phone and the PC must reach the server.

1. Install Node.js 20+.
2. Copy the project ZIP, unzip, then:

```bash
npm install
npm start
```

3. Find your PC's LAN IP (e.g. `192.168.1.42`).
4. On the phone (same Wi-Fi): open `http://192.168.1.42:3000/` for the game,
   `http://192.168.1.42:3000/admin/` for the admin panel.

Keep the terminal open while streaming. `Ctrl+C` stops everything cleanly.

### Keep it running (optional)

- Windows: `npx pm2 start server/index.js --name saicic-vucic && npx pm2 save`
- Linux/macOS: `npm i -g pm2 && pm2 start server/index.js && pm2 save`

## Option B — free VPS-style hosts (Render.com free tier, Fly.io, Railway trial)

Any host that runs `npm start` and supports **WebSocket** works. Example for
Render (free web service):

1. Push this repo to GitHub.
2. Create a *Web Service* → build `npm install`, start `npm start`.
3. Set env vars: `ADMIN_PIN`, optionally `API_KEY`, `TIKTOK_USERNAME`.
4. Render supports WebSockets and provides a HTTPS URL. Open
   `https://your-app.onrender.com/` on the phone.

Notes:
- Free instances sleep after inactivity; the TikTok connection re-establishes
  automatically on wake (reconnect with backoff is built in).
- `DATA_DIR` is ephemeral on free tiers — progression resets on redeploy.
  For persistence mount a disk (Render/Fly both offer small free disks) and
  set `DATA_DIR=/path/to/disk`.

## Option C — Oracle Cloud / Google Cloud free VPS

1. Create a free VM (Ubuntu).
2. `sudo apt install nodejs npm` (Node 20+; use NodeSource if needed).
3. Copy the project, `npm install`, then run under pm2:

```bash
sudo npm i -g pm2
pm2 start server/index.js --name saicic-vucic
pm2 startup && pm2 save
```

4. Open TCP port 3000 in the cloud firewall/security list.
5. Optional: put nginx with a Let's Encrypt certificate in front and proxy to
   `localhost:3000` **with WebSocket upgrade headers**:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
}
```

## The TikTok signing service

`TikTok-Live-Connector` signs its WebSocket connection through Euler Stream's
free endpoint. No account is needed for a single connection. If you get
`SignError`/`FetchIsLiveError` or you run many shows per day, register a free
API key at <https://www.eulerstream.com> and put it in `.env`:

```
API_KEY=your-free-key
```

The key is only used server-side and is never sent to browsers.

## Port / firewall summary

| Port | Purpose |
|---|---|
| TCP 3000 (default, `PORT` env) | game page, admin panel, avatars, Socket.IO (websocket + polling) |

One process, one port — nothing else to expose.

## Streaming the game into TikTok LIVE

1. Open the game page on the streaming phone (fullscreen via ⛶).
2. In TikTok's LIVE camera, choose **Mobile gaming / Screen share** and select
   the browser window showing the game.
3. Connect the admin panel (second device or a pop-up browser) so the match
   runs while you stream.

Keep the phone on a charger and enable *Stay awake* in developer options for
long streams.
