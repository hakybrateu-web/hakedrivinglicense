// ------------------------------------------------------------------
// textures.js - runtime texture generation (no binary sprite assets
// needed, keeps the ZIP small and everything crisp on any DPI)
// ------------------------------------------------------------------

export function makeCircle(scene, key, radius, color, alpha = 1) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(color, alpha);
  g.fillCircle(radius, radius, radius);
  g.generateTexture(key, radius * 2, radius * 2);
  g.destroy();
  return key;
}

export function makeRing(scene, key, radius, thickness, color, alpha = 1) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.lineStyle(thickness, color, alpha);
  g.strokeCircle(radius, radius, radius - thickness / 2);
  g.generateTexture(key, radius * 2, radius * 2);
  g.destroy();
  return key;
}

export function makeGlow(scene, key, radius, color) {
  if (scene.textures.exists(key)) return key;
  const size = radius * 2;
  const canvas = scene.textures.createCanvas(key, size, size);
  const ctx = canvas.getContext();
  const grad = ctx.createRadialGradient(radius, radius, radius * 0.1, radius, radius, radius);
  grad.addColorStop(0, color + 'cc');
  grad.addColorStop(0.55, color + '55');
  grad.addColorStop(1, color + '00');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  canvas.refresh();
  return key;
}

export function makeCapsule(scene, key, w, h, color) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(0xffffff, 1);
  g.fillRoundedRect(0, 0, w, h, Math.min(w, h) / 2);
  g.generateTexture(key, w, h);
  g.destroy();
  return key;
}

/** Team-colored bullet with a bright core. */
export function makeBullet(scene, key, color) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(color, 0.9);
  g.fillRoundedRect(3, 0, 8, 26, 4);
  g.fillStyle(0xffffff, 1);
  g.fillRoundedRect(5, 3, 4, 12, 2);
  g.generateTexture(key, 14, 26);
  g.destroy();
  return key;
}

/** Rounded rectangle panel texture (for HUD panels, scalable). */
export function makePanel(scene, key, w, h, radius, fillColor, fillAlpha, strokeColor, strokeAlpha = 1, strokeW = 3) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(fillColor, fillAlpha);
  g.fillRoundedRect(0, 0, w, h, radius);
  if (strokeColor != null) {
    g.lineStyle(strokeW, strokeColor, strokeAlpha);
    g.strokeRoundedRect(strokeW / 2, strokeW / 2, w - strokeW, h - strokeW, radius);
  }
  g.generateTexture(key, w, h);
  g.destroy();
  return key;
}

/** White square with a transparent circular hole - used to punch
 *  circular avatars out of square profile pictures. */
export function makeInverseCircle(scene, key, size, holeR) {
  if (scene.textures.exists(key)) return key;
  const canvas = scene.textures.createCanvas(key, size, size);
  const ctx = canvas.getContext();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, holeR, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  canvas.refresh();
  return key;
}

export function makeMissile(scene, key) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(0x9aa4b0, 1);
  g.fillRoundedRect(8, 6, 10, 30, 4);
  g.fillStyle(0xd94b3b, 1);
  g.fillTriangle(13, 0, 5, 10, 21, 10);
  g.fillStyle(0xffb347, 1);
  g.fillTriangle(13, 36, 6, 46, 20, 46);
  g.generateTexture(key, 26, 48);
  g.destroy();
  return key;
}

export function makeMeteor(scene, key) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(0x5a4632, 1);
  g.fillCircle(20, 20, 16);
  g.fillStyle(0x7a5c3e, 1);
  g.fillCircle(15, 15, 9);
  g.fillStyle(0xff7a3b, 0.9);
  g.fillCircle(26, 26, 8);
  g.generateTexture(key, 44, 44);
  g.destroy();
  return key;
}

export function makeBolt(scene, key) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(0xffffff, 1);
  const pts = [30, 0, 22, 40, 34, 44, 18, 96, 26, 52, 14, 48];
  g.fillTriangle(pts[0], pts[1], pts[2], pts[3], pts[4], pts[5]);
  g.fillTriangle(pts[0], pts[1], pts[2], pts[3], 40, 30);
  g.fillStyle(0x9fd4ff, 1);
  g.fillTriangle(30, 4, 26, 36, 34, 36);
  g.generateTexture(key, 60, 100);
  g.destroy();
  return key;
}

export function makeCrown(scene, key) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(0xffd23b, 1);
  g.fillTriangle(14, 16, 0, 30, 28, 30);
  g.fillTriangle(28, 6, 14, 30, 42, 30);
  g.fillTriangle(42, 16, 28, 30, 56, 30);
  g.fillRect(0, 30, 56, 10);
  g.fillStyle(0xe23b4e, 1);
  g.fillCircle(28, 34, 4);
  g.generateTexture(key, 56, 40);
  g.destroy();
  return key;
}

export function makeStar(scene, key, size, color) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  g.fillStyle(color, 1);
  const c = size / 2;
  g.fillTriangle(c, 0, c * 0.35, c, c * 1.65, c);
  g.fillTriangle(c, size, c * 0.35, c, c * 1.65, c);
  g.fillTriangle(0, c, c, c * 0.35, c, c * 1.65);
  g.fillTriangle(size, c, c, c * 0.35, c, c * 1.65);
  g.generateTexture(key, size, size);
  g.destroy();
  return key;
}

export function makeTornado(scene, key) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  for (let i = 0; i < 6; i++) {
    const y = 20 + i * 26;
    const w = 90 - i * 13;
    g.lineStyle(7, 0xbfeaff, 0.14 + i * 0.13);
    g.beginPath();
    g.ellipse(60, y, w / 2, 12, 0, 0, Math.PI * 2);
    g.strokePath();
  }
  g.generateTexture(key, 120, 190);
  g.destroy();
  return key;
}

export function makeLotus(scene, key) {
  if (scene.textures.exists(key)) return key;
  const g = scene.make.graphics({ x: 0, y: 0, add: false });
  const petals = 8;
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2;
    g.fillStyle(0xff7a3b, 0.85);
    g.save();
    g.translateCanvas(50, 50);
    g.rotate(a);
    g.fillEllipse(0, -26, 22, 40);
    g.restore();
  }
  g.fillStyle(0xffd23b, 1);
  g.fillCircle(50, 50, 16);
  g.generateTexture(key, 100, 100);
  g.destroy();
  return key;
}

export function makeShieldBubble(scene, key) {
  if (scene.textures.exists(key)) return key;
  const canvas = scene.textures.createCanvas(key, 120, 120);
  const ctx = canvas.getContext();
  const grad = ctx.createRadialGradient(60, 60, 30, 60, 60, 56);
  grad.addColorStop(0, 'rgba(120,255,150,0.05)');
  grad.addColorStop(0.75, 'rgba(120,255,150,0.18)');
  grad.addColorStop(1, 'rgba(120,255,150,0.55)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(60, 60, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,255,190,0.9)';
  ctx.lineWidth = 4;
  ctx.stroke();
  canvas.refresh();
  return key;
}

/** Circular avatar texture: draws a source texture inside a circle
 *  using a plain canvas (works with both CANVAS and WEBGL renderers). */
export function buildAvatarDisc(scene, key, imageKeyOrUrl, size, teamColor, initials) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const src = imageKeyOrUrl && scene.textures.exists(imageKeyOrUrl)
    ? scene.textures.get(imageKeyOrUrl).getSourceImage()
    : null;

  if (src && src.width) {
    // cover-fit the avatar inside a circular clip
    const scale = Math.max(size / src.width, size / src.height);
    const w = src.width * scale;
    const h = src.height * scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(src, (size - w) / 2, (size - h) / 2, w, h);
    ctx.restore();
    // subtle inner shadow edge
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = Math.max(2, size * 0.05);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // fallback: team disc with the viewer's initials (clean generated avatar)
    ctx.fillStyle = '#' + teamColor.toString(16).padStart(6, '0');
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.38, size * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.84, size * 0.3, 0, Math.PI * 2);
    ctx.fill();
    if (initials) {
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.font = `700 ${Math.round(size * 0.42)}px Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials.slice(0, 2), size / 2, size / 2 + size * 0.02);
    }
  }

  scene.textures.addCanvas(key, canvas);
  return key;
}
