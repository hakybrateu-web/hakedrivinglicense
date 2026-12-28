/**
 * Regenerates the ORIGINAL exclusive supercar sprites + gift icons used by the game.
 *
 *   npm run assets:generate
 *
 * The art is drawn procedurally in the game's flat cartoon style (thick dark outlines,
 * cel shading, bold shapes) so the exclusive supercars match the existing vehicle pool
 * without shipping any third-party / copyrighted artwork. Output:
 *   public/assets/vehicles/supercar_*.png   (5 exclusive supercars, nose-up, transparent)
 *   public/assets/gifts/gift_*.png          (gift-guide + test-mode icons)
 *
 * Requires the devDependency `@napi-rs/canvas` (prebuilt, no native build step).
 * The game itself never needs this package — it only loads the generated PNGs.
 */
import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VEHICLE_DIR = join(ROOT, "public/assets/vehicles");
const GIFT_DIR = join(ROOT, "public/assets/gifts");

const OL = "#1b1226";

function makeCtx(w, h) {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.lineJoin = "round";
  g.lineCap = "round";
  return [c, g];
}

function save(canvas, dir, name) {
  mkdirSync(dir, { recursive: true });
  const buf = canvas.toBuffer("image/png");
  writeFileSync(join(dir, name), buf);
  console.log(`  ${join(dir, name).replace(ROOT + "/", "")}  ${canvas.width}x${canvas.height}  ${buf.length} bytes`);
}

/* ------------------------------------------------------------------ helpers */
function poly(g, pts, fill, stroke = OL, lw = 5) {
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.closePath();
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.lineWidth = lw;
    g.strokeStyle = stroke;
    g.stroke();
  }
}

function rrect(g, x, y, w, h, r, fill, stroke = OL, lw = 5) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.lineWidth = lw;
    g.strokeStyle = stroke;
    g.stroke();
  }
}

function ell(g, x, y, rx, ry, fill, stroke = OL, lw = 5, rot = 0) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.lineWidth = lw;
    g.strokeStyle = stroke;
    g.stroke();
  }
}

function path(g, pts, stroke, lw = 4) {
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.lineWidth = lw;
  g.strokeStyle = stroke;
  g.stroke();
}

/** Standard top-down supercar silhouette (nose at the top). */
function bodyPath(g, cx = 110, top = 30, bottom = 372, half = 70) {
  g.beginPath();
  g.moveTo(cx, top);
  g.bezierCurveTo(cx + 40, top + 2, cx + half, top + 30, cx + half + 6, top + 80);
  g.bezierCurveTo(cx + half + 12, top + 140, cx + half + 12, top + 220, cx + half + 4, top + 290);
  g.bezierCurveTo(cx + half - 2, bottom - 12, cx + 30, bottom, cx, bottom);
  g.bezierCurveTo(cx - 30, bottom, cx - half - 2, bottom - 12, cx - half - 4, top + 290);
  g.bezierCurveTo(cx - half - 12, top + 220, cx - half - 12, top + 140, cx - half - 6, top + 80);
  g.bezierCurveTo(cx - half, top + 30, cx - 40, top + 2, cx, top);
  g.closePath();
}

function celShade(g, drawClip, light = "rgba(255,255,255,0.16)", dark = "rgba(20,10,30,0.18)") {
  g.save();
  drawClip();
  g.clip();
  g.fillStyle = dark;
  g.fillRect(0, 240, 220, 180);
  g.fillStyle = light;
  g.beginPath();
  g.ellipse(86, 90, 70, 60, -0.3, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function wheels(g, frontY = 84, rearY = 296, xL = 30, xR = 164, w = 26, h = 54, color = "#15151f") {
  for (const [x, y] of [
    [xL, frontY],
    [xR, frontY],
    [xL, rearY],
    [xR, rearY],
  ]) {
    rrect(g, x, y, w, h, 11, color, OL, 4.5);
    rrect(g, x + 6, y + 8, w - 12, h - 16, 6, "#2b2b3a", null);
  }
}

function glass(g, pts, color = "#10243e") {
  poly(g, pts, color, OL, 4.5);
  g.save();
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.closePath();
  g.clip();
  g.fillStyle = "rgba(150,220,255,0.35)";
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  g.lineTo(pts[0][0] + 26, pts[0][1]);
  g.lineTo(pts[0][0] - 6, pts[1][1]);
  g.lineTo(pts[0][0] - 26, pts[1][1]);
  g.closePath();
  g.fill();
  g.restore();
}

function lights(g, y, xs, color, w = 26, h = 10) {
  for (const x of xs) {
    ell(g, x, y, w / 2, h / 2, color, OL, 4);
    ell(g, x, y - 2, w / 4, h / 4, "#fff", null);
  }
}

function tail(g, y, xs, color = "#d62828", w = 20, h = 8) {
  for (const x of xs) ell(g, x, y, w / 2, h / 2, color, OL, 4);
}

/* ------------------------------------------------------------------ supercars */
function drawNightBat() {
  const [c, g] = makeCtx(220, 400);
  // rear fins
  poly(g, [[34, 236], [6, 330], [74, 300]], "#23232e", OL, 5);
  poly(g, [[186, 236], [214, 330], [146, 300]], "#23232e", OL, 5);
  bodyPath(g, 110, 26, 374, 74);
  poly(g, [
    [110, 26], [152, 34], [176, 72], [200, 150], [204, 250], [192, 330], [152, 374], [68, 374], [28, 330], [16, 250], [20, 150], [44, 72], [68, 34],
  ], "#23232e", OL, 6);
  celShade(g, () => bodyPath(g, 110, 26, 374, 74));
  // armored panels
  path(g, [[62, 120], [158, 120]], "#3b3b52", 3);
  path(g, [[58, 250], [162, 250]], "#3b3b52", 3);
  path(g, [[110, 40], [110, 360]], "#3b3b52", 3);
  // narrow cockpit
  glass(g, [[88, 128], [132, 128], [122, 236], [98, 236]], "#0d1526");
  // dramatic headlight slits
  poly(g, [[52, 44], [86, 52], [80, 62], [48, 56]], "#bfe9ff", OL, 4);
  poly(g, [[168, 44], [134, 52], [140, 62], [172, 56]], "#bfe9ff", OL, 4);
  // jet exhausts
  ell(g, 84, 360, 13, 16, "#12121a", OL, 4);
  ell(g, 136, 360, 13, 16, "#12121a", OL, 4);
  ell(g, 84, 360, 6, 9, "#ff7a3c", null);
  ell(g, 136, 360, 6, 9, "#ff7a3c", null);
  wheels(g, 80, 292, 32, 162, 28, 56, "#101018");
  return c;
}

function drawRoyale() {
  const [c, g] = makeCtx(220, 400);
  bodyPath(g, 110, 32, 372, 68);
  poly(g, [
    [110, 32], [146, 34], [172, 62], [182, 104], [184, 150], [36, 150], [38, 104], [48, 62], [74, 34],
  ], "#10173a", OL, 0);
  g.save();
  bodyPath(g, 110, 32, 372, 68);
  g.clip();
  g.fillStyle = "#10173a";
  g.fillRect(0, 32, 220, 150);
  g.fillStyle = "#1d3fae";
  g.fillRect(0, 182, 220, 218);
  g.restore();
  bodyPath(g, 110, 32, 372, 68);
  g.lineWidth = 6;
  g.strokeStyle = OL;
  g.stroke();
  celShade(g, () => bodyPath(g, 110, 32, 372, 68));
  // horseshoe grille
  g.beginPath();
  g.moveTo(84, 40);
  g.bezierCurveTo(84, 86, 96, 104, 110, 104);
  g.bezierCurveTo(124, 104, 136, 86, 136, 40);
  g.lineWidth = 7;
  g.strokeStyle = "#e8c15a";
  g.stroke();
  g.beginPath();
  g.moveTo(90, 46);
  g.bezierCurveTo(90, 82, 99, 96, 110, 96);
  g.bezierCurveTo(121, 96, 130, 82, 130, 46);
  g.lineWidth = 3;
  g.strokeStyle = OL;
  g.stroke();
  // curved fenders
  ell(g, 52, 210, 26, 58, "#2450c8", OL, 5);
  ell(g, 168, 210, 26, 58, "#2450c8", OL, 5);
  // oval glass roof
  ell(g, 110, 205, 42, 62, "#0d1a3a", OL, 5);
  ell(g, 110, 205, 26, 44, "#16305e", null);
  glass(g, [[76, 128], [144, 128], [132, 150], [88, 150]], "#0d1a3a");
  lights(g, 46, [60, 160], "#fff6c9", 30, 11);
  tail(g, 356, [62, 158], "#d62828", 30, 9);
  wheels(g, 90, 290, 28, 166, 26, 54);
  return c;
}

function drawLambo() {
  const [c, g] = makeCtx(220, 400);
  // low angular wedge: narrow nose, wide rear
  const pts = [
    [110, 30], [138, 34], [158, 60], [176, 120], [190, 220], [196, 300], [184, 366], [36, 366], [24, 300], [30, 220], [44, 120], [62, 60], [82, 34],
  ];
  bodyPath(g, 110, 30, 366, 72);
  poly(g, pts, "#ffd23c", OL, 6);
  celShade(g, () => bodyPath(g, 110, 30, 366, 72), "rgba(255,255,255,0.22)", "rgba(120,60,0,0.20)");
  // angular panel lines
  path(g, [[60, 130], [160, 130]], "#c99a14", 3);
  path(g, [[56, 250], [164, 250]], "#c99a14", 3);
  path(g, [[110, 60], [110, 340]], "#c99a14", 3);
  // scissor door lines
  path(g, [[86, 150], [70, 240]], OL, 2.5);
  path(g, [[134, 150], [150, 240]], OL, 2.5);
  // sharply raked windshield
  glass(g, [[70, 128], [150, 128], [138, 176], [82, 176]], "#10243e");
  // rear deck + big wing
  rrect(g, 56, 250, 108, 74, 12, "#f2b134", OL, 5);
  rrect(g, 22, 330, 176, 20, 8, "#1b1226", OL, 5);
  rrect(g, 70, 350, 14, 22, 4, "#1b1226", null);
  rrect(g, 136, 350, 14, 22, 4, "#1b1226", null);
  // Y-shaped headlights
  poly(g, [[58, 44], [92, 52], [86, 66], [54, 58]], "#fff", OL, 4);
  poly(g, [[162, 44], [128, 52], [134, 66], [166, 58]], "#fff", OL, 4);
  tail(g, 352, [56, 164], "#d62828", 34, 10);
  wheels(g, 86, 292, 28, 166, 28, 56, "#1a1a22");
  return c;
}

function drawCavallo() {
  const [c, g] = makeCtx(220, 400);
  bodyPath(g, 110, 34, 370, 70);
  poly(g, [
    [110, 34], [148, 36], [172, 66], [182, 116], [184, 220], [176, 320], [150, 370], [70, 370], [44, 320], [36, 220], [38, 116], [48, 66], [72, 36],
  ], "#d62828", OL, 6);
  celShade(g, () => bodyPath(g, 110, 34, 370, 70), "rgba(255,255,255,0.18)", "rgba(90,0,0,0.22)");
  // white racing stripes
  g.save();
  bodyPath(g, 110, 34, 370, 70);
  g.clip();
  g.fillStyle = "#fff";
  g.fillRect(100, 30, 8, 344);
  g.fillRect(114, 30, 8, 344);
  g.restore();
  bodyPath(g, 110, 34, 370, 70);
  g.lineWidth = 6;
  g.strokeStyle = OL;
  g.stroke();
  // curved fenders
  ell(g, 48, 200, 24, 54, "#e4572e", OL, 5);
  ell(g, 172, 200, 24, 54, "#e4572e", OL, 5);
  // glass
  glass(g, [[74, 122], [146, 122], [134, 176], [86, 176]], "#10243e");
  rrect(g, 84, 184, 52, 62, 14, "#b71c1c", OL, 4);
  // round taillights
  tail(g, 352, [62, 84, 136, 158], "#ff8a80", 18, 12);
  lights(g, 48, [64, 156], "#fff6c9", 30, 11);
  wheels(g, 88, 290, 26, 168, 26, 54);
  return c;
}

function drawNeoPhantom() {
  const [c, g] = makeCtx(220, 400);
  bodyPath(g, 110, 30, 372, 72);
  poly(g, [
    [110, 30], [150, 34], [176, 66], [190, 130], [194, 240], [184, 330], [150, 372], [70, 372], [36, 330], [26, 240], [30, 130], [44, 66], [70, 34],
  ], "#2a1b44", OL, 6);
  celShade(g, () => bodyPath(g, 110, 30, 372, 72), "rgba(120,220,255,0.14)", "rgba(10,5,25,0.30)");
  // side skirts (wheels covered)
  rrect(g, 18, 130, 22, 200, 10, "#1a1030", OL, 5);
  rrect(g, 180, 130, 22, 200, 10, "#1a1030", OL, 5);
  // glowing light blades
  g.save();
  g.shadowColor = "#4cc9f0";
  g.shadowBlur = 16;
  poly(g, [[44, 120], [58, 120], [52, 300], [40, 300]], "#4cc9f0", OL, 3);
  poly(g, [[176, 120], [162, 120], [168, 300], [180, 300]], "#4cc9f0", OL, 3);
  g.restore();
  // enclosed canopy bubble
  ell(g, 110, 205, 48, 92, "#0b1030", OL, 6);
  ell(g, 110, 205, 34, 72, "#16205a", null);
  ell(g, 96, 168, 14, 22, "rgba(150,220,255,0.4)", null);
  // front light bar
  g.save();
  g.shadowColor = "#b388ff";
  g.shadowBlur = 14;
  rrect(g, 64, 40, 92, 12, 6, "#b388ff", OL, 3);
  g.restore();
  // rear light bar
  g.save();
  g.shadowColor = "#ff4d6d";
  g.shadowBlur = 14;
  rrect(g, 58, 352, 104, 12, 6, "#ff4d6d", OL, 3);
  g.restore();
  // rear fins
  poly(g, [[44, 320], [30, 360], [62, 350]], "#3a2560", OL, 4);
  poly(g, [[176, 320], [190, 360], [158, 350]], "#3a2560", OL, 4);
  return c;
}

/* ------------------------------------------------------------------ gift icons */
function giftCanvas(draw) {
  const [c, g] = makeCtx(64, 64);
  draw(g);
  return c;
}

const GIFT_ICONS = {
  gift_rose: (g) => {
    g.strokeStyle = "#2f8f49";
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(32, 58);
    g.quadraticCurveTo(30, 44, 32, 34);
    g.stroke();
    ell(g, 24, 48, 7, 4, "#3aa655", null, 0, -0.5);
    ell(g, 40, 50, 7, 4, "#3aa655", null, 0, 0.5);
    ell(g, 32, 26, 14, 14, "#e4572e", OL, 3.5);
    g.beginPath();
    g.arc(32, 26, 9, 0, Math.PI * 2);
    g.fillStyle = "#c62828";
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = OL;
    g.stroke();
    g.beginPath();
    g.arc(30, 24, 4, 0, Math.PI * 2);
    g.fillStyle = "#ff8a80";
    g.fill();
  },
  gift_heart: (g) => {
    g.beginPath();
    g.moveTo(32, 52);
    g.bezierCurveTo(8, 36, 12, 14, 32, 22);
    g.bezierCurveTo(52, 14, 56, 36, 32, 52);
    g.closePath();
    g.fillStyle = "#ff4d6d";
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = OL;
    g.stroke();
    ell(g, 24, 28, 5, 4, "#fff", null, 0, -0.4);
  },
  gift_gem: (g) => {
    poly(g, [[32, 8], [50, 24], [32, 56], [14, 24]], "#4cc9f0", OL, 4);
    poly(g, [[32, 8], [40, 24], [32, 56]], "#8fe3ff", null);
    poly(g, [[24, 24], [32, 8], [40, 24]], "#b3eaff", null);
    path(g, [[14, 24], [50, 24]], OL, 3);
  },
  gift_rocket: (g) => {
    poly(g, [[32, 6], [42, 22], [40, 44], [24, 44], [22, 22]], "#e9eef7", OL, 4);
    ell(g, 32, 26, 6, 6, "#4cc9f0", OL, 3);
    poly(g, [[24, 34], [12, 48], [24, 44]], "#e4572e", OL, 3.5);
    poly(g, [[40, 34], [52, 48], [40, 44]], "#e4572e", OL, 3.5);
    poly(g, [[27, 46], [32, 58], [37, 46]], "#ffd23c", OL, 3);
  },
  gift_crown: (g) => {
    poly(g, [[12, 44], [16, 20], [28, 34], [32, 12], [36, 34], [48, 20], [52, 44]], "#ffd23c", OL, 4);
    rrect(g, 12, 44, 40, 8, 3, "#f2b134", OL, 3);
    ell(g, 32, 34, 4, 4, "#e4572e", OL, 2.5);
    ell(g, 20, 38, 3, 3, "#4cc9f0", OL, 2);
    ell(g, 44, 38, 3, 3, "#4cc9f0", OL, 2);
  },
  gift_trophy: (g) => {
    g.beginPath();
    g.moveTo(20, 12);
    g.lineTo(44, 12);
    g.lineTo(42, 30);
    g.quadraticCurveTo(32, 40, 22, 30);
    g.closePath();
    g.fillStyle = "#ffd23c";
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = OL;
    g.stroke();
    g.beginPath();
    g.arc(18, 18, 6, Math.PI * 0.5, Math.PI * 1.5);
    g.stroke();
    g.beginPath();
    g.arc(46, 18, 6, -Math.PI * 0.5, Math.PI * 0.5);
    g.stroke();
    rrect(g, 28, 34, 8, 10, 2, "#f2b134", OL, 3);
    rrect(g, 20, 44, 24, 8, 3, "#c99a14", OL, 3);
  },
};

/* ------------------------------------------------------------------ main */
console.log("Generating exclusive supercar sprites…");
save(drawNightBat(), VEHICLE_DIR, "supercar_nightbat.png");
save(drawRoyale(), VEHICLE_DIR, "supercar_royale.png");
save(drawLambo(), VEHICLE_DIR, "supercar_angelo.png");
save(drawCavallo(), VEHICLE_DIR, "supercar_cavallo.png");
save(drawNeoPhantom(), VEHICLE_DIR, "supercar_phantom.png");

console.log("Generating gift icons…");
for (const [name, draw] of Object.entries(GIFT_ICONS)) save(giftCanvas(draw), GIFT_DIR, `${name}.png`);

console.log("Done.");
