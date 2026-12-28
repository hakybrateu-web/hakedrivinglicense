/**
 * Audio manager (Web Audio API).
 *  - one AudioContext, created/resumed on the first user gesture (Android Chrome autoplay policy)
 *  - separate SFX and MUSIC buses with independent ON/OFF + volume, persisted in localStorage
 *  - music is ONE looping AudioBufferSource that is started once and never restarted by game updates
 *  - voice limiting + per-sound throttling so effects can never pile up
 *  - looping engine handles that can be pitched / faded in sync with vehicle motion
 */
const SFX_NAMES = [
  "step1", "step2", "step3", "step4", "cloth1", "cloth2", "paper_flip", "paper_flip2", "paper_slide", "paper_slide2",
  "stamp", "stamp2", "approve", "select", "vehicle_pop", "arrive", "queue_move", "desk_bell", "click", "toggle", "bong",
  "car_acceleration", "car_acceleration_2", "car_door_close", "car_door_open", "car_engine_loop", "car_engine_loop_2",
  "car_engine_start_up", "car_engine_turning_off", "car_horn", "printer",
  "gift_small", "gift_big", "gift_premium", "priority_pop", "supercar_reveal",
] as const;
const WAV_SFX = new Set<string>(["gift_small", "gift_big", "gift_premium", "priority_pop", "supercar_reveal"]);
export type SfxName = (typeof SFX_NAMES)[number];

export interface AudioSettings {
  sfxOn: boolean;
  musicOn: boolean;
  sfxVol: number;
  musicVol: number;
}

export interface PlayOpts {
  vol?: number;
  rate?: number;
  /** minimum ms between two plays of this sound */
  gap?: number;
  /** max simultaneous voices of this sound */
  max?: number;
}

export interface LoopHandle {
  setRate(r: number, ramp?: number): void;
  setVol(v: number, ramp?: number): void;
  stop(fade?: number): void;
}

export interface Voice {
  stop(fade?: number): void;
}

const KEY = "dlc-audio-v1";

export class AudioManager {
  ctx: AudioContext | null = null;
  settings: AudioSettings = { sfxOn: true, musicOn: true, sfxVol: 0.8, musicVol: 0.5 };
  ready = false;
  loading: Promise<void> | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private lastPlayed = new Map<string, number>();
  private active = new Map<string, number>();
  private totalActive = 0;
  private musicSrc: AudioBufferSourceNode | null = null;
  private ambience: LoopHandle | null = null;
  private stepIdx = 0;
  private listeners = new Set<() => void>();

  constructor() {
    try {
      const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
      if (raw) this.settings = { ...this.settings, ...JSON.parse(raw) };
    } catch {
      /* ignore */
    }
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.settings));
    } catch {
      /* ignore */
    }
    this.listeners.forEach((f) => f());
  }

  /** Must be called from a user gesture handler (tap / click). Safe to call repeatedly. */
  async unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC({ latencyHint: "interactive" });
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.sfxBus = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.sfxBus.connect(comp);
      this.musicBus.connect(comp);
      comp.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.applyGains(true);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") void this.ctx?.resume();
      });
    }
    if (this.ctx.state !== "running") {
      try {
        await this.ctx.resume();
      } catch {
        /* needs another gesture */
      }
    }
    if (!this.loading) this.loading = this.loadAll();
    await this.loading;
    this.startMusic();
    this.startAmbience();
  }

  /** Keep-alive: call from any pointer event so a suspended context (Android) comes back. */
  nudge() {
    if (this.ctx && this.ctx.state !== "running") void this.ctx.resume().catch(() => undefined);
  }

  private async fetchBuf(url: string) {
    const r = await fetch(url);
    const ab = await r.arrayBuffer();
    return await this.ctx!.decodeAudioData(ab);
  }

  private async loadAll() {
    const jobs: Promise<void>[] = SFX_NAMES.map(async (n) => {
      try {
        const ext = WAV_SFX.has(n) ? "wav" : "ogg";
        this.buffers.set(n, await this.fetchBuf(`/assets/audio/sfx/${n}.${ext}`));
      } catch {
        /* a missing sound must never break the game */
      }
    });
    jobs.push(
      (async () => {
        try {
          this.buffers.set("music", await this.fetchBuf("/assets/audio/music/happy_clappy_loop.wav"));
        } catch {
          try {
            this.buffers.set("music", await this.fetchBuf("/assets/audio/music/happy_clappy_loop.ogg"));
          } catch {
            /* ignore */
          }
        }
      })(),
      (async () => {
        try {
          this.buffers.set("crowd", await this.fetchBuf("/assets/audio/ambience/crowd.ogg"));
        } catch {
          /* ignore */
        }
      })(),
    );
    await Promise.all(jobs);
    this.ready = true;
    this.listeners.forEach((f) => f());
  }

  private applyGains(instant = false) {
    if (!this.ctx || !this.sfxBus || !this.musicBus) return;
    const t = this.ctx.currentTime;
    const s = this.settings.sfxOn ? this.settings.sfxVol : 0;
    const m = this.settings.musicOn ? this.settings.musicVol * 0.55 : 0;
    if (instant) {
      this.sfxBus.gain.value = s;
      this.musicBus.gain.value = m;
    } else {
      this.sfxBus.gain.setTargetAtTime(s, t, 0.05);
      this.musicBus.gain.setTargetAtTime(m, t, 0.08);
    }
  }

  setSfxOn(on: boolean) {
    this.settings.sfxOn = on;
    this.applyGains();
    this.save();
  }
  setMusicOn(on: boolean) {
    this.settings.musicOn = on;
    this.applyGains();
    this.save();
  }
  setSfxVol(v: number) {
    this.settings.sfxVol = v;
    this.applyGains();
    this.save();
  }
  setMusicVol(v: number) {
    this.settings.musicVol = v;
    this.applyGains();
    this.save();
  }

  private startMusic() {
    if (!this.ctx || !this.musicBus || this.musicSrc) return;
    const buf = this.buffers.get("music");
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true; // sample-accurate seamless loop, started exactly once
    src.connect(this.musicBus);
    src.start();
    this.musicSrc = src;
  }

  private startAmbience() {
    if (this.ambience) return;
    const h = this.loop("crowd", { vol: 0.09, rate: 1 });
    if (h) this.ambience = h;
  }

  /** One-shot sound with throttling + voice limiting. */
  play(name: SfxName, o: PlayOpts = {}): Voice | null {
    if (!this.ctx || !this.sfxBus || !this.ready || !this.settings.sfxOn) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const now = performance.now();
    const gap = o.gap ?? 40;
    if (now - (this.lastPlayed.get(name) ?? -1e9) < gap) return null;
    const max = o.max ?? 2;
    if ((this.active.get(name) ?? 0) >= max || this.totalActive >= 18) return null;
    this.lastPlayed.set(name, now);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = o.rate ?? 1;
    const g = this.ctx.createGain();
    g.gain.value = o.vol ?? 1;
    src.connect(g);
    g.connect(this.sfxBus);
    this.active.set(name, (this.active.get(name) ?? 0) + 1);
    this.totalActive++;
    let ended = false;
    src.onended = () => {
      if (ended) return;
      ended = true;
      this.active.set(name, Math.max(0, (this.active.get(name) ?? 1) - 1));
      this.totalActive = Math.max(0, this.totalActive - 1);
      try {
        g.disconnect();
      } catch {
        /* ignore */
      }
    };
    src.start();
    const ctx = this.ctx;
    return {
      stop: (fade = 0.05) => {
        try {
          g.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
          src.stop(ctx.currentTime + fade + 0.02);
        } catch {
          /* already stopped */
        }
      },
    };
  }

  /** Footstep that cycles through the 4 recorded variants. */
  step(vol = 0.7, gap = 140) {
    this.stepIdx = (this.stepIdx + 1 + Math.floor(Math.random() * 2)) % 4;
    return this.play(`step${this.stepIdx + 1}` as SfxName, { vol, gap, max: 3, rate: 0.95 + Math.random() * 0.12 });
  }

  /** Looping sound (engines, ambience) with live pitch / volume control. */
  loop(name: string, o: { vol?: number; rate?: number; fadeIn?: number } = {}): LoopHandle | null {
    if (!this.ctx || !this.sfxBus || !this.ready) return null;
    const buf = this.buffers.get(name);
    if (!buf) return null;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = o.rate ?? 1;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(o.vol ?? 1, ctx.currentTime, (o.fadeIn ?? 0.15) / 3);
    src.connect(g);
    g.connect(this.sfxBus);
    src.start();
    let stopped = false;
    return {
      setRate: (r, ramp = 0.1) => {
        if (!stopped) src.playbackRate.setTargetAtTime(r, ctx.currentTime, ramp / 3);
      },
      setVol: (v, ramp = 0.1) => {
        if (!stopped) g.gain.setTargetAtTime(v, ctx.currentTime, ramp / 3);
      },
      stop: (fade = 0.25) => {
        if (stopped) return;
        stopped = true;
        g.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
        try {
          src.stop(ctx.currentTime + fade + 0.1);
        } catch {
          /* ignore */
        }
        setTimeout(() => {
          try {
            g.disconnect();
          } catch {
            /* ignore */
          }
        }, (fade + 0.3) * 1000);
      },
    };
  }
}

export const audio = new AudioManager();
