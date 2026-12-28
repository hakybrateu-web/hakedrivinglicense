"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Game, type GameSnapshot } from "@/game/engine";
import { audio } from "@/game/audio";
import type { Viewer } from "@/game/avatars";
import { TikTokClient } from "@/game/tiktokClient";
import { DEFAULT_SETTINGS, type AdminSettings, type GiftOverlay, type LiveState, type LiveViewer } from "@/game/liveTypes";

type Panel = null | "connect" | "waiting" | "history" | "settings" | "how" | "admin";

interface HistoryRow {
  id?: number;
  licenseNo: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  vehicleId: string;
  vehicleName: string;
  category: string;
  licenseClass: string;
  source: string;
}

const EMPTY_SNAP: GameSnapshot = { ready: false, playing: false, waiting: 0, served: 0, duplicates: 0, activeName: null, activeStep: "", visible: 0, fps: 0 };

const avatarSrc = (v: { source?: string; avatarUrl: string | null }) => (v.avatarUrl && !v.avatarUrl.startsWith("demo:") ? `/api/avatar?u=${encodeURIComponent(v.avatarUrl)}` : null);

const ago = (t: number | null) => {
  if (!t) return "never";
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
};

function statusInfo(live: LiveState | null, stream: boolean) {
  if (!live) return { color: "#8b93a7", label: stream ? "Not connected" : "Server offline" };
  switch (live.status) {
    case "connected":
      return { color: "#3ddc97", label: "Live Connected" };
    case "connecting":
      return { color: "#ffb02e", label: "Connecting…" };
    case "reconnecting":
      return { color: "#ffb02e", label: "Reconnecting…" };
    case "error":
      return { color: "#ff5a5a", label: "Connection error" };
    case "disconnected":
      return { color: "#8b93a7", label: "Disconnected" };
    default:
      return { color: "#8b93a7", label: "Not connected" };
  }
}

export default function GameApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const clientRef = useRef<TikTokClient | null>(null);
  const liveActiveRef = useRef(false);
  const [snap, setSnap] = useState<GameSnapshot>(EMPTY_SNAP);
  const [live, setLive] = useState<LiveState | null>(null);
  const [stream, setStream] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [, force] = useState(0);
  const [username, setUsername] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [qTick, setQTick] = useState(0);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [giftBanner, setGiftBanner] = useState<GiftOverlay | null>(null);
  const giftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [adminSettings, setAdminSettings] = useState<AdminSettings>(DEFAULT_SETTINGS);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [queueFilter, setQueueFilter] = useState<"all" | "priority" | "normal">("all");
  const [testBusy, setTestBusy] = useState(false);

  /* ---- boot game + TikTok client ---- */
  useEffect(() => {
    const canvas = canvasRef.current!;
    const game = new Game(canvas);
    gameRef.current = game;
    (window as unknown as { __game?: Game }).__game = game;
    const unsub = game.subscribe(setSnap);
    let qTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubQ = game.queue.subscribe(() => {
      if (qTimer) return;
      qTimer = setTimeout(() => {
        qTimer = null;
        setQTick((x) => x + 1);
      }, 300);
    });
    const toViewer = (v: LiveViewer): Viewer => ({
      key: v.key,
      uniqueId: v.uniqueId,
      nickname: v.nickname,
      avatarUrl: v.avatarUrl,
      source: v.source === "test" ? "test" : "live",
      seq: v.seq,
      tier: v.tier,
      qualifiedAt: v.qualifiedAt,
      likes: v.likes,
      likeEvents: v.likeEvents,
      likeBoosted: v.likeBoosted,
      giftEvents: v.giftEvents,
      giftDiamonds: v.giftDiamonds,
      giftComboBest: v.giftComboBest,
      badges: v.badges,
      supercarId: v.supercarId,
      supercarName: v.supercarName,
      supercarCount: v.supercarCount,
      test: v.test,
    });

    const showGift = (g: GiftOverlay) => {
      setGiftBanner(g);
      if (giftTimerRef.current) clearTimeout(giftTimerRef.current);
      const ms = g.supercarId ? 5200 : g.tier === "premium" ? 4500 : g.tier === "medium" ? 3600 : 2800;
      giftTimerRef.current = setTimeout(() => setGiftBanner(null), ms);
      if (g.supercarId) audio.play("supercar_reveal", { vol: 0.9, gap: 200 });
      else if (g.tier === "premium") audio.play("gift_premium", { vol: 0.85, gap: 200 });
      else if (g.tier === "medium") audio.play("gift_big", { vol: 0.8, gap: 200 });
      else audio.play("gift_small", { vol: 0.75, gap: 150 });
    };

    const client = new TikTokClient({
      onJoin: (v) => {
        if (!liveActiveRef.current) {
          liveActiveRef.current = true;
          game.clearViewers("demo");
        }
        game.addViewer(toViewer(v));
      },
      onUpdate: (v) => {
        const mapped = toViewer(v);
        if (!game.queue.update(mapped) && !v.served) {
          game.addViewer(mapped);
        }
      },
      onServedReplay: (v) => game.queue.addServed(toViewer(v)),
      onSnapshot: (snapshot) => {
        const viewers = snapshot.waiting.map(toViewer);
        if (viewers.some((v) => v.source === "live")) {
          liveActiveRef.current = true;
          game.clearViewers("demo");
        }
        game.queue.replace(viewers);
        game.setPaused(snapshot.paused);
        setAdminSettings(snapshot.settings);
      },
      onGift: showGift,
      onLike: (info) => {
        if (info.tier <= 1) audio.play("priority_pop", { vol: 0.75, gap: 300 });
      },
      onState: (s) => {
        setLive(s);
        setAdminSettings(s.settings);
        game.setPaused(s.settings.paused);
        const active = s.status === "connecting" || s.status === "connected" || s.status === "reconnecting";
        if (active && !liveActiveRef.current) {
          liveActiveRef.current = true;
          game.clearViewers("demo");
        }
      },
      onReset: () => {
        game.clearViewers("live");
        game.clearViewers("test");
      },
      onStream: setStream,
    });
    clientRef.current = client;
    client.start();

    game.init().catch((e) => setLoadError(String(e)));

    const unlock = () => {
      void audio.unlock();
      audio.nudge();
    };
    const evs = ["pointerup", "click", "touchend", "keydown"] as const;
    evs.forEach((e) => document.addEventListener(e, unlock, { passive: true }));
    const offAudio = audio.onChange(() => force((x) => x + 1));
    try {
      setUsername(localStorage.getItem("dlc-username") ?? "");
    } catch {
      /* ignore */
    }
    return () => {
      evs.forEach((e) => document.removeEventListener(e, unlock));
      if (giftTimerRef.current) clearTimeout(giftTimerRef.current);
      offAudio();
      unsub();
      unsubQ();
      client.stop();
      game.dispose();
      gameRef.current = null;
    };
  }, []);

  const liveStatus = live?.status;
  const liveBusy = liveStatus === "connecting" || liveStatus === "connected" || liveStatus === "reconnecting";
  liveActiveRef.current = liveActiveRef.current || liveBusy;

  const doConnect = useCallback(async () => {
    setErr("");
    if (!username.trim()) {
      setErr("Enter the @username of the TikTok account that is LIVE.");
      return;
    }
    void audio.unlock();
    audio.play("click");
    try {
      localStorage.setItem("dlc-username", username.trim());
    } catch {
      /* ignore */
    }
    setBusy(true);
    const r = await clientRef.current!.connect(username.trim(), apiKey.trim());
    setBusy(false);
    if (!r.ok) setErr(r.error ?? "Connection failed");
  }, [username, apiKey]);

  const doDisconnect = useCallback(async () => {
    setBusy(true);
    audio.play("click");
    const r = await clientRef.current!.disconnect();
    setBusy(false);
    liveActiveRef.current = false;
    if (!r.ok) setErr(r.error ?? "Disconnect failed");
    else setErr("");
  }, []);

  const play = async () => {
    await audio.unlock();
    audio.play("select", { vol: 0.8 });
    gameRef.current?.begin();
    setPlaying(true);
  };

  const openHistory = async () => {
    setPanel("history");
    try {
      const r = await fetch("/api/licenses");
      const j = await r.json();
      setHistory(j.rows ?? []);
      setHistoryTotal(j.total ?? 0);
    } catch {
      /* ignore */
    }
  };

  const open = (p: Panel) => {
    audio.play("click", { vol: 0.7 });
    if (p === "history") void openHistory();
    else setPanel(p);
  };

  const si = statusInfo(live, stream);
  const game = gameRef.current;
  const demoAllowed = !liveBusy && !liveActiveRef.current;
  const s = audio.settings;

  const waitingRows = game ? game.queue.all().slice(0, 250) : [];
  void qTick;

  const connectBlock = (
    <div>
      <div className="dlc-muted" style={{ marginBottom: "0.4em" }}>
        TikTok LIVE username (the account that is streaming right now)
      </div>
      <input
        className="dlc-input"
        placeholder="@username"
        value={username}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => setUsername(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !busy && doConnect()}
      />
      <details style={{ margin: "0.5em 0" }}>
        <summary className="dlc-muted" style={{ cursor: "pointer" }}>
          Optional: Euler Stream API key {live?.hasEulerKey ? "(configured on server)" : ""}
        </summary>
        <input className="dlc-input" style={{ marginTop: "0.4em" }} type="password" placeholder="API key (or set TIKTOK_EULER_API_KEY)" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
      </details>
      <div style={{ display: "flex", gap: "0.6em", margin: "0.6em 0" }}>
        <button className="dlc-btn green" style={{ flex: 1 }} disabled={busy || liveStatus === "connecting"} onClick={doConnect}>
          {busy && !liveBusy ? "CONNECTING…" : "CONNECT"}
        </button>
        <button className="dlc-btn red" style={{ flex: 1 }} disabled={busy || !liveBusy} onClick={doDisconnect}>
          DISCONNECT
        </button>
      </div>
      <div className="dlc-chip" style={{ marginBottom: "0.5em" }}>
        <span className="dlc-dot" style={{ background: si.color }} />
        <div>
          <div>{si.label}{live?.username ? ` · @${live.username}` : ""}</div>
          <div className="dlc-muted">{live?.message ?? "Not connected"}</div>
        </div>
      </div>
      {(err || live?.diagnostics.lastError) && (
        <div style={{ background: "#5a1f28", border: "0.15em solid #ff6b6b", borderRadius: "0.6em", padding: "0.5em 0.7em", fontFamily: "system-ui", fontSize: "0.8em", letterSpacing: 0, marginBottom: "0.6em" }}>
          ⚠ {err || live?.diagnostics.lastError}
        </div>
      )}
      <div className="dlc-muted" style={{ margin: "0.6em 0 0.3em" }}>
        JOIN EVENT DIAGNOSTICS
      </div>
      <div className="dlc-diag">
        <span>Event stream to game</span>
        <b style={{ color: stream ? "#3ddc97" : "#ff5a5a" }}>{stream ? "online" : "reconnecting"}</b>
        <span>JOIN events received</span>
        <b>{live?.diagnostics.memberEventsReceived ?? 0}</b>
        <span>Chat messages received</span>
        <b>{live?.diagnostics.chatEventsReceived ?? 0}</b>
        <span>Viewers accepted</span>
        <b>{live?.diagnostics.joinsAccepted ?? 0}</b>
        <span>of which via first chat</span>
        <b>{live?.diagnostics.joinsFromChat ?? 0}</b>
        <span>Duplicates ignored</span>
        <b>{live?.diagnostics.duplicatesIgnored ?? 0}</b>
        <span>Missing profile picture</span>
        <b>{live?.diagnostics.missingPicture ?? 0}</b>
        <span>Events without identity</span>
        <b>{live?.diagnostics.missingIdentity ?? 0}</b>
        <span>Last JOIN</span>
        <b>{ago(live?.diagnostics.lastJoinAt ?? null)}</b>
        <span>Reconnect attempts</span>
        <b>{live?.diagnostics.reconnectAttempts ?? 0}</b>
        <span>Room id</span>
        <b>{live?.diagnostics.roomId ?? "–"}</b>
        <span>In queue / issued</span>
        <b>
          {snap.waiting} / {snap.served}
        </b>
      </div>
      <div className="dlc-muted" style={{ margin: "0.9em 0 0.3em" }}>
        TEST MODE (server-synced JOIN / LIKE / GIFT simulation)
      </div>
      <div style={{ display: "flex", gap: "0.4em", flexWrap: "wrap", marginBottom: "0.6em" }}>
        <button className="dlc-btn" disabled={testBusy} onClick={async () => { setTestBusy(true); await clientRef.current?.simulate("join", { count: 1 }); setTestBusy(false); }}>
          +1 Join
        </button>
        <button className="dlc-btn" disabled={testBusy} onClick={async () => { setTestBusy(true); await clientRef.current?.simulate("join", { count: 5 }); setTestBusy(false); }}>
          +5 Join
        </button>
        <button className="dlc-btn" disabled={testBusy} onClick={async () => { setTestBusy(true); await clientRef.current?.simulate("like", { count: adminSettings.likeThreshold }); setTestBusy(false); }}>
          +{adminSettings.likeThreshold} Likes
        </button>
        <button className="dlc-btn" disabled={testBusy} onClick={async () => { setTestBusy(true); await clientRef.current?.simulate("gift", { name: "Rose", diamonds: 1, repeatCount: 1, comboCount: 1 }); setTestBusy(false); }}>
          Rose Gift
        </button>
        <button className="dlc-btn" disabled={testBusy} onClick={async () => { setTestBusy(true); await clientRef.current?.simulate("gift", { name: "Galaxy", diamonds: Math.max(1000, adminSettings.supercarMin), repeatCount: 1, comboCount: 1 }); setTestBusy(false); }}>
          Supercar Gift
        </button>
      </div>
      <div className="dlc-muted" style={{ margin: "0.9em 0 0.3em" }}>
        DEMO MODE (local only – no server queue)
      </div>
      <div style={{ display: "flex", gap: "0.5em", flexWrap: "wrap" }}>
        <button className="dlc-btn" disabled={!demoAllowed} onClick={() => game?.addDemoViewers(1)}>
          +1
        </button>
        <button className="dlc-btn" disabled={!demoAllowed} onClick={() => game?.addDemoViewers(8)}>
          +8
        </button>
        <button className="dlc-btn" disabled={!demoAllowed} onClick={() => game?.addDemoViewers(300)}>
          +300 stress test
        </button>
        <button className="dlc-btn" disabled={!demoAllowed} onClick={() => game?.clearViewers("demo")}>
          Clear demo
        </button>
      </div>
      {!demoAllowed && <div className="dlc-muted" style={{ marginTop: "0.4em" }}>Demo viewers are disabled while a real LIVE session is active.</div>}
    </div>
  );

  return (
    <div className="dlc-root">
      <div className="dlc-frame">
        <canvas ref={canvasRef} />
        <div className="dlc-ui">
          {!snap.ready && (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: "#1b1226", fontSize: "1.6em" }}>
              {loadError ? `Could not load: ${loadError}` : "Loading the office…"}
            </div>
          )}

          {/* ---------- top HUD ---------- */}
          <div style={{ position: "absolute", top: "0.6%", left: "2.5%", right: "2.5%", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.5em" }}>
            <button className="dlc-chip" style={{ cursor: "pointer", color: "#fff", font: "inherit", textAlign: "left" }} onClick={() => open("connect")}>
              <svg viewBox="0 0 24 24" width="1.5em" height="1.5em" fill="#fff" aria-hidden>
                <path d="M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.7 5.7 0 1 0 4.9 5.7V9a7.4 7.4 0 0 0 4.3 1.4V7.3a4.3 4.3 0 0 1-3.2-1.5z" />
              </svg>
              <div style={{ display: "flex", alignItems: "center", gap: "0.4em", fontSize: "0.85em", whiteSpace: "nowrap" }}>
                <span className="dlc-dot" style={{ background: si.color }} />
                {live?.status === "connected" ? `LIVE @${(live.username ?? "").slice(0, 12)}` : si.label}
                <span style={{ color: "#ffd23c" }}>· {snap.waiting} waiting</span>
              </div>
            </button>
            <div style={{ display: "flex", gap: "0.4em" }}>
              <button className={`dlc-icon-btn ${s.sfxOn ? "" : "off"}`} aria-label="Toggle sound effects" onClick={() => { audio.setSfxOn(!s.sfxOn); audio.play("toggle"); }}>
                <svg viewBox="0 0 24 24" width="1.4em" height="1.4em" fill="#fff" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
                  <path d="M3 9v6h4l5 4V5L7 9H3z" />
                  {s.sfxOn ? <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" /> : <path d="M16 9l5 6M21 9l-5 6" fill="none" />}
                </svg>
              </button>
              <button className={`dlc-icon-btn ${s.musicOn ? "" : "off"}`} aria-label="Toggle music" onClick={() => audio.setMusicOn(!s.musicOn)}>
                <svg viewBox="0 0 24 24" width="1.4em" height="1.4em" fill="#fff" stroke="#fff" strokeWidth="1.4" aria-hidden>
                  <path d="M9 18V6l11-2v12" fill="none" />
                  <circle cx="7" cy="18" r="3" />
                  <circle cx="18" cy="16" r="3" />
                  {!s.musicOn && <path d="M3 3l18 18" stroke="#ff8a8a" strokeWidth="2.4" />}
                </svg>
              </button>
              <button className="dlc-icon-btn" aria-label="Settings" onClick={() => open("settings")}>
                ⚙
              </button>
            </div>
          </div>

          {/* ---------- gift overlay ---------- */}
          {giftBanner && (
            <div
              style={{
                position: "absolute",
                top: "7%",
                left: "5%",
                right: "5%",
                zIndex: 25,
                pointerEvents: "none",
                display: "flex",
                alignItems: "center",
                gap: "0.6em",
                padding: "0.55em 0.8em",
                borderRadius: "1em",
                border: `0.18em solid ${giftBanner.supercarId ? "#ff477e" : giftBanner.tier === "premium" ? "#ffd23c" : giftBanner.tier === "medium" ? "#a855f7" : "#4cc9f0"}`,
                background: giftBanner.supercarId
                  ? "linear-gradient(135deg, rgba(60,10,36,0.96), rgba(27,18,38,0.96))"
                  : "rgba(27,18,38,0.94)",
                boxShadow: giftBanner.supercarId
                  ? "0 0 24px rgba(255,71,126,0.65)"
                  : "0 4px 16px rgba(0,0,0,0.45)",
              }}
            >
              {avatarSrc({ avatarUrl: giftBanner.avatarUrl }) ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={avatarSrc({ avatarUrl: giftBanner.avatarUrl })!}
                  alt=""
                  style={{ width: "2.6em", height: "2.6em", borderRadius: "50%", border: "0.14em solid #fff", objectFit: "cover" }}
                />
              ) : (
                <span className="ph" style={{ width: "2.6em", height: "2.6em", flexShrink: 0 }}>
                  {giftBanner.nickname.slice(0, 1).toUpperCase()}
                </span>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: "0.95em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#fff" }}>
                  {giftBanner.nickname}{" "}
                  <span style={{ color: "#ffd23c" }}>
                    sent {giftBanner.giftName}
                    {giftBanner.comboCount > 1 ? ` ×${giftBanner.comboCount}` : giftBanner.repeatCount > 1 ? ` ×${giftBanner.repeatCount}` : ""}
                  </span>
                </div>
                <div style={{ fontSize: "0.75em", color: giftBanner.supercarId ? "#ff8fb3" : "#b8c1d9" }}>
                  {giftBanner.supercarId
                    ? `SUPERCAR UNLOCKED: ${giftBanner.supercarName ?? "Exclusive Supercar"}!`
                    : giftBanner.tier === "premium" || giftBanner.tier === "medium"
                      ? "GIFT VIP PRIORITY"
                      : "PRIORITY BOOST"}
                  {giftBanner.diamonds > 0 ? ` · ${giftBanner.diamonds}💎` : ""}
                </div>
              </div>
              {giftBanner.giftIcon && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={giftBanner.giftIcon}
                  alt=""
                  style={{ width: "2.5em", height: "2.5em", objectFit: "contain", flexShrink: 0 }}
                />
              )}
            </div>
          )}

          {/* ---------- start menu ---------- */}
          {!playing && snap.ready && (
            <div style={{ position: "absolute", inset: 0, background: "linear-gradient(rgba(13,8,20,0.72), rgba(13,8,20,0.5) 45%, rgba(13,8,20,0.82))", zIndex: 10 }}>
              <div style={{ position: "absolute", top: "9%", left: 0, right: 0 }} className="dlc-logo">
                <div style={{ fontSize: "5.6em", color: "#fff" }}>Driving</div>
                <div style={{ fontSize: "6.4em", color: "#ffcc1a", marginTop: "0.02em" }}>License</div>
                <div style={{ fontSize: "3.2em", color: "#fff", marginTop: "0.04em" }}>Club 🚗</div>
              </div>
              <div className="dlc-chip" style={{ position: "absolute", left: "4%", top: "46%", flexDirection: "column", alignItems: "flex-start", padding: "0.6em 0.9em" }}>
                <div className="dlc-muted">👥 Waiting in queue</div>
                <div style={{ fontSize: "2.6em", lineHeight: 1 }}>{snap.waiting}</div>
                <div style={{ display: "flex", gap: "0.4em", alignItems: "center" }}>
                  <span className="dlc-dot" style={{ background: si.color }} />
                  {si.label}
                </div>
              </div>
              <div style={{ position: "absolute", left: "16%", right: "16%", top: "64%", display: "flex", flexDirection: "column", gap: "0.7em", alignItems: "stretch" }}>
                <button className="dlc-btn play dlc-pulse" onClick={play}>
                  ▶ PLAY
                </button>
                <button className="dlc-btn" onClick={() => open("settings")}>
                  ⚙ SETTINGS
                </button>
                <button className="dlc-btn" onClick={() => open("how")}>
                  ⓘ HOW TO PLAY
                </button>
              </div>
              <button className="dlc-btn" style={{ position: "absolute", left: "3%", bottom: "3%", display: "flex", gap: "0.4em", alignItems: "center" }} onClick={() => open("connect")}>
                📡 TIKTOK CONNECT
              </button>
              <button className="dlc-btn" style={{ position: "absolute", right: "3%", bottom: "3%", display: "flex", gap: "0.4em", alignItems: "center" }} onClick={() => open("history")}>
                🏆 LICENSE HISTORY
              </button>
            </div>
          )}

          {/* ---------- in-game bottom bar ---------- */}
          {playing && (
            <div style={{ position: "absolute", left: "2.5%", right: "2.5%", bottom: "1%", display: "flex", flexDirection: "column", gap: "0.35em" }}>
              {/* PNG TikTok Gift Reward Bar (display-only guide; viewers send gifts in TikTok) */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                  gap: "0.28em",
                  background: "rgba(20, 13, 31, 0.88)",
                  border: "0.12em solid rgba(255, 210, 60, 0.45)",
                  borderRadius: "0.85em",
                  padding: "0.28em 0.35em",
                }}
              >
                {[
                  { img: "/assets/gifts/gift_rose.png", title: "1× Rose", desc: "1st in line", color: "#ff6b9d" },
                  { img: "/assets/gifts/gift_heart.png", title: `${adminSettings.likeThreshold} Likes`, desc: "Skip half line", color: "#4cc9f0" },
                  { img: "/assets/gifts/gift_gem.png", title: "5× Rose / Gem", desc: "Supercar + #1", color: "#a855f7" },
                  { img: "/assets/gifts/gift_crown.png", title: "Crown / Big", desc: "VIP Supercar", color: "#ffd23c" },
                ].map((g) => (
                  <div
                    key={g.title}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.25em",
                      background: "rgba(255,255,255,0.06)",
                      borderRadius: "0.55em",
                      padding: "0.2em 0.28em",
                      minWidth: 0,
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={g.img} alt={g.title} style={{ width: "1.9em", height: "1.9em", objectFit: "contain", flexShrink: 0 }} />
                    <div style={{ minWidth: 0, lineHeight: 1.1 }}>
                      <div style={{ fontSize: "0.62em", color: g.color, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.title}</div>
                      <div style={{ fontSize: "0.55em", color: "#eef2ff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{g.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="dlc-chip" style={{ justifyContent: "center", textAlign: "center", fontSize: "0.92em" }}>
                {snap.activeName ? (
                  <span>
                    <span style={{ color: "#ffd23c" }}>{snap.activeName}</span> · {snap.activeStep}
                  </span>
                ) : (
                  <span>{snap.activeStep || "Office is open"}</span>
                )}
              </div>
              <div style={{ display: "flex", gap: "0.4em" }}>
                <button className="dlc-btn" style={{ flex: 1, padding: "0.4em 0.25em", fontSize: "0.85em" }} onClick={() => open("waiting")}>
                  👥 {snap.waiting}
                </button>
                <button className="dlc-btn" style={{ flex: 1, padding: "0.4em 0.25em", fontSize: "0.85em" }} onClick={() => open("history")}>
                  🏆 LICENSES
                </button>
                <button className="dlc-btn" style={{ flex: 1, padding: "0.4em 0.25em", fontSize: "0.85em" }} onClick={() => open("admin")}>
                  🛡 ADMIN
                </button>
                <button className="dlc-btn" style={{ flex: 1, padding: "0.4em 0.25em", fontSize: "0.85em" }} onClick={() => open("connect")}>
                  📡 LIVE
                </button>
              </div>
            </div>
          )}

          {/* ---------- panels ---------- */}
          {panel && (
            <div className="dlc-sheet" role="dialog">
              <div className="dlc-sheet-head">
                <span>
                  {panel === "connect" && "TikTok LIVE connection"}
                  {panel === "waiting" && `Waiting list (${snap.waiting})`}
                  {panel === "history" && `License history (${historyTotal})`}
                  {panel === "admin" && "Admin controls"}
                  {panel === "settings" && "Settings"}
                  {panel === "how" && "How to play"}
                </span>
                <button className="dlc-icon-btn" aria-label="Close" onClick={() => setPanel(null)}>
                  ✕
                </button>
              </div>
              <div className="dlc-sheet-body">
                {panel === "connect" && connectBlock}

                {panel === "admin" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.9em" }}>
                    <div style={{ display: "flex", gap: "0.5em", flexWrap: "wrap" }}>
                      {!resetConfirm ? (
                        <button
                          className="dlc-btn red"
                          style={{ flex: 1 }}
                          onClick={() => setResetConfirm(true)}
                        >
                          RESET QUEUE
                        </button>
                      ) : (
                        <>
                          <button
                            className="dlc-btn red"
                            style={{ flex: 1 }}
                            onClick={async () => {
                              setResetConfirm(false);
                              const res = await clientRef.current?.admin("reset");
                              if (res?.state) setLive(res.state);
                              game?.clearViewers("live");
                              game?.clearViewers("test");
                              audio.play("click");
                            }}
                          >
                            CONFIRM RESET
                          </button>
                          <button className="dlc-btn" onClick={() => setResetConfirm(false)}>
                            Cancel
                          </button>
                        </>
                      )}
                      <button
                        className={`dlc-btn ${adminSettings.paused ? "green" : ""}`}
                        style={{ flex: 1 }}
                        onClick={async () => {
                          const action = adminSettings.paused ? "resume" : "pause";
                          const res = await clientRef.current?.admin(action);
                          if (res?.settings) setAdminSettings(res.settings);
                          game?.setPaused(action === "pause");
                          audio.play("toggle");
                        }}
                      >
                        {adminSettings.paused ? "RESUME QUEUE" : "PAUSE QUEUE"}
                      </button>
                    </div>
                    <div className="dlc-muted">
                      Reset clears only the waiting queue. The viewer currently being served finishes normally, issued history stays, and TikTok stays connected.
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: "0.5em" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span>Gift priority</span>
                        <button
                          className={`dlc-btn ${adminSettings.giftEnabled ? "green" : "red"}`}
                          onClick={async () => {
                            const next = !adminSettings.giftEnabled;
                            const res = await clientRef.current?.admin("settings", { giftEnabled: next });
                            if (res?.settings) setAdminSettings(res.settings);
                            audio.play("toggle");
                          }}
                        >
                          {adminSettings.giftEnabled ? "ON" : "OFF"}
                        </button>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span>Like priority</span>
                        <button
                          className={`dlc-btn ${adminSettings.likeEnabled ? "green" : "red"}`}
                          onClick={async () => {
                            const next = !adminSettings.likeEnabled;
                            const res = await clientRef.current?.admin("settings", { likeEnabled: next });
                            if (res?.settings) setAdminSettings(res.settings);
                            audio.play("toggle");
                          }}
                        >
                          {adminSettings.likeEnabled ? "ON" : "OFF"}
                        </button>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span>Chat-to-join fallback</span>
                        <button
                          className={`dlc-btn ${adminSettings.chatToJoinEnabled ? "green" : "red"}`}
                          onClick={async () => {
                            const next = !adminSettings.chatToJoinEnabled;
                            const res = await clientRef.current?.admin("settings", { chatToJoinEnabled: next });
                            if (res?.settings) setAdminSettings(res.settings);
                            audio.play("toggle");
                          }}
                        >
                          {adminSettings.chatToJoinEnabled ? "ON" : "OFF"}
                        </button>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span>Like threshold ({adminSettings.likeThreshold})</span>
                        <div style={{ display: "flex", gap: "0.3em" }}>
                          <button
                            className="dlc-btn"
                            onClick={async () => {
                              const next = Math.max(1, adminSettings.likeThreshold - 5);
                              const res = await clientRef.current?.admin("settings", { likeThreshold: next });
                              if (res?.settings) setAdminSettings(res.settings);
                            }}
                          >
                            -5
                          </button>
                          <button
                            className="dlc-btn"
                            onClick={async () => {
                              const next = Math.min(5000, adminSettings.likeThreshold + 5);
                              const res = await clientRef.current?.admin("settings", { likeThreshold: next });
                              if (res?.settings) setAdminSettings(res.settings);
                            }}
                          >
                            +5
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="dlc-muted" style={{ marginTop: "0.3em" }}>
                      QUEUE BREAKDOWN
                    </div>
                    <div className="dlc-diag">
                      <span>Gift VIP (tier 0)</span>
                      <b>{game?.queue.counts().gift ?? 0}</b>
                      <span>Like Priority (tier 1)</span>
                      <b>{game?.queue.counts().like ?? 0}</b>
                      <span>Regular FIFO (tier 2)</span>
                      <b>{game?.queue.counts().normal ?? 0}</b>
                      <span>Total waiting</span>
                      <b>{snap.waiting}</b>
                      <span>Status</span>
                      <b style={{ color: adminSettings.paused ? "#ffb02e" : "#3ddc97" }}>
                        {adminSettings.paused ? "PAUSED" : "RUNNING"}
                      </b>
                    </div>

                    <div className="dlc-muted" style={{ marginTop: "0.3em" }}>
                      GIFT GUIDE (send via TikTok&apos;s gift button)
                    </div>
                    <div style={{ fontFamily: "system-ui", fontSize: "0.82em", lineHeight: 1.5, letterSpacing: 0 }}>
                      <div><b>1× Rose:</b> Immediately skips to 1st in line (Gift VIP)</div>
                      <div><b>{adminSettings.likeThreshold} Likes:</b> Like Priority (skips ahead of regular viewers)</div>
                      <div><b>5× Rose / Gem:</b> Exclusive Supercar + 1st in line</div>
                      <div><b>Crown / Big gifts (≥{adminSettings.supercarMin}💎):</b> Exclusive Supercar + VIP priority</div>
                    </div>
                  </div>
                )}

                {panel === "waiting" && (
                  <div>
                    <div style={{ display: "flex", gap: "0.35em", marginBottom: "0.6em" }}>
                      <button className={`dlc-btn ${queueFilter === "all" ? "green" : ""}`} style={{ flex: 1, fontSize: "0.8em" }} onClick={() => setQueueFilter("all")}>
                        All ({snap.waiting})
                      </button>
                      <button className={`dlc-btn ${queueFilter === "priority" ? "green" : ""}`} style={{ flex: 1, fontSize: "0.8em" }} onClick={() => setQueueFilter("priority")}>
                        Priority ({(game?.queue.counts().gift ?? 0) + (game?.queue.counts().like ?? 0)})
                      </button>
                      <button className={`dlc-btn ${queueFilter === "normal" ? "green" : ""}`} style={{ flex: 1, fontSize: "0.8em" }} onClick={() => setQueueFilter("normal")}>
                        Normal ({game?.queue.counts().normal ?? 0})
                      </button>
                    </div>
                    <div className="dlc-muted" style={{ marginBottom: "0.5em" }}>
                      Priority order: Gift VIP → Like Priority → Regular FIFO. Currently served viewer is never interrupted.
                    </div>
                    {waitingRows.length === 0 && <div className="dlc-muted">Nobody is waiting.</div>}
                    {waitingRows
                      .filter((v) => queueFilter === "all" ? true : queueFilter === "priority" ? (v.tier ?? 2) < 2 : (v.tier ?? 2) === 2)
                      .map((v, i) => {
                      const src = avatarSrc(v);
                      return (
                        <div className="dlc-row" key={`${v.source}:${v.key}`}>
                          <span style={{ width: "2.4em", textAlign: "right", color: i === 0 ? "#ffd23c" : "#8fd3ff" }}>#{i + 1}</span>
                          {src ? <img src={src} alt="" loading="lazy" /> : <span className="ph">{v.nickname.slice(0, 1).toUpperCase()}</span>}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {v.nickname}{" "}
                              {v.supercarId && <span style={{ color: "#ff477e", fontSize: "0.8em" }}>[SUPERCAR]</span>}
                              {!v.supercarId && v.tier === 0 && <span style={{ color: "#ffd23c", fontSize: "0.8em" }}>[GIFT VIP]</span>}
                              {v.tier === 1 && <span style={{ color: "#4cc9f0", fontSize: "0.8em" }}>[LIKE]</span>}
                            </div>
                            <div className="dlc-muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              @{v.uniqueId}
                              {v.source === "demo" ? " · demo" : v.source === "test" ? " · test" : ""}
                              {v.likes ? ` · ${v.likes}♥` : ""}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {snap.waiting > waitingRows.length && <div className="dlc-muted">…and {snap.waiting - waitingRows.length} more (all kept in the queue)</div>}
                  </div>
                )}

                {panel === "history" && (
                  <div>
                    {history.length === 0 && <div className="dlc-muted">No licenses issued yet.</div>}
                    {history.map((h) => (
                      <div className="dlc-row" key={h.licenseNo}>
                        {avatarSrc(h) ? <img src={avatarSrc(h)!} alt="" loading="lazy" /> : <span className="ph">{h.nickname.slice(0, 1).toUpperCase()}</span>}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{h.nickname}</div>
                          <div className="dlc-muted">
                            {h.licenseNo} · {h.vehicleName} · class {h.licenseClass}
                            {h.source === "demo" ? " · demo" : ""}
                          </div>
                        </div>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/assets/vehicles/${h.vehicleId}.png`} alt="" style={{ width: "1.6em", height: "2.6em", borderRadius: 0, border: 0, objectFit: "contain", background: "none" }} />
                      </div>
                    ))}
                  </div>
                )}

                {panel === "settings" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "1em" }}>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span>🔊 Sound effects</span>
                        <button className={`dlc-btn ${s.sfxOn ? "green" : "red"}`} onClick={() => { audio.setSfxOn(!s.sfxOn); audio.play("toggle"); }}>
                          {s.sfxOn ? "ON" : "OFF"}
                        </button>
                      </div>
                      <input className="dlc-range" type="range" min={0} max={1} step={0.01} value={s.sfxVol} onChange={(e) => audio.setSfxVol(Number(e.target.value))} onPointerUp={() => audio.play("select", { vol: 0.5 })} />
                    </div>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span>🎵 Music</span>
                        <button className={`dlc-btn ${s.musicOn ? "green" : "red"}`} onClick={() => audio.setMusicOn(!s.musicOn)}>
                          {s.musicOn ? "ON" : "OFF"}
                        </button>
                      </div>
                      <input className="dlc-range" type="range" min={0} max={1} step={0.01} value={s.musicVol} onChange={(e) => audio.setMusicVol(Number(e.target.value))} />
                    </div>
                    <div className="dlc-muted">
                      Audio starts after your first tap (browser autoplay rule). {audio.ready ? "Audio is loaded." : "Tap anywhere to start audio."}
                    </div>
                    <div className="dlc-muted">
                      Performance: {snap.fps} fps · {snap.visible} characters rendered · {snap.waiting} queued
                    </div>
                  </div>
                )}

                {panel === "how" && (
                  <div style={{ fontFamily: "system-ui", letterSpacing: 0, lineHeight: 1.5, fontSize: "0.9em" }}>
                    <p>
                      <b>1.</b> Open <b>TIKTOK CONNECT</b>, type the @username of the account that is LIVE and press <b>CONNECT</b>.
                    </p>
                    <p>
                      <b>2.</b> Every real viewer that joins your LIVE walks into the office with their real profile picture and username and queues up.
                    </p>
                    <p>
                      <b>3.</b> One by one they go to the reception, get a random vehicle, a personal fictional driving license, then hop into <i>that same vehicle</i> and drive away.
                    </p>
                    <p>
                      <b>4.</b> Up to 16 people stand in the visible queue; everyone else waits in the list (300+ supported) and moves up automatically.
                    </p>
                    <p>
                      <b>Tip:</b> use Chrome, capture this page in 9:16 for TikTok LIVE Studio / screen capture. No TikTok handy? Use the DEMO buttons in the connection panel.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
