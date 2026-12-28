/**
 * The 2D cartoon driving-license office: static art is pre-rendered once into two offscreen canvases
 * (background + counter foreground) at 2x resolution; animated bits are drawn each frame by the engine.
 */
import { ALL_VEHICLES } from "./vehicles";
import { FONT, H, W, rr, strokeText } from "./util";

export const DESK = { x: 200, y: 392 };
export const PLATFORM = { x: 475, y: 388, w: 116, h: 168 };
export const COUNTER = { x: 80, y: 264, w: 240 };
export const EXAMINER_POS = { x: 200, y: 294 };
export const MAX_VISIBLE = 16;
export const SPAWN = { x: -44, y: 836 };

const COLX = [330, 240, 150, 60];
export const SLOTS: { x: number; y: number }[] = (() => {
  const out: { x: number; y: number }[] = [];
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i < 4; i++) {
      const x = r % 2 === 0 ? COLX[i] : COLX[3 - i];
      out.push({ x, y: 482 + r * 115 });
    }
  }
  return out;
})();

export interface Assets {
  vehicles: Map<string, HTMLImageElement>;
  env: Record<string, HTMLImageElement>;
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((res) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => res(i); // a missing image must not block the game
    i.src = src;
  });
}

export async function loadAssets(): Promise<Assets> {
  const vehicles = new Map<string, HTMLImageElement>();
  const envNames = ["road_vertical", "grass", "arrow_white", "cone_straight", "tires_red", "barrel_red", "tree_large", "tree_small"];
  const [vimgs, eimgs] = await Promise.all([
    Promise.all(ALL_VEHICLES.map((v) => loadImg(v.file))),
    Promise.all(envNames.map((n) => loadImg(`/assets/env/${n}.png`))),
  ]);
  ALL_VEHICLES.forEach((v, i) => vehicles.set(v.id, vimgs[i]));
  const env: Record<string, HTMLImageElement> = {};
  envNames.forEach((n, i) => (env[n] = eimgs[i]));
  try {
    await document.fonts.load('30px "Lilita One"');
  } catch {
    /* fall back to system font */
  }
  return { vehicles, env };
}

const OL = "#1b1226";

function box(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string, lw = 3.5, stroke = OL) {
  rr(g, x, y, w, h, r);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = lw;
  g.strokeStyle = stroke;
  g.lineJoin = "round";
  g.stroke();
}

function plant(g: CanvasRenderingContext2D, x: number, y: number, s = 1) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = "rgba(20,10,30,0.25)";
  g.beginPath();
  g.ellipse(2, 16, 22, 7, 0, 0, Math.PI * 2);
  g.fill();
  const leaf = (a: number, c: string) => {
    g.save();
    g.rotate(a);
    g.beginPath();
    g.ellipse(0, -20, 8, 20, 0, 0, Math.PI * 2);
    g.fillStyle = c;
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = OL;
    g.stroke();
    g.restore();
  };
  [-0.9, 0.9, -0.45, 0.45, 0].forEach((a, i) => leaf(a, i % 2 ? "#3aa655" : "#2f8f49"));
  g.beginPath();
  g.moveTo(-14, 0);
  g.lineTo(14, 0);
  g.lineTo(10, 18);
  g.lineTo(-10, 18);
  g.closePath();
  g.fillStyle = "#d9733a";
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = OL;
  g.stroke();
  g.restore();
}

function chair(g: CanvasRenderingContext2D, x: number, y: number) {
  box(g, x, y, 34, 34, 8, "#2e86de");
  box(g, x - 8, y - 2, 10, 38, 5, "#1f5fb0", 3);
  g.beginPath();
  g.ellipse(x + 17, y + 17, 9, 9, 0, 0, Math.PI * 2);
  g.fillStyle = "rgba(255,255,255,0.18)";
  g.fill();
}

export function renderBackground(a: Assets): { bg: HTMLCanvasElement; fg: HTMLCanvasElement } {
  const S = 2;
  const mk = () => {
    const c = document.createElement("canvas");
    c.width = W * S;
    c.height = H * S;
    const g = c.getContext("2d")!;
    g.scale(S, S);
    return { c, g };
  };
  const { c: bg, g } = mk();

  // ---- floor ----
  const T = 40;
  for (let y = 200; y < H; y += T) {
    for (let x = 0; x < 412; x += T) {
      g.fillStyle = ((x / T + (y - 200) / T) & 1) === 0 ? "#f6e9c9" : "#ecdab0";
      g.fillRect(x, y, T, T);
    }
  }
  g.strokeStyle = "rgba(120,90,40,0.12)";
  g.lineWidth = 1;
  for (let y = 200; y < H; y += T) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(412, y);
    g.stroke();
  }

  // ---- wall ----
  const wall = g.createLinearGradient(0, 0, 0, 200);
  wall.addColorStop(0, "#f7dba6");
  wall.addColorStop(1, "#efc98c");
  g.fillStyle = wall;
  g.fillRect(0, 0, W, 200);
  g.fillStyle = "rgba(255,255,255,0.18)";
  for (let x = 0; x < W; x += 36) g.fillRect(x, 0, 18, 150);
  // wainscot
  g.fillStyle = "#5fa8a0";
  g.fillRect(0, 160, W, 36);
  g.fillStyle = "#7cc4ba";
  g.fillRect(0, 160, W, 8);
  g.strokeStyle = OL;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, 160);
  g.lineTo(W, 160);
  g.stroke();
  // baseboard
  g.fillStyle = "#8a5a34";
  g.fillRect(0, 194, W, 8);
  g.beginPath();
  g.moveTo(0, 202);
  g.lineTo(W, 202);
  g.stroke();
  // floor shadow under wall
  const sh = g.createLinearGradient(0, 202, 0, 236);
  sh.addColorStop(0, "rgba(40,20,10,0.28)");
  sh.addColorStop(1, "rgba(40,20,10,0)");
  g.fillStyle = sh;
  g.fillRect(0, 202, 412, 34);

  // ---- main sign ----
  box(g, 28, 34, 354, 68, 18, "#1f56c4", 4.5);
  box(g, 36, 41, 338, 54, 13, "#2d86e8", 2.5, "#0f3a8a");
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `30px ${FONT}`;
  strokeText(g, "DRIVING LICENSE", 205, 60, "#ffffff", OL, 6);
  g.font = `22px ${FONT}`;
  strokeText(g, "OFFICE", 205, 84, "#ffd23c", OL, 5);
  // steering emblem
  for (const ex of [62, 348]) {
    g.beginPath();
    g.arc(ex, 68, 15, 0, Math.PI * 2);
    g.fillStyle = "#ffcc1a";
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = OL;
    g.stroke();
    g.beginPath();
    g.arc(ex, 68, 6, 0, Math.PI * 2);
    g.moveTo(ex - 15, 68);
    g.lineTo(ex - 6, 68);
    g.moveTo(ex + 6, 68);
    g.lineTo(ex + 15, 68);
    g.moveTo(ex, 74);
    g.lineTo(ex, 83);
    g.stroke();
  }

  // window
  box(g, 26, 112, 80, 60, 8, "#9ad7ff", 4);
  const sky = g.createLinearGradient(0, 116, 0, 170);
  sky.addColorStop(0, "#7cc7ff");
  sky.addColorStop(1, "#d6f1ff");
  g.fillStyle = sky;
  g.fillRect(30, 116, 72, 52);
  g.fillStyle = "#fff";
  g.beginPath();
  g.arc(50, 134, 8, 0, Math.PI * 2);
  g.arc(60, 131, 10, 0, Math.PI * 2);
  g.arc(72, 135, 8, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#4cb85f";
  g.fillRect(30, 156, 72, 12);
  g.strokeStyle = OL;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(66, 116);
  g.lineTo(66, 168);
  g.moveTo(30, 142);
  g.lineTo(102, 142);
  g.stroke();
  // now serving panel
  box(g, 118, 114, 176, 48, 10, "#181c2e", 4);
  // clock
  g.beginPath();
  g.arc(345, 140, 27, 0, Math.PI * 2);
  g.fillStyle = "#fff8e6";
  g.fill();
  g.lineWidth = 4.5;
  g.strokeStyle = OL;
  g.stroke();
  g.fillStyle = OL;
  for (let i = 0; i < 12; i++) {
    const an = (i / 12) * Math.PI * 2;
    g.beginPath();
    g.arc(345 + Math.sin(an) * 21, 140 - Math.cos(an) * 21, 1.8, 0, Math.PI * 2);
    g.fill();
  }
  // poster
  box(g, 418, 120, 112, 62, 10, "#ffd23c", 4);
  g.font = `17px ${FONT}`;
  g.fillStyle = "#c62828";
  g.fillText("SHOWROOM", 474, 138);
  g.font = `15px ${FONT}`;
  g.fillStyle = OL;
  g.fillText("& EXIT  ▼", 474, 160);

  // ---- left wall furniture ----
  plant(g, 30, 232, 1);
  chair(g, 22, 312);
  chair(g, 22, 360);
  chair(g, 22, 408);
  plant(g, 382, 236, 0.9);

  // water cooler
  box(g, 352, 290, 34, 46, 8, "#e7f1fb");
  box(g, 356, 268, 26, 28, 12, "#7cc7ff");
  g.fillStyle = "#c62828";
  g.beginPath();
  g.arc(369, 312, 3.5, 0, Math.PI * 2);
  g.fill();

  // rug
  box(g, 106, 346, 188, 92, 16, "#c2453d", 4);
  box(g, 116, 355, 168, 74, 10, "#e46a55", 2.5, "#7a1f1a");
  g.strokeStyle = "rgba(255,230,160,0.7)";
  g.lineWidth = 3;
  g.setLineDash([8, 8]);
  g.strokeRect(124, 362, 152, 60);
  g.setLineDash([]);

  // ---- queue path markings ----
  g.lineCap = "round";
  g.lineJoin = "round";
  const pathPts = [{ x: DESK.x + 30, y: DESK.y + 44 }, ...SLOTS];
  for (const [w, col, dash] of [
    [9, "#1b1226", []],
    [5, "#ffd23c", [12, 12]],
  ] as [number, string, number[]][]) {
    g.setLineDash(dash);
    g.lineWidth = w;
    g.strokeStyle = col;
    g.beginPath();
    pathPts.forEach((p, i) => (i ? g.lineTo(p.x, p.y + 6) : g.moveTo(p.x, p.y + 6)));
    g.stroke();
  }
  g.setLineDash([]);
  // slot rings
  SLOTS.forEach((s, i) => {
    g.beginPath();
    g.ellipse(s.x, s.y + 2, 26, 9, 0, 0, Math.PI * 2);
    g.fillStyle = i === 0 ? "rgba(255,210,60,0.55)" : "rgba(255,255,255,0.35)";
    g.fill();
  });
  g.font = `12px ${FONT}`;
  g.fillStyle = "rgba(60,30,10,0.55)";
  g.textAlign = "center";
  g.fillText("NEXT", SLOTS[0].x + 0, SLOTS[0].y + 6);

  // entrance
  box(g, -6, 790, 50, 82, 8, "#7b4a26", 4);
  box(g, 0, 797, 38, 68, 4, "#ffe9a8", 3);
  g.fillStyle = "#2e86de";
  g.fillRect(0, 780, 44, 12);
  g.font = `11px ${FONT}`;
  g.fillStyle = "#fff";
  g.fillText("ENTRANCE", 22, 786);

  // ---- outside wall + garage opening ----
  const wallX = 404;
  g.fillStyle = "#9aa3b5";
  g.fillRect(wallX, 202, 10, 98);
  g.fillRect(wallX, 478, 10, H - 478);
  g.strokeStyle = OL;
  g.lineWidth = 3.5;
  g.strokeRect(wallX, 202, 10, 98);
  g.strokeRect(wallX, 478, 10, H - 478);
  // hazard posts
  for (const py of [292, 478]) {
    g.save();
    g.beginPath();
    g.rect(wallX - 4, py - 8, 18, 16);
    g.clip();
    for (let i = -4; i < 8; i++) {
      g.fillStyle = i % 2 ? "#1b1226" : "#ffd23c";
      g.beginPath();
      g.moveTo(wallX - 6 + i * 6, py + 8);
      g.lineTo(wallX + i * 6, py - 8);
      g.lineTo(wallX + 6 + i * 6, py - 8);
      g.lineTo(wallX + i * 6, py + 8);
      g.fill();
    }
    g.restore();
    g.lineWidth = 3;
    g.strokeRect(wallX - 4, py - 8, 18, 16);
  }

  // ---- lane (Kenney racing pack road tile, vertical, curbs on both sides) ----
  g.fillStyle = "#58b36a";
  g.fillRect(412, 200, 128, H - 200);
  const road = a.env.road_vertical;
  if (road && road.naturalWidth) {
    for (let y = 200; y < H + 128; y += 128) g.drawImage(road, 412, y, 128, 128);
  } else {
    g.fillStyle = "#a8c4c8";
    g.fillRect(412, 200, 128, H - 200);
  }
  const arrow = a.env.arrow_white;
  if (arrow && arrow.naturalWidth) {
    for (const ay of [640, 760]) {
      g.save();
      g.translate(475, ay);
      g.rotate(Math.PI);
      g.globalAlpha = 0.8;
      g.drawImage(arrow, -14, -22, 28, 44);
      g.restore();
    }
  }
  g.save();
  g.translate(475, 846);
  g.font = `26px ${FONT}`;
  g.textAlign = "center";
  g.fillStyle = "rgba(255,255,255,0.85)";
  g.fillText("EXIT", 0, 0);
  g.restore();

  // platform (showroom turntable)
  const px = PLATFORM.x - PLATFORM.w / 2;
  const py2 = PLATFORM.y - PLATFORM.h / 2;
  box(g, px - 2, py2 - 2, PLATFORM.w + 4, PLATFORM.h + 4, 20, "#ffd23c", 4);
  g.save();
  rr(g, px - 2, py2 - 2, PLATFORM.w + 4, PLATFORM.h + 4, 20);
  g.clip();
  g.fillStyle = "#1b1226";
  for (let i = -8; i < 24; i++) {
    g.beginPath();
    g.moveTo(px - 4 + i * 14, py2 + PLATFORM.h + 4);
    g.lineTo(px + 6 + i * 14, py2 + PLATFORM.h + 4);
    g.lineTo(px + 6 + i * 14 + PLATFORM.h, py2 - 4);
    g.lineTo(px - 4 + i * 14 + PLATFORM.h, py2 - 4);
    g.fill();
  }
  g.restore();
  box(g, px + 8, py2 + 8, PLATFORM.w - 16, PLATFORM.h - 16, 14, "#c9d3e6", 3.5);
  g.beginPath();
  g.ellipse(PLATFORM.x, PLATFORM.y, 38, 56, 0, 0, Math.PI * 2);
  g.strokeStyle = "rgba(60,80,130,0.35)";
  g.lineWidth = 3;
  g.stroke();

  // decor on lane edge
  const cone = a.env.cone_straight;
  if (cone && cone.naturalWidth) {
    g.drawImage(cone, 418, 520, 24, 24);
    g.drawImage(cone, 418, 560, 24, 24);
  }

  // ---- foreground: reception counter ----
  const { c: fg, g: f } = mk();
  const cx = COUNTER.x;
  const cw = COUNTER.w;
  // shadow
  f.fillStyle = "rgba(30,15,10,0.28)";
  f.beginPath();
  f.ellipse(cx + cw / 2, 342, cw / 2 + 8, 9, 0, 0, Math.PI * 2);
  f.fill();
  // front panel
  box(f, cx, 292, cw, 46, 12, "#2d6fd1", 4.5);
  box(f, cx + 8, 300, cw - 16, 30, 8, "#3f86ee", 2.5, "#16418a");
  f.font = `20px ${FONT}`;
  f.textAlign = "center";
  f.textBaseline = "middle";
  strokeText(f, "RECEPTION", cx + cw / 2, 316, "#fff", OL, 5);
  // counter top
  box(f, cx - 8, 262, cw + 16, 36, 12, "#f0b866", 4.5);
  f.fillStyle = "rgba(255,255,255,0.3)";
  f.fillRect(cx, 267, cw, 5);
  // monitor
  box(f, 112, 240, 50, 40, 7, "#e9eef7", 3.5);
  box(f, 117, 245, 40, 28, 4, "#10243e", 2.5);
  box(f, 130, 279, 14, 6, 2, "#aab3c6", 2.5);
  // printer
  box(f, 246, 262, 62, 30, 7, "#dfe5ef", 3.5);
  box(f, 254, 288, 46, 6, 2, "#10141f", 2.5);
  f.fillStyle = "#3ac26a";
  f.beginPath();
  f.arc(298, 270, 2.6, 0, Math.PI * 2);
  f.fill();
  // stamp pad + stamp
  box(f, 206, 276, 24, 14, 4, "#c62828", 3);
  // desk bell
  f.beginPath();
  f.arc(180, 285, 9, Math.PI, 0);
  f.lineTo(189, 289);
  f.lineTo(171, 289);
  f.closePath();
  f.fillStyle = "#ffd23c";
  f.fill();
  f.lineWidth = 3;
  f.strokeStyle = OL;
  f.stroke();
  return { bg, fg };
}

export function drawClock(ctx: CanvasRenderingContext2D, d: Date) {
  const cx = 345;
  const cy = 140;
  const h = ((d.getHours() % 12) + d.getMinutes() / 60) / 12;
  const m = (d.getMinutes() + d.getSeconds() / 60) / 60;
  const s = d.getSeconds() / 60;
  ctx.lineCap = "round";
  ctx.strokeStyle = OL;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.sin(h * Math.PI * 2) * 12, cy - Math.cos(h * Math.PI * 2) * 12);
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.sin(m * Math.PI * 2) * 18, cy - Math.cos(m * Math.PI * 2) * 18);
  ctx.stroke();
  ctx.strokeStyle = "#d83a3a";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.sin(s * Math.PI * 2) * 20, cy - Math.cos(s * Math.PI * 2) * 20);
  ctx.stroke();
}
