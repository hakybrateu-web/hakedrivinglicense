/**
 * Viewer identity + profile picture handling.
 * Real viewers: avatarUrl is the exact TikTok CDN URL from the JOIN event, fetched through our
 * same-origin /api/avatar proxy. Missing / failed pictures fall back to a neutral silhouette
 * (never to a random picture). Demo viewers (explicit demo mode only) use "demo:<seed>" avatars.
 */
import { hashString, mulberry32 } from "./util";

export interface Viewer {
  key: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  source: "live" | "demo" | "test";
  seq: number;
  /** 0 = gift VIP, 1 = like priority, 2 = regular (undefined treated as 2) */
  tier?: 0 | 1 | 2;
  qualifiedAt?: number;
  likes?: number;
  likeEvents?: number;
  likeBoosted?: boolean;
  giftEvents?: number;
  giftDiamonds?: number;
  giftComboBest?: number;
  badges?: string[];
  supercarId?: string | null;
  supercarName?: string | null;
  supercarCount?: number;
  test?: boolean;
}

interface Entry {
  state: "idle" | "loading" | "ready" | "failed";
  img: CanvasImageSource | null;
  circle: HTMLCanvasElement | null; // pre-rendered 64px circle
  w: number;
  h: number;
}

const CIRCLE = 64;
const MAX_PARALLEL = 6;

export class AvatarStore {
  private map = new Map<string, Entry>();
  private pending: string[] = [];
  private inflight = 0;
  silhouette: HTMLCanvasElement;

  constructor() {
    this.silhouette = document.createElement("canvas");
    this.silhouette.width = this.silhouette.height = CIRCLE;
    const c = this.silhouette.getContext("2d")!;
    c.fillStyle = "#c9ced9";
    c.fillRect(0, 0, CIRCLE, CIRCLE);
    c.fillStyle = "#8b93a7";
    c.beginPath();
    c.arc(32, 25, 11, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.ellipse(32, 58, 21, 18, 0, 0, Math.PI * 2);
    c.fill();
  }

  private k(v: Viewer) {
    return v.avatarUrl ?? `none:${v.key}`;
  }

  /** Ask for the picture to be loaded (cheap if already known). */
  request(v: Viewer, priority = false) {
    const key = this.k(v);
    let e = this.map.get(key);
    if (!e) {
      e = { state: "idle", img: null, circle: null, w: 0, h: 0 };
      this.map.set(key, e);
    }
    if (e.state !== "idle") return;
    if (!v.avatarUrl) {
      e.state = "failed";
      return;
    }
    if (v.avatarUrl.startsWith("demo:")) {
      this.makeDemo(e, v.avatarUrl.slice(5));
      return;
    }
    e.state = "loading";
    if (priority) this.pending.unshift(key);
    else this.pending.push(key);
    this.pump();
  }

  private pump() {
    while (this.inflight < MAX_PARALLEL && this.pending.length) {
      const key = this.pending.shift()!;
      const e = this.map.get(key);
      if (!e) continue;
      this.inflight++;
      const img = new Image();
      img.decoding = "async";
      const finish = (ok: boolean) => {
        this.inflight--;
        if (ok) {
          e.img = img;
          e.w = img.naturalWidth;
          e.h = img.naturalHeight;
          e.circle = this.render(img, e.w, e.h);
          e.state = "ready";
        } else {
          e.state = "failed";
        }
        this.pump();
      };
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      img.src = `/api/avatar?u=${encodeURIComponent(key)}`;
    }
  }

  private render(src: CanvasImageSource, w: number, h: number) {
    const c = document.createElement("canvas");
    c.width = c.height = CIRCLE;
    const g = c.getContext("2d")!;
    const s = Math.min(w, h) || 1;
    g.imageSmoothingQuality = "high";
    g.drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, CIRCLE, CIRCLE);
    return c;
  }

  private makeDemo(e: Entry, seed: string) {
    const r = mulberry32(hashString(seed));
    const c = document.createElement("canvas");
    c.width = c.height = CIRCLE;
    const g = c.getContext("2d")!;
    const hue = Math.floor(r() * 360);
    const grd = g.createLinearGradient(0, 0, CIRCLE, CIRCLE);
    grd.addColorStop(0, `hsl(${hue} 80% 62%)`);
    grd.addColorStop(1, `hsl(${(hue + 50) % 360} 80% 45%)`);
    g.fillStyle = grd;
    g.fillRect(0, 0, CIRCLE, CIRCLE);
    g.fillStyle = "rgba(255,255,255,0.92)";
    g.font = 'bold 30px "Lilita One", Arial';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(seed.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "?", 32, 34);
    e.img = c;
    e.circle = c;
    e.w = e.h = CIRCLE;
    e.state = "ready";
  }

  /** 64px circular-ready canvas (or silhouette while loading / failed). */
  get(v: Viewer): HTMLCanvasElement {
    const e = this.map.get(this.k(v));
    if (!e) {
      this.request(v);
      return this.silhouette;
    }
    return e.circle ?? this.silhouette;
  }

  status(v: Viewer) {
    return this.map.get(this.k(v))?.state ?? "idle";
  }

  /** Draw the picture as a circle with a white + dark outline ring. */
  drawCircle(ctx: CanvasRenderingContext2D, v: Viewer, x: number, y: number, r: number, ring = "#ffffff") {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r + 3.4, 0, Math.PI * 2);
    ctx.fillStyle = "#1b1226";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r + 1.4, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(this.get(v), x - r, y - r, r * 2, r * 2);
    ctx.restore();
  }

  /** Release decoded images we no longer need (served viewers). */
  forget(v: Viewer) {
    const k = this.k(v);
    this.map.delete(k);
  }
}
