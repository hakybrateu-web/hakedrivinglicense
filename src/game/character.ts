/**
 * Procedural 2D cartoon characters (Brotato-inspired): big head, tiny body, thick dark outlines,
 * two-tone cel shading, many hairstyles / outfits / faces. Drawn with Canvas 2D paths every frame
 * so we get smooth idle / walk / turn / cheer animation without baked sprite sheets.
 * A viewer's look is derived from a hash of their username so it is stable and unique.
 */
import { hashString, mulberry32, shade } from "./util";

export interface Look {
  skin: string;
  hair: number;
  hairColor: string;
  outfit: number;
  top: string;
  top2: string;
  bottom: string;
  shoes: string;
  eyes: number;
  mouth: number;
  brows: number;
  accessory: number;
  accColor: string;
  blush: boolean;
  examiner?: boolean;
}

const SKINS = ["#ffd7b0", "#f5bf8f", "#e3a36f", "#c98250", "#9a6035", "#6f4222", "#ffe0c8"];
const HAIRS = ["#2b1b12", "#4a2c17", "#7a4a22", "#c58a3a", "#e8c15a", "#d94b3a", "#2a2f6b", "#1c1c24", "#8b8b96", "#e85fa6", "#3fb8af"];
const TOPS = ["#e4572e", "#2e86de", "#27ae60", "#f2b134", "#8e44ad", "#16a085", "#e84393", "#34495e", "#ff7f50", "#5f27cd", "#10ac84", "#ee5253"];
const BOTTOMS = ["#2c3e66", "#3d3d4a", "#5b4636", "#1f5f5b", "#6c3a3a", "#4b5c2a", "#33333f"];
const SHOES = ["#f5f5f5", "#222233", "#e4572e", "#f2b134", "#2e86de"];
const ACCS = ["#222233", "#e4572e", "#2e86de", "#f2b134", "#27ae60"];

export const HAIR_STYLES = 8;

export function lookFor(seedStr: string): Look {
  const r = mulberry32(hashString(seedStr));
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const top = pick(TOPS);
  return {
    skin: pick(SKINS),
    hair: Math.floor(r() * HAIR_STYLES),
    hairColor: pick(HAIRS),
    outfit: Math.floor(r() * 5),
    top,
    top2: shade(top, 0.45),
    bottom: pick(BOTTOMS),
    shoes: pick(SHOES),
    eyes: Math.floor(r() * 4),
    mouth: Math.floor(r() * 4),
    brows: Math.floor(r() * 3),
    accessory: r() < 0.5 ? 0 : 1 + Math.floor(r() * 4),
    accColor: pick(ACCS),
    blush: r() < 0.4,
  };
}

export const EXAMINER_LOOK: Look = {
  skin: "#f5bf8f",
  hair: 1,
  hairColor: "#3a2416",
  outfit: 5,
  top: "#2a4a8c",
  top2: "#e8eefc",
  bottom: "#1d2f5c",
  shoes: "#222233",
  eyes: 0,
  mouth: 0,
  brows: 0,
  accessory: 5,
  accColor: "#f2c230",
  blush: false,
  examiner: true,
};

export type Facing = "down" | "up" | "left" | "right";
export type Mood = "idle" | "happy" | "talk" | "wow" | "angry";

export interface Pose {
  t: number;
  walk: number; // 0..1 walk intensity
  phase: number; // walk-cycle phase (radians)
  face: Facing;
  squashX: number; // turn animation (1 = full width)
  hop: number; // px above ground
  mood: Mood;
  blink: number; // 0..1 eyes closed
  raiseR: number; // right arm raise 0..1
  raiseL: number;
  alpha: number;
  scaleBoost: number;
  holdCard: boolean;
}

export const defaultPose = (): Pose => ({
  t: 0,
  walk: 0,
  phase: 0,
  face: "down",
  squashX: 1,
  hop: 0,
  mood: "idle",
  blink: 0,
  raiseR: 0,
  raiseL: 0,
  alpha: 1,
  scaleBoost: 1,
  holdCard: false,
});

const OL = "#1b1226";
const LW = 3.2;

type PathFn = () => void;

function part(ctx: CanvasRenderingContext2D, path: PathFn, fill: string, shadeCol?: string, lw = LW) {
  ctx.beginPath();
  path();
  ctx.fillStyle = fill;
  ctx.fill();
  if (shadeCol) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = shadeCol;
    ctx.fillRect(-80, -120, 160, 140);
    ctx.translate(-2.6, -3.2);
    ctx.beginPath();
    path();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  path();
  ctx.lineWidth = lw;
  ctx.strokeStyle = OL;
  ctx.lineJoin = "round";
  ctx.stroke();
}

function hairBack(ctx: CanvasRenderingContext2D, l: Look, hc: string, hs: string) {
  switch (l.hair) {
    case 3: // long
      part(ctx, () => ctx.roundRect(-26, -58, 52, 52, 14), hc, hs);
      break;
    case 5: // afro
      part(ctx, () => ctx.arc(0, -50, 31, 0, Math.PI * 2), hc, hs);
      break;
    case 6: // pigtails
      part(ctx, () => ctx.ellipse(-28, -42, 8, 13, 0.3, 0, Math.PI * 2), hc, hs);
      part(ctx, () => ctx.ellipse(28, -42, 8, 13, -0.3, 0, Math.PI * 2), hc, hs);
      break;
  }
}

function hairFront(ctx: CanvasRenderingContext2D, l: Look, hc: string, hs: string) {
  const dome = (ry = 23, yCut = -47) => () => {
    ctx.moveTo(-25, -40);
    ctx.ellipse(0, -41, 25, ry, 0, Math.PI, Math.PI * 2);
    ctx.lineTo(25, yCut);
    ctx.bezierCurveTo(12, -40, -8, -54, -25, yCut);
    ctx.closePath();
  };
  switch (l.hair) {
    case 0: // spiky
      part(
        ctx,
        () => {
          ctx.moveTo(-24, -43);
          ctx.lineTo(-23, -62);
          ctx.lineTo(-14, -57);
          ctx.lineTo(-10, -72);
          ctx.lineTo(-2, -60);
          ctx.lineTo(6, -74);
          ctx.lineTo(12, -59);
          ctx.lineTo(22, -66);
          ctx.lineTo(24, -43);
          ctx.lineTo(15, -52);
          ctx.lineTo(0, -47);
          ctx.lineTo(-14, -53);
          ctx.closePath();
        },
        hc,
        hs,
      );
      break;
    case 1:
      part(ctx, dome(), hc, hs);
      break;
    case 2: // bun
      part(ctx, () => ctx.arc(0, -68, 9, 0, Math.PI * 2), hc, hs);
      part(ctx, dome(22), hc, hs);
      break;
    case 3: // long, side locks
      part(ctx, dome(), hc, hs);
      part(ctx, () => ctx.roundRect(-26, -46, 8, 26, 4), hc, hs);
      part(ctx, () => ctx.roundRect(18, -46, 8, 26, 4), hc, hs);
      break;
    case 4: // mohawk
      part(
        ctx,
        () => {
          ctx.moveTo(-7, -56);
          ctx.quadraticCurveTo(-9, -72, -1, -80);
          ctx.quadraticCurveTo(9, -72, 7, -56);
          ctx.closePath();
        },
        hc,
        hs,
      );
      break;
    case 5: // afro fringe
      part(
        ctx,
        () => {
          ctx.moveTo(-18, -55);
          ctx.quadraticCurveTo(0, -50, 18, -55);
          ctx.quadraticCurveTo(0, -66, -18, -55);
        },
        hc,
        hs,
        2.4,
      );
      break;
    case 6: // pigtails, fringe
      part(ctx, dome(22), hc, hs);
      break;
    case 7: // buzz cut
      part(
        ctx,
        () => {
          ctx.moveTo(-24, -42);
          ctx.ellipse(0, -41, 24.4, 21.4, 0, Math.PI, Math.PI * 2);
          ctx.lineTo(24, -48);
          ctx.quadraticCurveTo(0, -52, -24, -48);
          ctx.closePath();
        },
        hc,
        hs,
      );
      break;
  }
}

function drawFace(ctx: CanvasRenderingContext2D, l: Look, p: Pose, ex: number) {
  const eyeY = -40;
  const open = 1 - p.blink;
  const eyeStyle = p.mood === "happy" ? 2 : p.mood === "angry" ? 3 : l.eyes;
  for (const sx of [-1, 1]) {
    const x = sx * 8.5 + ex;
    ctx.save();
    ctx.translate(x, eyeY);
    if (eyeStyle === 2) {
      ctx.beginPath();
      ctx.arc(0, 2, 3.8, Math.PI * 1.1, Math.PI * 1.9);
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = OL;
      ctx.lineCap = "round";
      ctx.stroke();
    } else if (eyeStyle === 1) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.6, 5.2 * Math.max(0.12, open), 0, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = OL;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex * 0.25, 0, 2.5 * Math.max(0.2, open), 0, Math.PI * 2);
      ctx.fillStyle = OL;
      ctx.fill();
    } else {
      // Brotato style: glossy black oval with a white glint
      ctx.beginPath();
      ctx.ellipse(0, 0, 3.3, 4.7 * Math.max(0.12, open), 0, 0, Math.PI * 2);
      ctx.fillStyle = OL;
      ctx.fill();
      if (open > 0.5) {
        ctx.beginPath();
        ctx.arc(-1, -1.8, 1.2, 0, Math.PI * 2);
        ctx.fillStyle = "#fff";
        ctx.fill();
      }
    }
    ctx.restore();
    // brows
    const bs = p.mood === "angry" ? 1 : p.mood === "wow" ? 2 : p.mood === "happy" ? 2 : l.brows;
    if (bs > 0) {
      ctx.beginPath();
      if (bs === 1) {
        ctx.moveTo(x - 5 * sx * -1 * -1, -48 + (sx < 0 ? -2 : 2) * 0);
        ctx.moveTo(x - 5, sx < 0 ? -50.5 : -46);
        ctx.lineTo(x + 5, sx < 0 ? -46 : -50.5);
      } else {
        ctx.moveTo(x - 5, -47);
        ctx.quadraticCurveTo(x, -52.5, x + 5, -47);
      }
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = OL;
      ctx.lineCap = "round";
      ctx.stroke();
    }
    if (l.blush || p.mood === "happy") {
      ctx.beginPath();
      ctx.ellipse(x + sx * 3, -32.5, 4, 2.4, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,90,110,0.42)";
      ctx.fill();
    }
  }
  // mouth
  let ms = l.mouth;
  if (p.mood === "happy") ms = 1;
  else if (p.mood === "wow") ms = 2;
  else if (p.mood === "angry") ms = 3;
  else if (p.mood === "talk") ms = Math.sin(p.t * 14) > 0 ? 1 : 0;
  const my = -29.5;
  ctx.save();
  ctx.translate(ex * 0.8, my);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = OL;
  ctx.lineWidth = 2.6;
  if (ms === 0) {
    ctx.beginPath();
    ctx.arc(0, -1, 4.5, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else if (ms === 1) {
    ctx.beginPath();
    ctx.moveTo(-6, -1);
    ctx.quadraticCurveTo(0, 9, 6, -1);
    ctx.closePath();
    ctx.fillStyle = "#6b1d2a";
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 3.2, 3, 1.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#ff7d8e";
    ctx.fill();
  } else if (ms === 2) {
    ctx.beginPath();
    ctx.ellipse(0, 1, 3.2, 4, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#6b1d2a";
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-5, 1.5);
    ctx.quadraticCurveTo(0, p.mood === "angry" ? -2 : 3, 5, p.mood === "angry" ? 1.5 : -0.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawAccessory(ctx: CanvasRenderingContext2D, l: Look, ex: number, up: boolean) {
  const a = l.accessory;
  if (!a) return;
  const col = l.accColor;
  if (a === 1 && !up) {
    // round glasses
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = OL;
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(sx * 8.5 + ex, -40, 6.6, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(190,230,255,0.35)";
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-2 + ex, -41);
    ctx.lineTo(2 + ex, -41);
    ctx.stroke();
  } else if (a === 2 && !up) {
    part(ctx, () => ctx.roundRect(-17 + ex, -45, 34, 10, 4), "#15111f", undefined, 2.4);
    ctx.beginPath();
    ctx.moveTo(-14 + ex, -43);
    ctx.lineTo(-9 + ex, -43);
    ctx.strokeStyle = "rgba(255,255,255,0.7)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else if (a === 3) {
    part(ctx, () => ctx.roundRect(-24.5, -53, 49, 8, 4), col, shade(col, -0.3), 2.6);
  } else if (a === 4) {
    // cap
    part(
      ctx,
      () => {
        ctx.moveTo(-25, -47);
        ctx.ellipse(0, -47, 25, 19, 0, Math.PI, Math.PI * 2);
        ctx.closePath();
      },
      col,
      shade(col, -0.3),
    );
    if (!up) part(ctx, () => ctx.roundRect(-18 + ex, -50, 36, 7, 3.5), shade(col, -0.2), undefined, 2.6);
  } else if (a === 5) {
    // examiner cap with badge
    part(
      ctx,
      () => {
        ctx.moveTo(-25, -50);
        ctx.ellipse(0, -50, 25, 20, 0, Math.PI, Math.PI * 2);
        ctx.closePath();
      },
      "#2a4a8c",
      "#1d3466",
    );
    if (!up) {
      part(ctx, () => ctx.roundRect(-21 + ex, -53, 42, 7, 3.5), "#15244a", undefined, 2.6);
      part(ctx, () => ctx.arc(ex, -62, 5, 0, Math.PI * 2), "#f2c230", "#c99a14", 2.2);
    }
    // glasses on the examiner
    if (!up) {
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = OL;
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(sx * 8.5 + ex, -40, 6.4, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(190,230,255,0.3)";
        ctx.fill();
        ctx.stroke();
      }
    }
  }
}

/** Draw a character with feet at (x, y). */
export function drawCharacter(ctx: CanvasRenderingContext2D, l: Look, p: Pose, x: number, y: number, s = 1) {
  ctx.save();
  ctx.globalAlpha *= p.alpha;
  // ground shadow (stays on the ground while hopping)
  ctx.beginPath();
  ctx.ellipse(x, y + 1, 20 * s * (1 - p.hop / 120), 6.5 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(20,10,30,0.3)";
  ctx.fill();

  const sc = s * p.scaleBoost;
  const breathe = Math.sin(p.t * 3.1) * 0.025;
  const bounce = Math.abs(Math.sin(p.phase)) * 3.2 * p.walk;
  ctx.translate(x, y - p.hop);
  ctx.scale(sc * p.squashX, sc * (1 + breathe * (1 - p.walk) - Math.abs(Math.sin(p.phase)) * 0.04 * p.walk));

  const up = p.face === "up";
  const side = p.face === "left" ? -1 : p.face === "right" ? 1 : 0;
  const ex = side * 6;
  const hs = shade(l.hairColor, -0.35);
  const skinS = shade(l.skin, -0.2);
  const lean = side * 1.5 * p.walk;

  // legs + shoes
  const swing = Math.sin(p.phase) * p.walk;
  for (const sx of [-1, 1]) {
    const lift = Math.max(0, sx * swing) * 5;
    const fwd = sx * swing * 2.2 * (side ? 1.6 : 0);
    part(ctx, () => ctx.roundRect(sx * 7 - 4.5 + fwd, -11 - lift, 9, 12, 3), l.bottom, shade(l.bottom, -0.35), 2.8);
    part(ctx, () => ctx.ellipse(sx * 7 + fwd + side * 2, -1.5 - lift, 7, 4.4, 0, 0, Math.PI * 2), l.shoes, shade(l.shoes, -0.3), 2.8);
  }

  ctx.save();
  ctx.translate(lean, -bounce);

  // hair behind head, hood bunch
  if (l.outfit === 1) part(ctx, () => ctx.ellipse(0, -27, 15, 6, 0, 0, Math.PI * 2), shade(l.top, -0.15), shade(l.top, -0.4), 2.8);
  hairBack(ctx, l, l.hairColor, hs);

  // arms (behind body for the side view, in front otherwise)
  const armY = (sx: number) => {
    const sw = Math.sin(p.phase + (sx > 0 ? Math.PI : 0)) * 4 * p.walk;
    return sw;
  };
  const arm = (sx: number, raise: number) => {
    const hx = sx * (17 + raise * 2);
    const hy = -17 - raise * 24 + armY(sx) * 0.6 + (p.holdCard && sx > 0 ? -12 : 0);
    // sleeve
    part(ctx, () => ctx.ellipse(sx * 14, -23 + (hy + 17) * 0.25, 5.4, 6.4, sx * 0.3, 0, Math.PI * 2), l.top, shade(l.top, -0.3), 2.8);
    part(ctx, () => ctx.arc(hx, hy + armY(sx) * 0.5, 4.3, 0, Math.PI * 2), l.skin, skinS, 2.6);
  };

  // body
  const bodyPath = () => ctx.roundRect(-13.5, -31, 27, 23, 9);
  part(ctx, bodyPath, l.top, shade(l.top, -0.3));
  ctx.save();
  ctx.beginPath();
  bodyPath();
  ctx.clip();
  switch (l.outfit) {
    case 1: // hoodie: pocket + strings
      ctx.fillStyle = shade(l.top, -0.18);
      ctx.fillRect(-9, -17, 18, 7);
      ctx.strokeStyle = OL;
      ctx.lineWidth = 1.8;
      ctx.strokeRect(-9, -17, 18, 7);
      break;
    case 2: // stripes
      ctx.fillStyle = l.top2;
      for (let i = 0; i < 3; i++) ctx.fillRect(-14, -28 + i * 7, 28, 3.2);
      break;
    case 3: // overalls
      ctx.fillStyle = l.bottom;
      ctx.fillRect(-14, -17, 28, 10);
      ctx.fillRect(-9, -31, 4, 16);
      ctx.fillRect(5, -31, 4, 16);
      break;
    case 4: // jacket
      ctx.fillStyle = l.top2;
      ctx.fillRect(-4, -31, 8, 24);
      ctx.fillStyle = OL;
      ctx.fillRect(-0.8, -31, 1.6, 24);
      break;
    case 5: // examiner shirt + tie
      ctx.fillStyle = "#f4f7ff";
      ctx.beginPath();
      ctx.moveTo(-7, -31);
      ctx.lineTo(0, -20);
      ctx.lineTo(7, -31);
      ctx.fill();
      ctx.fillStyle = "#d83a3a";
      ctx.fillRect(-2.2, -26, 4.4, 14);
      break;
  }
  // belt
  ctx.fillStyle = l.bottom;
  ctx.fillRect(-14, -12, 28, 5);
  ctx.restore();
  ctx.beginPath();
  bodyPath();
  ctx.lineWidth = LW;
  ctx.strokeStyle = OL;
  ctx.stroke();

  arm(-1, p.raiseL);
  arm(1, p.raiseR);

  // head
  const hx = ex * 0.45;
  ctx.save();
  ctx.translate(hx, 0);
  if (side) {
    // far ear only
    part(ctx, () => ctx.arc(-side * 22, -39, 4.4, 0, Math.PI * 2), l.skin, skinS, 2.6);
  } else {
    part(ctx, () => ctx.arc(-23, -39, 4.6, 0, Math.PI * 2), l.skin, skinS, 2.6);
    part(ctx, () => ctx.arc(23, -39, 4.6, 0, Math.PI * 2), l.skin, skinS, 2.6);
  }
  part(ctx, () => ctx.ellipse(0, -41, 24, 21, 0, 0, Math.PI * 2), up ? l.hairColor : l.skin, up ? hs : skinS);
  if (!up) drawFace(ctx, l, p, ex);
  else {
    ctx.beginPath();
    ctx.ellipse(0, -41, 24, 21, 0, 0, Math.PI * 2);
    ctx.fillStyle = l.hairColor;
    ctx.fill();
  }
  hairFront(ctx, l, l.hairColor, hs);
  drawAccessory(ctx, l, ex, up);
  // glossy highlight
  ctx.beginPath();
  ctx.ellipse(-12, -53, 5, 2.4, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.fill();
  ctx.restore();

  ctx.restore();
  ctx.restore();
}
