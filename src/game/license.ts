/** License generation + license card illustration. */
import type { AvatarStore, Viewer } from "./avatars";
import { CATEGORY_LABEL, type VehicleDef } from "./vehicles";
import { FONT, fitText, rr } from "./util";

export interface License {
  licenseNo: string;
  holderName: string;
  uniqueId: string;
  vehicle: VehicleDef;
  categoryLabel: string;
  licenseClass: string;
  issued: string;
  expires: string;
}

const used = new Set<string>();
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateLicense(viewer: Viewer, vehicle: VehicleDef): License {
  let no = "";
  do {
    const a = Array.from({ length: 3 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join("");
    const b = String(Math.floor(10000 + Math.random() * 89999));
    no = `DLC-${a}-${b}`;
  } while (used.has(no));
  used.add(no);
  const now = new Date();
  const exp = new Date(now);
  exp.setFullYear(exp.getFullYear() + 5);
  const f = (d: Date) => d.toISOString().slice(0, 10);
  return {
    licenseNo: no,
    holderName: viewer.nickname || viewer.uniqueId,
    uniqueId: viewer.uniqueId,
    vehicle,
    categoryLabel: CATEGORY_LABEL[vehicle.category],
    licenseClass: vehicle.licenseClass,
    issued: f(now),
    expires: f(exp),
  };
}

export const CARD_W = 440;
export const CARD_H = 270;

/** Render the finished license card into an offscreen canvas (cached per license). */
export function renderLicenseCard(lic: License, viewer: Viewer, avatars: AvatarStore, vehImg: HTMLImageElement | null): HTMLCanvasElement {
  const S = 2;
  const c = document.createElement("canvas");
  c.width = CARD_W * S;
  c.height = CARD_H * S;
  const g = c.getContext("2d")!;
  g.scale(S, S);
  g.lineJoin = "round";

  // card body
  rr(g, 4, 4, CARD_W - 8, CARD_H - 8, 22);
  const bg = g.createLinearGradient(0, 0, CARD_W, CARD_H);
  bg.addColorStop(0, "#fdf6dc");
  bg.addColorStop(1, "#f3dfa8");
  g.fillStyle = bg;
  g.fill();
  g.save();
  g.clip();
  // header band
  const hb = g.createLinearGradient(0, 0, CARD_W, 0);
  hb.addColorStop(0, "#1f56c4");
  hb.addColorStop(1, "#2d86e8");
  g.fillStyle = hb;
  g.fillRect(0, 0, CARD_W, 52);
  // guilloche-ish waves
  g.strokeStyle = "rgba(31,86,196,0.12)";
  g.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    g.beginPath();
    for (let x = 0; x <= CARD_W; x += 10) g.lineTo(x, 120 + i * 14 + Math.sin(x / 22 + i) * 6);
    g.stroke();
  }
  // holo strip
  const holo = g.createLinearGradient(0, 0, CARD_W, 0);
  ["#ff7bd5", "#ffe66b", "#6bffb5", "#6bc7ff", "#c58bff"].forEach((col, i, a) => holo.addColorStop(i / (a.length - 1), col));
  g.globalAlpha = 0.55;
  g.fillStyle = holo;
  g.fillRect(0, 214, CARD_W, 12);
  g.globalAlpha = 1;
  // fictional marking strip
  g.fillStyle = "#c62828";
  g.fillRect(0, CARD_H - 36, CARD_W, 36);
  g.restore();
  rr(g, 4, 4, CARD_W - 8, CARD_H - 8, 22);
  g.lineWidth = 5;
  g.strokeStyle = "#1b1226";
  g.stroke();

  // header text
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.font = `22px ${FONT}`;
  g.fillStyle = "#fff";
  g.fillText("DRIVING LICENSE CLUB", 62, 20);
  g.font = `12px ${FONT}`;
  g.fillStyle = "#cfe3ff";
  g.fillText("OFFICIAL GAME LICENSE • CLASS " + lic.licenseClass, 62, 40);
  // steering wheel badge
  g.beginPath();
  g.arc(34, 27, 15, 0, Math.PI * 2);
  g.fillStyle = "#ffcc1a";
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = "#1b1226";
  g.stroke();
  g.beginPath();
  g.arc(34, 27, 6, 0, Math.PI * 2);
  g.moveTo(19, 27);
  g.lineTo(28, 27);
  g.moveTo(40, 27);
  g.lineTo(49, 27);
  g.moveTo(34, 33);
  g.lineTo(34, 42);
  g.stroke();

  // photo (real profile picture)
  const px = 24;
  const py = 70;
  const pw = 108;
  const ph = 108;
  rr(g, px - 4, py - 4, pw + 8, ph + 8, 16);
  g.fillStyle = "#1b1226";
  g.fill();
  g.save();
  rr(g, px, py, pw, ph, 12);
  g.clip();
  g.drawImage(avatars.get(viewer), px, py, pw, ph);
  g.restore();
  // field text
  g.fillStyle = "#1b1226";
  const fx = 150;
  g.font = `12px ${FONT}`;
  g.fillStyle = "#6a5a3a";
  g.fillText("NAME", fx, 74);
  g.fillText("LICENSE NO.", fx, 118);
  g.fillText("ISSUED", fx, 160);
  g.fillText("EXPIRES", fx + 78, 160);
  g.fillStyle = "#1b1226";
  g.font = `24px ${FONT}`;
  g.fillText(fitText(g, "@" + lic.uniqueId, 170), fx, 94);
  g.font = `20px ${FONT}`;
  g.fillText(lic.licenseNo, fx, 137);
  g.font = `15px ${FONT}`;
  g.fillText(lic.issued, fx, 178);
  g.fillText(lic.expires, fx + 78, 178);

  // vehicle illustration box
  const vx = 332;
  const vy = 68;
  rr(g, vx, vy, 90, 132, 14);
  g.fillStyle = "#dff1ff";
  g.fill();
  g.lineWidth = 3.5;
  g.strokeStyle = "#1b1226";
  g.stroke();
  if (vehImg && vehImg.complete && vehImg.naturalWidth) {
    const ar = vehImg.naturalWidth / vehImg.naturalHeight;
    let dh = 92;
    let dw = dh * ar;
    if (dw > 76) {
      dw = 76;
      dh = dw / ar;
    }
    g.save();
    g.translate(vx + 45, vy + 52);
    if (lic.vehicle.turn) g.rotate(Math.PI);
    g.drawImage(vehImg, -dw / 2, -dh / 2, dw, dh);
    g.restore();
  }
  g.textAlign = "center";
  g.font = `12px ${FONT}`;
  g.fillStyle = "#1b1226";
  g.fillText(fitText(g, lic.vehicle.name.toUpperCase(), 84), vx + 45, vy + 108);
  g.fillStyle = "#1f56c4";
  g.fillText(fitText(g, lic.categoryLabel.toUpperCase(), 84), vx + 45, vy + 123);

  // barcode
  g.fillStyle = "#1b1226";
  let bx = 150;
  let seed = 7;
  for (const ch of lic.licenseNo) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  while (bx < 318) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const w = 1 + (seed % 3);
    g.fillRect(bx, 188, w, 22);
    bx += w + 1 + ((seed >> 4) % 3);
  }
  // marking strip text
  g.textAlign = "center";
  g.font = `15px ${FONT}`;
  g.fillStyle = "#fff";
  g.fillText("FICTIONAL GAME LICENSE • NOT A REAL DOCUMENT", CARD_W / 2, CARD_H - 19);
  return c;
}
