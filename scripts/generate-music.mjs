/**
 * Generates a fun, upbeat 128 BPM arcade-pop background music loop as a
 * 16-bit mono WAV at 22050 Hz: public/assets/audio/music/happy_clappy_loop.wav.
 * Pure Node.js — no ffmpeg/sox needed.
 */
import fs from "node:fs";
import path from "node:path";

const SR = 22050;
const BPM = 128;
const BEAT = 60 / BPM; // ~0.46875s
const BARS = 8;
const TOTAL_BEATS = BARS * 4;
const DUR = TOTAL_BEATS * BEAT;
const N = Math.floor(SR * DUR);

const samples = new Float32Array(N);

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

// I - V - vi - IV progression in C major (repeated twice)
const chords = [
  [60, 64, 67], // C
  [55, 59, 62], // G
  [57, 60, 64], // Am
  [53, 57, 60], // F
  [60, 64, 67], // C
  [55, 59, 62], // G
  [57, 60, 64], // Am
  [53, 57, 60], // F
];

// Bouncy bassline root notes
const bass = [36, 43, 45, 41, 36, 43, 45, 41];

// Catchy upbeat melody (beat index, midi, length in beats)
const melody = [
  [0, 72, 0.5], [0.5, 76, 0.5], [1, 79, 0.75], [2, 76, 0.5], [2.5, 74, 0.5], [3, 72, 0.75],
  [4, 74, 0.5], [4.5, 76, 0.5], [5, 79, 1], [6.5, 74, 0.5], [7, 71, 0.75],
  [8, 72, 0.5], [8.5, 76, 0.5], [9, 81, 0.75], [10, 79, 0.5], [10.5, 76, 0.5], [11, 74, 0.75],
  [12, 72, 0.5], [12.5, 74, 0.5], [13, 76, 0.5], [13.5, 79, 0.5], [14, 77, 1], [15, 76, 0.75],
  [16, 72, 0.5], [16.5, 79, 0.5], [17, 84, 0.75], [18, 81, 0.5], [18.5, 79, 0.5], [19, 76, 0.75],
  [20, 79, 0.5], [20.5, 81, 0.5], [21, 83, 1], [22.5, 79, 0.5], [23, 74, 0.75],
  [24, 81, 0.5], [24.5, 84, 0.5], [25, 81, 0.75], [26, 79, 0.5], [26.5, 76, 0.5], [27, 72, 0.75],
  [28, 74, 0.5], [28.5, 77, 0.5], [29, 79, 0.5], [29.5, 76, 0.5], [30, 72, 1.5],
];

// Simple PRNG for crisp hi-hat noise
let seed = 42;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return (seed / 0xffffffff) * 2 - 1;
};

function addNote(startSec, durSec, freq, amp, type = "pluck") {
  const s0 = Math.max(0, Math.floor(startSec * SR));
  const len = Math.floor(durSec * SR);
  for (let i = 0; i < len; i++) {
    const idx = (s0 + i) % N;
    const t = i / SR;
    const env = Math.min(1, t / 0.01) * Math.exp(-t / (durSec * 0.42));
    let v = 0;
    if (type === "pluck") {
      v = Math.sin(2 * Math.PI * freq * t) * 0.7 + Math.sin(4 * Math.PI * freq * t) * 0.25 + Math.sin(6 * Math.PI * freq * t) * 0.05;
    } else if (type === "bass") {
      v = Math.sin(2 * Math.PI * freq * t) * 0.8 + Math.tanh(Math.sin(2 * Math.PI * freq * t) * 2) * 0.2;
    } else if (type === "pad") {
      v = Math.sin(2 * Math.PI * freq * t) * 0.6 + Math.sin(2 * Math.PI * freq * 1.003 * t) * 0.4;
    }
    samples[idx] += v * env * amp;
  }
}

function addKick(startSec, amp = 0.34) {
  const s0 = Math.floor(startSec * SR);
  const len = Math.floor(0.16 * SR);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const idx = (s0 + i) % N;
    const t = i / SR;
    const freq = 52 + 120 * Math.exp(-t * 28);
    phase += (2 * Math.PI * freq) / SR;
    const env = Math.exp(-t * 18);
    samples[idx] += Math.sin(phase) * env * amp;
  }
}

function addHat(startSec, amp = 0.08, dur = 0.045) {
  const s0 = Math.floor(startSec * SR);
  const len = Math.floor(dur * SR);
  for (let i = 0; i < len; i++) {
    const idx = (s0 + i) % N;
    const t = i / SR;
    const env = Math.exp(-t * 65);
    samples[idx] += rand() * env * amp;
  }
}

// Drums (4-on-the-floor kick + offbeat hi-hat)
for (let b = 0; b < TOTAL_BEATS; b++) {
  addKick(b * BEAT, 0.3);
  addHat((b + 0.5) * BEAT, 0.09, 0.05);
  if (b % 2 === 1) addHat(b * BEAT, 0.11, 0.08);
}

// Bass & bouncy chords
for (let bar = 0; bar < BARS; bar++) {
  const t0 = bar * 4 * BEAT;
  const r = bass[bar];
  for (let step = 0; step < 8; step++) {
    const note = step % 2 === 0 ? r : r + 12;
    addNote(t0 + step * BEAT * 0.5, BEAT * 0.42, midiToFreq(note), 0.16, "bass");
  }
  const ch = chords[bar];
  for (const m of ch) {
    addNote(t0 + 0.5 * BEAT, BEAT * 0.5, midiToFreq(m), 0.07, "pad");
    addNote(t0 + 1.5 * BEAT, BEAT * 0.5, midiToFreq(m), 0.07, "pad");
    addNote(t0 + 2.5 * BEAT, BEAT * 0.5, midiToFreq(m), 0.07, "pad");
    addNote(t0 + 3.5 * BEAT, BEAT * 0.5, midiToFreq(m), 0.07, "pad");
  }
}

// Lead melody
for (const [b, m, len] of melody) {
  addNote(b * BEAT, len * BEAT, midiToFreq(m), 0.18, "pluck");
}

// Normalize & write 16-bit mono WAV
let peak = 0;
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(samples[i]));
const gain = peak > 0 ? 0.85 / peak : 1;

const dataSize = N * 2;
const buf = Buffer.alloc(44 + dataSize);
buf.write("RIFF", 0);
buf.writeUInt32LE(36 + dataSize, 4);
buf.write("WAVE", 8);
buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 2, 28);
buf.writeUInt16LE(2, 32);
buf.writeUInt16LE(16, 34);
buf.write("data", 36);
buf.writeUInt32LE(dataSize, 40);
for (let i = 0; i < N; i++) {
  const s = Math.max(-1, Math.min(1, samples[i] * gain));
  buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
}

const outPath = path.join(process.cwd(), "public/assets/audio/music/happy_clappy_loop.wav");
fs.writeFileSync(outPath, buf);
console.log(`Generated ${outPath} (${(buf.length / 1024).toFixed(1)} KB, ${DUR.toFixed(2)}s loop @ ${BPM} BPM)`);
