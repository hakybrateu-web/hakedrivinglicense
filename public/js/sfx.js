// ------------------------------------------------------------------
// sfx.js - lightweight WebAudio sound effects, synthesized at runtime.
// No audio files needed (zero-download), safe: every call is guarded,
// and everything is muted until the first user gesture unlocks audio.
// ------------------------------------------------------------------

const SFX = {
  ctx: null,
  master: null,
  enabled: true,
  _last: {},
  _limitMs: 45,

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    } catch (e) { /* audio unavailable - stay silent */ }
  },

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master) this.master.gain.value = on ? 0.5 : 0;
    try { localStorage.setItem('svv_sfx', on ? '1' : '0'); } catch (e) { /* ignore */ }
  },

  /** Rate-limit identical sounds so 150 shooters stay pleasant. */
  _ok(key) {
    const now = performance.now();
    if (this._last[key] && now - this._last[key] < this._limitMs) return false;
    this._last[key] = now;
    return true;
  },

  tone(freq, dur, type = 'sine', vol = 0.3, slideTo = 0) {
    if (!this.enabled || !this.ctx || !this.master) return;
    try {
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(this.master);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch (e) { /* ignore */ }
  },

  noise(dur, vol = 0.3, filterFreq = 800) {
    if (!this.enabled || !this.ctx || !this.master) return;
    try {
      const t = this.ctx.currentTime;
      const len = Math.floor(this.ctx.sampleRate * dur);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = filterFreq;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(filter).connect(gain).connect(this.master);
      src.start(t);
    } catch (e) { /* ignore */ }
  },

  shoot() { if (this._ok('shoot')) this.tone(520 + Math.random() * 120, 0.06, 'square', 0.05, 160); },
  boom() { if (this._ok('boom')) { this.noise(0.25, 0.22, 600); this.tone(90, 0.22, 'sine', 0.18, 40); } },
  kill() { if (this._ok('kill')) { this.noise(0.4, 0.3, 500); this.tone(70, 0.3, 'sine', 0.22, 30); } },
  upgrade() { if (this._ok('up')) { this.tone(440, 0.09, 'square', 0.15); setTimeout(() => this.tone(660, 0.09, 'square', 0.15), 80); setTimeout(() => this.tone(880, 0.14, 'square', 0.15), 160); } },
  gift() { if (this._ok('gift')) { this.tone(700, 0.08, 'triangle', 0.2); setTimeout(() => this.tone(900, 0.12, 'triangle', 0.2), 90); } },
  special() { if (this._ok('sp')) { this.tone(180, 0.5, 'sawtooth', 0.22, 720); this.noise(0.5, 0.14, 1400); } },
  thunder() { if (this._ok('th')) { this.noise(0.7, 0.4, 400); this.tone(60, 0.6, 'sine', 0.3, 25); } },
  match() { if (this._ok('match')) { this.tone(523, 0.14, 'square', 0.18); setTimeout(() => this.tone(659, 0.14, 'square', 0.18), 150); setTimeout(() => this.tone(784, 0.2, 'square', 0.2), 300); } },
};

export default SFX;
