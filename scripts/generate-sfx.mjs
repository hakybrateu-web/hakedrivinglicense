/**
 * Synthesizes the small set of NEW sound effects used by the gift / priority systems.
 *
 *   npm run sfx:generate
 *
 * Writes 16-bit mono WAV files into public/assets/audio/sfx/. No encoder or
 * third-party audio is required — everything is generated from sine/noise
 * synthesis. The game loads them through the normal audio pipeline.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public/assets/audio/sfx");
const SR = 22050;

function wav(seconds, fn) {
  const n = Math.max(1, Math.floor(seconds * SR));
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = fn(i / SR, i);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, data[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

function note(freq, start, dur, vol, type = "sine", decay = 1.6) {
  return (t) => {
    const tt = t - start;
    if (tt < 0 || tt > dur) return 0;
    const e = Math.min(1, tt / 0.008) * Math.pow(1 - tt / dur, decay);
    const ph = 2 * Math.PI * freq * tt;
    let s = Math.sin(ph);
    if (type === "tri") s = (2 / Math.PI) * Math.asin(Math.sin(ph));
    else if (type === "square") s = Math.sign(Math.sin(ph)) * 0.5;
    else if (type === "saw") s = 2 * ((freq * tt) % 1) - 1;
    s += 0.32 * Math.sin(ph * 2) + 0.14 * Math.sin(ph * 3);
    return s * e * vol;
  };
}

function sweep(f0, f1, start, dur, vol, type = "saw") {
  return (t) => {
    const tt = t - start;
    if (tt < 0 || tt > dur) return 0;
    const k = tt / dur;
    const f = f0 + (f1 - f0) * k;
    const e = Math.min(1, tt / 0.01) * Math.pow(1 - k, 1.3);
    const ph = 2 * Math.PI * f * tt;
    let s = type === "saw" ? 2 * ((f * tt) % 1) - 1 : Math.sin(ph);
    return s * e * vol;
  };
}

let seed = 1234567;
function rand() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}
function noiseBurst(start, dur, vol, lp = 0.2) {
  let last = 0;
  return (t) => {
    const tt = t - start;
    if (tt < 0 || tt > dur) return 0;
    const k = tt / dur;
    const e = Math.sin(Math.PI * k);
    const w = rand() * 2 - 1;
    last = last + lp * (w - last);
    return last * e * vol;
  };
}

function mix(...fns) {
  return (t, i) => fns.reduce((a, f) => a + f(t, i), 0);
}

const SFX = {
  // small gift – quick, friendly two-note chime
  gift_small: [0.55, mix(note(1318.5, 0, 0.22, 0.5), note(1760, 0.09, 0.3, 0.42), note(2637, 0.18, 0.26, 0.2))],
  // medium gift – bright arpeggio
  gift_big: [
    1.0,
    mix(
      note(523.25, 0, 0.16, 0.45, "tri"),
      note(659.25, 0.08, 0.16, 0.45, "tri"),
      note(783.99, 0.16, 0.18, 0.45, "tri"),
      note(1046.5, 0.24, 0.3, 0.5, "tri"),
      note(1568, 0.34, 0.3, 0.22),
    ),
  ],
  // premium gift / supercar – rising fanfare
  gift_premium: [
    1.5,
    mix(
      sweep(200, 900, 0, 0.7, 0.3),
      note(523.25, 0.1, 0.5, 0.4, "tri"),
      note(659.25, 0.1, 0.5, 0.4, "tri"),
      note(783.99, 0.1, 0.5, 0.4, "tri"),
      note(1046.5, 0.45, 0.6, 0.5, "tri"),
      note(1318.5, 0.6, 0.6, 0.35),
      note(1568, 0.75, 0.5, 0.25),
      noiseBurst(0.05, 0.5, 0.12, 0.5),
    ),
  ],
  // priority boost – short pop
  priority_pop: [0.28, mix(note(660, 0, 0.12, 0.5, "square"), note(990, 0.06, 0.14, 0.4), sweep(500, 1200, 0, 0.18, 0.2))],
  // supercar reveal – whoosh + chime
  supercar_reveal: [
    1.7,
    mix(
      noiseBurst(0, 0.8, 0.3, 0.12),
      sweep(160, 1100, 0.05, 0.9, 0.35, "saw"),
      note(1046.5, 0.5, 0.5, 0.45, "tri"),
      note(1318.5, 0.62, 0.5, 0.35),
      note(1568, 0.74, 0.6, 0.3),
    ),
  ],
};

mkdirSync(OUT, { recursive: true });
for (const [name, [dur, fn]] of Object.entries(SFX)) {
  const buf = wav(dur, fn);
  writeFileSync(join(OUT, `${name}.wav`), buf);
  console.log(`  public/assets/audio/sfx/${name}.wav  ${(buf.length / 1024).toFixed(1)} KB`);
}
console.log("Done.");
