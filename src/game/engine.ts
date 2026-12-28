/**
 * Game engine: update loop + renderer + the per-viewer "license transaction" state machine.
 * Pure client-side module. It consumes viewers through QueueManager and never talks to TikTok.
 */
import { audio, type LoopHandle, type Voice } from "./audio";
import { AvatarStore, type Viewer } from "./avatars";
import { defaultPose, drawCharacter, EXAMINER_LOOK, lookFor, type Facing, type Look, type Pose } from "./character";
import { generateLicense, renderLicenseCard, CARD_H, CARD_W, type License } from "./license";
import { QueueManager } from "./queue";
import { COUNTER, DESK, EXAMINER_POS, MAX_VISIBLE, PLATFORM, SLOTS, SPAWN, drawClock, loadAssets, renderBackground, type Assets } from "./scene";
import { CATEGORY_LABEL, SUPERCAR_BY_ID, VEHICLES, pickSupercar, pickVehicle, type VehicleDef } from "./vehicles";
import { FONT, H, W, clamp, easeInOutCubic, easeOutBack, easeOutBounce, easeOutCubic, fitText, lerp, rr, strokeText } from "./util";

type Vec = { x: number; y: number };

/* ------------------------------------------------------------------ actors */
class Actor {
  x: number;
  y: number;
  look: Look;
  pose: Pose = defaultPose();
  path: Vec[] = [];
  speed = 120;
  slot = -1;
  hidden = false;
  idleFace: Facing = "down";
  onStep?: (a: Actor) => void;
  onArrive?: () => void;
  private turnT = 0;
  private lastFace: Facing = "down";
  private blinkAt = 1 + Math.random() * 3;
  private blinkT = 0;
  private cheerT = 0;
  scale = 1;

  constructor(
    public viewer: Viewer | null,
    look: Look,
    x: number,
    y: number,
  ) {
    this.look = look;
    this.x = x;
    this.y = y;
    this.pose.t = Math.random() * 10;
  }

  walkTo(p: Vec[], cb?: () => void) {
    this.path = p.slice();
    this.onArrive = cb;
  }

  cheer(sec = 1.1) {
    this.cheerT = sec;
  }

  get walking() {
    return this.path.length > 0;
  }

  update(dt: number) {
    const p = this.pose;
    p.t += dt;
    let face: Facing = this.idleFace;
    if (this.path.length) {
      const tg = this.path[0];
      const dx = tg.x - this.x;
      const dy = tg.y - this.y;
      const d = Math.hypot(dx, dy);
      const step = this.speed * dt;
      if (d <= step) {
        this.x = tg.x;
        this.y = tg.y;
        this.path.shift();
        if (!this.path.length) {
          const cb = this.onArrive;
          this.onArrive = undefined;
          cb?.();
        }
      } else {
        this.x += (dx / d) * step;
        this.y += (dy / d) * step;
      }
      face = Math.abs(dx) > Math.abs(dy) * 1.2 ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
      p.walk += (1 - p.walk) * Math.min(1, dt * 12);
    } else {
      p.walk += (0 - p.walk) * Math.min(1, dt * 10);
    }
    if (p.walk > 0.04) {
      const before = Math.floor(p.phase / Math.PI);
      p.phase += dt * 11.5;
      if (Math.floor(p.phase / Math.PI) !== before) this.onStep?.(this);
    }
    if (face !== this.lastFace) {
      this.lastFace = face;
      this.turnT = 0.2;
    }
    p.face = face;
    if (this.turnT > 0) {
      this.turnT = Math.max(0, this.turnT - dt);
      p.squashX = 1 - 0.7 * Math.sin(Math.PI * (1 - this.turnT / 0.2));
    } else p.squashX = 1;
    if (this.cheerT > 0) {
      this.cheerT -= dt;
      p.hop = Math.abs(Math.sin(this.cheerT * 11)) * 11;
      p.mood = "happy";
      p.raiseL = p.raiseR = 1;
      if (this.cheerT <= 0) {
        p.hop = 0;
        p.mood = "idle";
        p.raiseL = p.raiseR = 0;
      }
    }
    // blink
    this.blinkAt -= dt;
    if (this.blinkAt <= 0) {
      this.blinkT = 0.14;
      this.blinkAt = 2 + Math.random() * 3.5;
    }
    if (this.blinkT > 0) {
      this.blinkT -= dt;
      p.blink = 1;
    } else p.blink = 0;
  }

  draw(ctx: CanvasRenderingContext2D) {
    if (this.hidden) return;
    drawCharacter(ctx, this.look, this.pose, this.x, this.y, this.scale);
  }
}

/* ------------------------------------------------------------ transactions */
type Stage = "call" | "toDesk" | "greet" | "select" | "print" | "stamp" | "handover" | "toVehicle" | "enter" | "start" | "drive" | "done";
const STAGES: Stage[] = ["call", "toDesk", "greet", "select", "print", "stamp", "handover", "toVehicle", "enter", "start", "drive", "done"];
const stageIdx = (s: Stage) => STAGES.indexOf(s);

interface VehState {
  shown: boolean;
  x: number;
  y: number;
  s: number;
  alpha: number;
  dropT: number; // -1 = not dropping, 0..1 progress
  shake: number;
  lights: boolean;
  speed: number;
  occupied: boolean;
  squash: number;
  left: boolean; // fully clear of the showroom platform
}

interface Tx {
  id: number;
  viewer: Viewer;
  actor: Actor;
  vehicle: VehicleDef;
  license: License;
  card: HTMLCanvasElement | null;
  stage: Stage;
  t: number;
  marks: Set<string>;
  veh: VehState;
  printer: Voice | null;
  engine: LoopHandle | null;
  spin: VehicleDef;
  spinTimer: number;
  spinCount: number;
  revealed: boolean;
  puffT: number;
  stamped: number; // time since stamp slam, -1 if not yet
  standPoint: Vec;
  cardFly: number; // 0..1 handover flight progress
  cheered: boolean;
  speech: string;
  roofBadge: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  kind: "smoke" | "confetti" | "spark";
  rot: number;
  vr: number;
}

export interface IssuedRecord {
  licenseNo: string;
  uniqueId: string;
  nickname: string;
  avatarUrl: string | null;
  vehicleId: string;
  vehicleName: string;
  category: string;
  licenseClass: string;
  issued: string;
  source: "live" | "demo" | "test";
  at: number;
}

export interface GameSnapshot {
  ready: boolean;
  playing: boolean;
  waiting: number;
  served: number;
  duplicates: number;
  activeName: string | null;
  activeStep: string;
  visible: number;
  fps: number;
}

const STEP_LABEL: Partial<Record<Stage, string>> = {
  call: "Called to the desk",
  toDesk: "Walking to the reception",
  greet: "Application",
  select: "Choosing a vehicle",
  print: "Printing license",
  stamp: "Stamping license",
  handover: "Handing over license",
  toVehicle: "Walking to the vehicle",
  enter: "Entering the vehicle",
  start: "Starting the engine",
  drive: "Driving away",
};

const DEMO_FIRST = ["Turbo", "Lucky", "Pixel", "Cosmic", "Fuzzy", "Neon", "Captain", "Sneaky", "Mighty", "Happy", "Crazy", "Sunny", "Rocket", "Jelly", "Ninja", "Disco"];
const DEMO_LAST = ["Tina", "Max", "Panda", "Fox", "Waffle", "Racer", "Bean", "Tiger", "Muffin", "Otter", "Comet", "Pickle", "Duck", "Moose", "Wolf", "Llama"];

export class Game {
  readonly avatars: AvatarStore;
  readonly queue = new QueueManager();
  assets: Assets | null = null;
  playing = false;
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement | null = null;
  private fg: HTMLCanvasElement | null = null;
  private raf = 0;
  private last = 0;
  private time = 0;
  private actors: Actor[] = [];
  private actorByKey = new Map<string, Actor>();
  private txs: Tx[] = [];
  private txId = 0;
  private examiner: Actor;
  private spawnCd = 0;
  private particles: Particle[] = [];
  private toasts: { viewer: Viewer; t: number }[] = [];
  private recent: string[] = [];
  private cardImgs = new Map<string, HTMLImageElement>();
  private fpsAcc = 0;
  private fpsN = 0;
  private fps = 60;
  private snapT = 0;
  private examSay = "";
  private examSayT = 0;
  private emptyBob = 0;
  private resizeObs: ResizeObserver | null = null;
  private demoCounter = 0;
  history: IssuedRecord[] = [];
  private listeners = new Set<(s: GameSnapshot) => void>();
  private historyListeners = new Set<() => void>();
  private disposed = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.avatars = new AvatarStore();
    this.examiner = new Actor(null, EXAMINER_LOOK, EXAMINER_POS.x, EXAMINER_POS.y);
    this.examiner.scale = 1.25;
    this.examiner.idleFace = "down";
    this.queue.subscribe(() => undefined);
  }

  /* ---------------------------------------------------------------- setup */
  async init() {
    this.assets = await loadAssets();
    const r = renderBackground(this.assets);
    this.bg = r.bg;
    this.fg = r.fg;
    this.resize();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.canvas.parentElement ?? this.canvas);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.emit();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs?.disconnect();
    for (const t of this.txs) {
      t.engine?.stop(0.1);
      t.printer?.stop(0.05);
    }
  }

  private resize() {
    const box = (this.canvas.parentElement ?? this.canvas).getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(2, Math.round(box.width * dpr));
    const h = Math.max(2, Math.round(box.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  subscribe(fn: (s: GameSnapshot) => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  subscribeHistory(fn: () => void) {
    this.historyListeners.add(fn);
    return () => {
      this.historyListeners.delete(fn);
    };
  }

  snapshot(): GameSnapshot {
    const cur = this.txs.find((t) => stageIdx(t.stage) < stageIdx("start")) ?? this.txs[this.txs.length - 1];
    return {
      ready: !!this.assets,
      playing: this.playing,
      waiting: this.queue.size,
      served: this.queue.served,
      duplicates: this.queue.duplicates,
      activeName: cur ? cur.viewer.nickname : null,
      activeStep: cur ? (STEP_LABEL[cur.stage] ?? "") : this.queue.size ? "Waiting for the next turn" : "Office is empty",
      visible: this.actors.length,
      fps: Math.round(this.fps),
    };
  }

  private emit() {
    const s = this.snapshot();
    this.listeners.forEach((f) => f(s));
  }

  begin() {
    this.playing = true;
    this.emit();
  }

  /* -------------------------------------------------------------- viewers */
  /** Entry point for ALL viewers (TikTok JOIN events and demo viewers). Returns false on duplicates. */
  addViewer(v: Viewer, silent = false): boolean {
    const ok = this.queue.add(v);
    if (!ok) return false;
    if (this.queue.size <= MAX_VISIBLE + 12) this.avatars.request(v, this.queue.size <= MAX_VISIBLE);
    if (!silent) {
      this.toasts.push({ viewer: v, t: 0 });
      if (this.toasts.length > 3) this.toasts.shift();
      audio.play("arrive", { vol: 0.55, gap: 250, max: 2 });
    }
    return true;
  }

  addDemoViewers(n: number) {
    let added = 0;
    for (let i = 0; i < n; i++) {
      const id = ++this.demoCounter;
      const nick = `${DEMO_FIRST[Math.floor(Math.random() * DEMO_FIRST.length)]} ${DEMO_LAST[Math.floor(Math.random() * DEMO_LAST.length)]}`;
      const uid = `demo_${nick.toLowerCase().replace(/\s+/g, "_")}_${id}`;
      const ok = this.addViewer({ key: uid, uniqueId: uid, nickname: nick, avatarUrl: `demo:${nick}`, source: "demo", seq: id }, n > 1);
      if (ok) added++;
    }
    return added;
  }

  clearViewers(source?: Viewer["source"]) {
    if (source) this.queue.clearSource(source);
    else this.queue.reset();
    // remove actors whose viewer vanished
    for (const [k, a] of [...this.actorByKey]) {
      if (!this.queue.has({ source: a.viewer!.source, key: a.viewer!.key }) || !this.queue.all().includes(a.viewer!)) {
        this.actors = this.actors.filter((x) => x !== a);
        this.actorByKey.delete(k);
      }
    }
    this.emit();
  }

  private keyOf(v: Viewer) {
    return `${v.source}:${v.key}`;
  }

  /* ----------------------------------------------------------- main loop */
  private frame = (now: number) => {
    if (this.disposed) return;
    const dt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;
    this.time += dt;
    this.fpsAcc += dt;
    this.fpsN++;
    if (this.fpsAcc >= 1) {
      this.fps = this.fpsN / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsN = 0;
    }
    try {
      this.update(dt);
      this.render();
    } catch (e) {
      console.error("frame error", e);
    }
    this.snapT += dt;
    if (this.snapT > 0.25) {
      this.snapT = 0;
      this.emit();
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private onStep = (a: Actor) => {
    const tx = this.txs.find((t) => t.actor === a);
    if (tx) audio.step(0.85, 150);
    else audio.step(0.22, 420);
  };

  private syncVisible(dt: number) {
    this.spawnCd -= dt;
    const want = this.queue.peek(MAX_VISIBLE);
    // keep the avatar pipeline ahead of the line
    const ahead = this.queue.peek(MAX_VISIBLE + 14);
    for (let i = want.length; i < ahead.length; i++) this.avatars.request(ahead[i]);
    // drop actors whose viewer is no longer in the visible window (taken / cleared)
    const wantKeys = new Set(want.map((v) => this.keyOf(v)));
    if (this.actors.some((a) => !wantKeys.has(this.keyOf(a.viewer!)))) {
      this.actors = this.actors.filter((a) => {
        const keep = wantKeys.has(this.keyOf(a.viewer!));
        if (!keep && this.actorByKey.get(this.keyOf(a.viewer!)) === a) this.actorByKey.delete(this.keyOf(a.viewer!));
        return keep;
      });
    }
    let shifted = false;
    for (let i = 0; i < want.length; i++) {
      const v = want[i];
      const k = this.keyOf(v);
      let a = this.actorByKey.get(k);
      if (!a) {
        if (this.spawnCd > 0) break; // keep arrival order, one at a time
        if (i > 0 && !this.actorByKey.has(this.keyOf(want[i - 1]))) break;
        a = new Actor(v, lookFor(v.uniqueId), SPAWN.x, SPAWN.y - 10 + (Math.random() * 20 - 10));
        a.onStep = this.onStep;
        a.speed = 135;
        this.actors.push(a);
        this.actorByKey.set(k, a);
        this.avatars.request(v, true);
        this.spawnCd = 0.28;
        a.slot = i;
        a.walkTo([SLOTS[i]]);
        continue;
      }
      if (a.slot !== i) {
        const wasSpawned = a.slot >= 0;
        a.slot = i;
        a.walkTo([SLOTS[i]]);
        if (wasSpawned) shifted = true;
      }
    }
    if (shifted) audio.play("queue_move", { vol: 0.5, gap: 900, max: 1 });
  }

  private paused = false;

  setPaused(p: boolean) {
    this.paused = p;
  }

  private platformFree(except: Tx) {
    return !this.txs.some((o) => o !== except && o.veh.shown && !o.veh.left);
  }

  private canStartNext() {
    if (!this.playing || this.paused || !this.queue.size) return false;
    const front = this.actorByKey.get(this.keyOf(this.queue.peek(1)[0]));
    if (!front || front.walking || Math.abs(front.x - SLOTS[0].x) > 4) return false;
    // desk must be free: every earlier customer has left the desk area
    return this.txs.every((t) => stageIdx(t.stage) >= stageIdx("toVehicle") && t.actor.x > DESK.x + 70);
  }

  private startTx() {
    const v = this.queue.takeNext();
    if (!v) return;
    if (v.source === "live" || v.source === "test") {
      fetch("/api/tiktok/serving", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: v.key }),
      }).catch(() => undefined);
    }
    const actor = this.actorByKey.get(this.keyOf(v))!;
    this.actorByKey.delete(this.keyOf(v));
    this.actors = this.actors.filter((a) => a !== actor);
    const isSupercar = Boolean(v.supercarId);
    const vehicle = isSupercar
      ? (SUPERCAR_BY_ID.get(v.supercarId!) ?? pickSupercar(this.recent))
      : pickVehicle(this.recent);
    this.recent.push(vehicle.id);
    if (this.recent.length > 4) this.recent.shift();
    if (isSupercar) {
      audio.play("supercar_reveal", { vol: 0.9, gap: 300 });
      this.toasts.push({ viewer: v, t: 0 });
    }
    const lic = generateLicense(v, vehicle);
    const tx: Tx = {
      id: ++this.txId,
      viewer: v,
      actor,
      vehicle,
      license: lic,
      card: null,
      stage: "call",
      t: 0,
      marks: new Set(),
      veh: { shown: false, x: PLATFORM.x, y: PLATFORM.y, s: 1, alpha: 1, dropT: -1, shake: 0, lights: false, speed: 0, occupied: false, squash: 0, left: false },
      printer: null,
      engine: null,
      spin: VEHICLES[Math.floor(Math.random() * VEHICLES.length)],
      spinTimer: 0,
      spinCount: 0,
      revealed: false,
      puffT: 0,
      stamped: -1,
      standPoint: { x: 0, y: 0 },
      cardFly: 0,
      cheered: false,
      speech: "",
      roofBadge: false,
    };
    actor.onStep = this.onStep;
    actor.speed = 125;
    actor.slot = -1;
    this.txs.push(tx);
  }

  private mark(tx: Tx, key: string, t: number): boolean {
    if (tx.t >= t && !tx.marks.has(key)) {
      tx.marks.add(key);
      return true;
    }
    return false;
  }

  private go(tx: Tx, s: Stage) {
    tx.stage = s;
    tx.t = 0;
    tx.marks.clear();
  }

  private say(text: string, sec = 1.8) {
    this.examSay = text;
    this.examSayT = sec;
  }

  private vehImg(def: VehicleDef) {
    return this.assets?.vehicles.get(def.id) ?? null;
  }

  private vehSize(def: VehicleDef) {
    const img = this.vehImg(def);
    const ar = img && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0.5;
    return { w: def.len * ar, h: def.len };
  }

  private puff(x: number, y: number, n: number, color = "rgba(235,235,240,0.9)") {
    for (let i = 0; i < n; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 8,
        y,
        vx: (Math.random() - 0.5) * 30,
        vy: -(10 + Math.random() * 30),
        life: 0,
        max: 0.5 + Math.random() * 0.5,
        size: 4 + Math.random() * 5,
        color,
        kind: "smoke",
        rot: 0,
        vr: 0,
      });
    }
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  private confetti(x: number, y: number, n: number) {
    const cols = ["#ff4d6d", "#ffd23c", "#3ddc97", "#4cc9f0", "#b388ff", "#ff9f1c"];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 120 + Math.random() * 260;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 140,
        life: 0,
        max: 1.2 + Math.random() * 0.9,
        size: 4 + Math.random() * 4,
        color: cols[i % cols.length],
        kind: "confetti",
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 16,
      });
    }
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  /* ------------------------------------------------------------ update */
  private update(dt: number) {
    if (!this.assets) return;
    this.syncVisible(dt);
    for (const a of this.actors) a.update(dt);
    this.updateExaminer(dt);
    if (this.canStartNext()) this.startTx();
    for (const tx of this.txs) {
      tx.actor.update(dt);
      this.updateTx(tx, dt);
    }
    this.txs = this.txs.filter((t) => t.stage !== "done");
    // particles
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === "confetti") {
        p.vy += 520 * dt;
        p.vx *= 0.99;
        p.rot += p.vr * dt;
      } else if (p.kind === "smoke") p.size += dt * 9;
    }
    this.particles = this.particles.filter((p) => p.life < p.max);
    for (const t of this.toasts) t.t += dt;
    this.toasts = this.toasts.filter((t) => t.t < 4);
    if (this.examSayT > 0) this.examSayT -= dt;
  }

  private updateExaminer(dt: number) {
    const e = this.examiner;
    e.update(dt);
    const busy = this.txs.some((t) => stageIdx(t.stage) >= stageIdx("greet") && stageIdx(t.stage) <= stageIdx("handover"));
    e.pose.mood = this.examSayT > 0 ? "talk" : "idle";
    if (this.examSayT <= 0 && !busy) {
      this.emptyBob += dt;
      if (!this.queue.size && !this.txs.length && this.playing && this.emptyBob > 6) {
        this.say("Waiting for visitors…", 3);
        this.emptyBob = 0;
      }
    }
    // arm animation is driven by transactions (stamping); decay otherwise
    if (!this.txs.some((t) => t.stage === "stamp")) e.pose.raiseR += (0 - e.pose.raiseR) * Math.min(1, dt * 8);
  }

  private updateTx(tx: Tx, dt: number) {
    tx.t += dt;
    const a = tx.actor;
    const def = tx.vehicle;
    const veh = tx.veh;
    switch (tx.stage) {
      case "call": {
        if (this.mark(tx, "bell", 0)) {
          audio.play("desk_bell", { vol: 0.9, max: 1, gap: 500 });
          this.say("Next, please!", 1.2);
          a.pose.mood = "happy";
          a.cheer(0.5);
          this.avatars.request(tx.viewer, true);
        }
        if (tx.t > 0.55) {
          a.walkTo([{ x: DESK.x, y: DESK.y }]);
          this.go(tx, "toDesk");
        }
        break;
      }
      case "toDesk": {
        if (!a.walking) {
          a.idleFace = "up";
          this.go(tx, "greet");
        }
        break;
      }
      case "greet": {
        if (this.mark(tx, "welcome", 0)) {
          this.say(`Welcome, ${tx.viewer.nickname}!`, 1.6);
          audio.play("paper_flip", { vol: 0.8, max: 1 });
        }
        if (this.mark(tx, "type", 0.9)) audio.play("click", { vol: 0.6, max: 1 });
        if (tx.t > 1.6) this.go(tx, "select");
        break;
      }
      case "select": {
        // slot-machine spin through the vehicle collection, then reveal the assigned vehicle
        const spinEnd = 1.5;
        if (tx.t < spinEnd) {
          tx.spinTimer -= dt;
          if (tx.spinTimer <= 0) {
            tx.spinCount++;
            let n = tx.spin;
            while (n === tx.spin) n = VEHICLES[Math.floor(Math.random() * VEHICLES.length)];
            tx.spin = n;
            tx.spinTimer = 0.07 + (tx.t / spinEnd) ** 2 * 0.22;
            audio.play("click", { vol: 0.5, rate: 1.1 + (tx.t / spinEnd) * 0.5, gap: 55, max: 3 });
          }
          if (tx.t > 0.1) this.say("Let's pick your ride…", 0.6);
        } else if (!tx.revealed) {
          tx.revealed = true;
          tx.spin = def; // the spin always lands on the vehicle that was assigned
          audio.play("select", { vol: 1, max: 1 });
          this.say(`A ${def.name}! ${CATEGORY_LABEL[def.category]}`, 2.0);
          a.cheer(0.8);
          this.confetti(PLATFORM.x - 150, 600, 18);
        }
        if (tx.revealed && !veh.shown && tx.t > 2.3 && this.platformFree(tx)) {
          veh.shown = true;
          veh.dropT = 0;
          audio.play("vehicle_pop", { vol: 0.9, max: 1 });
        }
        if (!veh.shown && tx.revealed && tx.t > 2.3) tx.t = 2.3; // wait for the platform
        if (veh.shown && veh.dropT >= 0) {
          const before = veh.dropT;
          veh.dropT = Math.min(1, veh.dropT + dt / 0.9);
          if (before < 0.55 && veh.dropT >= 0.55) {
            audio.play("stamp2", { vol: 0.7, max: 1, rate: 0.8 });
            this.puff(PLATFORM.x, PLATFORM.y + 30, 8);
            for (let i = 0; i < 12; i++) this.particles.push({ x: PLATFORM.x, y: PLATFORM.y, vx: (Math.random() - 0.5) * 160, vy: -Math.random() * 120, life: 0, max: 0.6, size: 3, color: "#ffe066", kind: "spark", rot: 0, vr: 0 });
          }
          if (veh.dropT >= 1) {
            veh.dropT = -1;
            this.go(tx, "print");
          }
        }
        break;
      }
      case "print": {
        if (this.mark(tx, "print", 0)) {
          this.say("Printing your license…", 2.2);
          tx.card = renderLicenseCard(tx.license, tx.viewer, this.avatars, this.vehImg(def));
          tx.printer = audio.play("printer", { vol: 0.9, rate: 1.25, max: 1, gap: 200 });
        }
        if (tx.t > 2.5) {
          tx.printer?.stop(0.08);
          tx.printer = null;
          this.go(tx, "stamp");
        }
        break;
      }
      case "stamp": {
        if (this.mark(tx, "rerender", 0)) tx.card = renderLicenseCard(tx.license, tx.viewer, this.avatars, this.vehImg(def));
        const e = this.examiner;
        // arm winds up (0.35 → 0.85) then slams the stamp down
        if (tx.t < 0.85) e.pose.raiseR = clamp((tx.t - 0.35) / 0.5, 0, 1);
        else e.pose.raiseR = Math.max(0, 1 - (tx.t - 0.85) / 0.2);
        if (this.mark(tx, "slam", 0.85)) {
          tx.stamped = 0;
          audio.play("stamp", { vol: 1, max: 1 });
          audio.play("approve", { vol: 0.9, max: 1 });
          this.say("APPROVED!", 1.2);
          this.confetti(W / 2, 590, 70);
        }
        if (tx.stamped >= 0) tx.stamped += dt;
        if (tx.t > 1.9) {
          this.go(tx, "handover");
          // the license is now officially issued → persist + history
          this.recordLicense(tx);
        }
        break;
      }
      case "handover": {
        if (this.mark(tx, "slide", 0)) {
          audio.play("paper_slide", { vol: 0.9, max: 1 });
          this.say("Drive safe!", 1.6);
        }
        tx.cardFly = clamp(tx.t / 0.8, 0, 1);
        if (this.mark(tx, "grab", 0.8)) {
          audio.play("cloth2", { vol: 0.7, max: 1 });
          a.cheer(1.0);
          a.pose.holdCard = true;
          tx.cheered = true;
        }
        if (tx.t > 1.5) {
          // walk to the assigned vehicle (stand beside its door)
          const sz = this.vehSize(def);
          tx.standPoint = { x: Math.max(PLATFORM.x - sz.w / 2 - 18, 424), y: PLATFORM.y + 6 };
          a.idleFace = "right";
          a.walkTo([{ x: DESK.x + 40, y: DESK.y }, tx.standPoint]);
          this.go(tx, "toVehicle");
        }
        break;
      }
      case "toVehicle": {
        if (!a.walking) {
          a.idleFace = "right";
          this.go(tx, "enter");
        }
        break;
      }
      case "enter": {
        const sz = this.vehSize(def);
        if (this.mark(tx, "door", 0)) audio.play("car_door_open", { vol: 0.9, max: 1 });
        const k = clamp((tx.t - 0.2) / 0.6, 0, 1);
        if (k > 0 && !tx.roofBadge) {
          a.x = lerp(tx.standPoint.x, PLATFORM.x, easeInOutCubic(k));
          a.y = lerp(tx.standPoint.y, PLATFORM.y + 2, easeInOutCubic(k)) - Math.sin(k * Math.PI) * 4;
          a.pose.hop = Math.sin(k * Math.PI) * 26;
          a.scale = lerp(1, 0.25, k);
          a.pose.holdCard = false;
        }
        if (this.mark(tx, "in", 0.8)) {
          a.hidden = true;
          tx.roofBadge = true;
          veh.occupied = true;
          veh.squash = 1;
          audio.play("car_door_close", { vol: 1, max: 1 });
          this.puff(PLATFORM.x - sz.w / 2, PLATFORM.y, 3);
        }
        veh.squash = Math.max(0, veh.squash - dt * 4);
        if (tx.t > 1.1) this.go(tx, "start");
        break;
      }
      case "start": {
        const eng = def.engine;
        if (this.mark(tx, "crank", 0)) {
          audio.play("car_engine_start_up", { vol: eng.vol, rate: 0.85 * Math.sqrt(eng.rate) + 0.15, max: 2, gap: 100 });
        }
        veh.shake = tx.t < 1.6 ? 1.1 + Math.sin(tx.t * 9) * 0.4 : 0.5;
        if (this.mark(tx, "lights", 0.55)) veh.lights = true;
        tx.puffT -= dt;
        if (tx.puffT <= 0) {
          tx.puffT = 0.11;
          const sz = this.vehSize(def);
          this.puff(veh.x + (Math.random() - 0.5) * sz.w * 0.5, veh.y - sz.h / 2 + 2, 1);
        }
        if (tx.t > 1.9) this.go(tx, "drive");
        break;
      }
      case "drive": {
        const eng = def.engine;
        const fast = def.category === "sports" || def.category === "supercar" || def.category === "motorcycle";
        if (this.mark(tx, "go", 0)) {
          tx.engine = audio.loop(eng.loop, { vol: eng.vol, rate: eng.rate, fadeIn: 0.12 });
          if (eng.accel) audio.play(eng.accel, { vol: 0.5, rate: 0.9 + eng.rate * 0.1, max: 1 });
          veh.shake = 0.4;
        }
        if (eng.horn && this.mark(tx, "horn", 0.25)) audio.play("car_horn", { vol: 0.65, max: 1, rate: eng.rate < 0.7 ? 0.8 : 1 });
        const acc = fast ? 520 : def.category === "bus" || def.category === "tractor" || def.category === "delivery" ? 170 : 300;
        veh.speed += acc * dt;
        veh.y += veh.speed * dt;
        veh.shake = Math.max(0, veh.shake - dt);
        const sz = this.vehSize(def);
        if (veh.y - sz.h / 2 > PLATFORM.y + PLATFORM.h / 2) veh.left = true;
        tx.puffT -= dt;
        if (tx.puffT <= 0 && veh.y < H) {
          tx.puffT = 0.08;
          this.puff(veh.x, veh.y - sz.h / 2, 1);
        }
        const fade = 1 - clamp((veh.y - 560) / 520, 0, 1);
        tx.engine?.setRate(eng.rate * (1 + clamp(veh.speed / 700, 0, 0.9)), 0.1);
        tx.engine?.setVol(eng.vol * fade, 0.1);
        if (veh.y - sz.h / 2 > H + 40) {
          tx.engine?.stop(0.2);
          tx.engine = null;
          this.go(tx, "done");
        }
        break;
      }
    }
    // keep platform vehicle in place before drive
    if (tx.stage !== "drive" && tx.stage !== "done") {
      veh.x = PLATFORM.x;
      veh.y = PLATFORM.y;
    } else if (tx.stage === "drive") veh.x = PLATFORM.x;
  }

  private recordLicense(tx: Tx) {
    const l = tx.license;
    const rec: IssuedRecord = {
      licenseNo: l.licenseNo,
      uniqueId: tx.viewer.uniqueId,
      nickname: tx.viewer.nickname,
      avatarUrl: tx.viewer.avatarUrl,
      vehicleId: tx.vehicle.id,
      vehicleName: tx.vehicle.name,
      category: tx.vehicle.category,
      licenseClass: l.licenseClass,
      issued: l.issued,
      source: tx.viewer.source,
      at: Date.now(),
    };
    this.history.unshift(rec);
    if (this.history.length > 60) this.history.pop();
    this.historyListeners.forEach((f) => f());
    fetch("/api/licenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...rec, viewerKey: tx.viewer.key, avatarUrl: tx.viewer.source === "live" ? tx.viewer.avatarUrl : null }),
    }).catch(() => undefined);
  }

  /* ------------------------------------------------------------ render */
  private render() {
    const ctx = this.ctx;
    const sx = this.canvas.width / W;
    const sy = this.canvas.height / H;
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    ctx.fillStyle = "#1b1226";
    ctx.fillRect(0, 0, W, H);
    if (!this.assets || !this.bg || !this.fg) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.bg, 0, 0, W, H);
    drawClock(ctx, new Date());
    this.drawNowServing(ctx);

    // vehicles (ground level)
    for (const tx of this.txs) if (tx.veh.shown) this.drawVehicle(ctx, tx);

    // examiner behind counter, then counter in front of him
    this.examiner.draw(ctx);
    ctx.drawImage(this.fg, 0, 0, W, H);
    this.drawCounterItems(ctx);

    // characters sorted by y
    const list: Actor[] = [...this.actors, ...this.txs.map((t) => t.actor)].filter((a) => !a.hidden);
    list.sort((a, b) => a.y - b.y);
    for (const a of list) a.draw(ctx);
    for (const a of list) this.drawTags(ctx, a);

    // held license + particles
    for (const tx of this.txs) {
      if (tx.actor.pose.holdCard && !tx.actor.hidden && tx.card) {
        const s = 0.13;
        ctx.save();
        ctx.translate(tx.actor.x + 20, tx.actor.y - 50 - tx.actor.pose.hop);
        ctx.rotate(0.25);
        ctx.drawImage(tx.card, (-CARD_W * s) / 2, (-CARD_H * s) / 2, CARD_W * s, CARD_H * s);
        ctx.restore();
      }
    }
    this.drawParticles(ctx);
    this.drawExaminerBubble(ctx);
    this.drawQueueBadge(ctx);
    this.drawToasts(ctx);
    this.drawOverlays(ctx);
    this.drawEmpty(ctx);
  }

  private drawNowServing(ctx: CanvasRenderingContext2D) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `12px ${FONT}`;
    ctx.fillStyle = "#6be39a";
    ctx.fillText("NOW SERVING", 206, 125);
    const n = this.queue.served + (this.txs.some((t) => stageIdx(t.stage) < stageIdx("toVehicle")) ? 0 : 0);
    const active = this.txs.find((t) => stageIdx(t.stage) < stageIdx("start"));
    ctx.font = `26px ${FONT}`;
    ctx.fillStyle = active ? "#ffb02e" : "#7a6a3a";
    ctx.fillText(active ? `#${String(n).padStart(4, "0")}` : "----", 206, 147);
  }

  private drawCounterItems(ctx: CanvasRenderingContext2D) {
    const tx = this.txs.find((t) => ["select", "print", "stamp"].includes(t.stage));
    // monitor screen
    ctx.save();
    rr(ctx, 118, 246, 38, 26, 3);
    ctx.clip();
    ctx.fillStyle = "#0d2a4a";
    ctx.fillRect(118, 246, 38, 26);
    if (tx && tx.stage === "select" && !tx.veh.shown) {
      const img = this.vehImg(tx.spin);
      if (img && img.naturalWidth) {
        const h = 22;
        const w = (img.naturalWidth / img.naturalHeight) * h;
        ctx.drawImage(img, 137 - w / 2, 248, w, h);
      }
    } else if (tx) {
      const img = this.vehImg(tx.vehicle);
      if (img && img.naturalWidth) {
        const h = 22;
        const w = (img.naturalWidth / img.naturalHeight) * h;
        ctx.drawImage(img, 137 - w / 2, 248, w, h);
      }
    } else {
      ctx.fillStyle = "#3ddc97";
      ctx.font = `9px ${FONT}`;
      ctx.textAlign = "center";
      ctx.fillText("READY", 137, 262);
      ctx.fillRect(122, 252, 14 + Math.sin(this.time * 2) * 6, 2);
    }
    ctx.restore();
    // printer paper
    const pr = this.txs.find((t) => t.stage === "print");
    if (pr) {
      const k = clamp(pr.t / 2.3, 0, 1);
      const len = 6 + 26 * k;
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = "#1b1226";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.rect(257, 290, 40, len);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#c9d6ee";
      for (let i = 0; i < Math.floor(len / 7); i++) ctx.fillRect(261, 295 + i * 7, 32 - (i % 2) * 8, 2);
      // little shake while printing
    }
    const st = this.txs.find((t) => t.stage === "stamp");
    if (st && st.stamped < 0.25) {
      // the stamp tool in the examiner's raised hand lands on the pad
      const e = this.examiner.pose.raiseR;
      ctx.save();
      ctx.translate(218, 270 - e * 22 - (st.stamped >= 0 ? 0 : 0));
      ctx.fillStyle = "#6b3f1d";
      ctx.strokeStyle = "#1b1226";
      ctx.lineWidth = 2.5;
      rr(ctx, -7, -9, 14, 10, 3);
      ctx.fill();
      ctx.stroke();
      rr(ctx, -11, 1, 22, 6, 2);
      ctx.fillStyle = "#c62828";
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawVehicle(ctx: CanvasRenderingContext2D, tx: Tx) {
    const def = tx.vehicle;
    const v = tx.veh;
    const img = this.vehImg(def);
    if (!img || !img.naturalWidth) return;
    const sz = this.vehSize(def);
    let x = v.x;
    let y = v.y;
    let s = 1;
    let alpha = 1;
    let lift = 0;
    if (v.dropT >= 0) {
      const e = easeOutBounce(v.dropT);
      lift = (1 - e) * 190;
      s = 1 + (1 - e) * 0.35;
      alpha = clamp(v.dropT * 5, 0, 1);
    }
    if (v.shake) {
      x += Math.sin(this.time * 70) * v.shake;
      y += Math.cos(this.time * 83) * v.shake * 0.6;
    }
    const sq = 1 + v.squash * 0.06 * Math.sin(v.squash * 6);
    ctx.save();
    ctx.globalAlpha = alpha;
    // shadow
    ctx.fillStyle = "rgba(20,10,30,0.32)";
    ctx.beginPath();
    ctx.ellipse(x + 4, y + 6, (sz.w / 2 + 4) * (1 + lift / 400), (sz.h / 2) * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.translate(x, y - lift);
    ctx.scale(s * sq, s / sq);
    // headlights (front faces down the screen)
    if (v.lights) {
      const g = ctx.createLinearGradient(0, sz.h / 2, 0, sz.h / 2 + 70);
      g.addColorStop(0, "rgba(255,244,170,0.55)");
      g.addColorStop(1, "rgba(255,244,170,0)");
      ctx.fillStyle = g;
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(sx * sz.w * 0.28 - 5, sz.h / 2 - 4);
        ctx.lineTo(sx * sz.w * 0.28 + 5, sz.h / 2 - 4);
        ctx.lineTo(sx * sz.w * 0.5 + 14, sz.h / 2 + 70);
        ctx.lineTo(sx * sz.w * 0.1 - 14, sz.h / 2 + 70);
        ctx.fill();
      }
    }
    if (def.turn) ctx.rotate(Math.PI);
    ctx.drawImage(img, -sz.w / 2, -sz.h / 2, sz.w, sz.h);
    ctx.restore();
    // passenger badge (the viewer sits inside THIS vehicle)
    if (tx.roofBadge) {
      ctx.save();
      ctx.translate(x, y - Math.abs(Math.sin(this.time * 8)) * (v.speed > 0 ? 0 : 0.8));
      this.avatars.drawCircle(ctx, tx.viewer, 0, 0, 13);
      ctx.restore();
    }
  }

  private drawTags(ctx: CanvasRenderingContext2D, a: Actor) {
    const v = a.viewer;
    if (!v) return;
    const bob = Math.sin(a.pose.t * 3) * 1.5;
    const top = a.y - 62 * a.scale - a.pose.hop;
    // avatar bubble above the head
    this.avatars.drawCircle(ctx, v, a.x, top - 22 + bob, 15);
    // priority / supercar badge above the avatar bubble
    const badge = v.supercarId
      ? { text: "SUPERCAR", bg: "#ff477e", fg: "#fff" }
      : v.tier === 0
        ? { text: "GIFT VIP", bg: "#ffd23c", fg: "#1b1226" }
        : v.tier === 1
          ? { text: "LIKE", bg: "#4cc9f0", fg: "#1b1226" }
          : null;
    if (badge) {
      ctx.save();
      ctx.font = `10px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const bw = ctx.measureText(badge.text).width + 10;
      const bx = a.x - bw / 2;
      const by = top - 50 + bob;
      rr(ctx, bx, by, bw, 14, 7);
      ctx.fillStyle = badge.bg;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = "#1b1226";
      ctx.stroke();
      ctx.fillStyle = badge.fg;
      ctx.fillText(badge.text, a.x, by + 7.5);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.moveTo(a.x - 5, top - 5 + bob);
    ctx.lineTo(a.x + 5, top - 5 + bob);
    ctx.lineTo(a.x, top + 1 + bob);
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#1b1226";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fill();
    // name tag + queue position under the feet
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const label = fitText(ctx, v.nickname, 52);
    const tw = ctx.measureText(label).width;
    const pos = a.slot >= 0 ? `#${a.slot + 1}` : "";
    const pw = pos ? ctx.measureText(pos).width + 10 : 0;
    const total = tw + 14 + pw;
    const x0 = a.x - total / 2;
    const y0 = a.y + 8;
    rr(ctx, x0, y0, total, 18, 9);
    ctx.fillStyle = "rgba(27,18,38,0.92)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    if (pos) {
      rr(ctx, x0 + 2, y0 + 2, pw, 14, 7);
      ctx.fillStyle = a.slot === 0 ? "#ffd23c" : "#4cc9f0";
      ctx.fill();
      ctx.fillStyle = "#1b1226";
      ctx.fillText(pos, x0 + 2 + pw / 2, y0 + 10);
    }
    ctx.fillStyle = "#fff";
    ctx.fillText(label, x0 + pw + 7 + tw / 2, y0 + 10);
  }

  private bubble(ctx: CanvasRenderingContext2D, text: string, x: number, tipY: number, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `16px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const t = fitText(ctx, text, 250);
    const w = ctx.measureText(t).width + 26;
    const h = 30;
    const bx = clamp(x - w / 2, 6, W - w - 6);
    const by = tipY - h - 10;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "#1b1226";
    ctx.fillStyle = "#fff";
    rr(ctx, bx, by, w, h, 15);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 7, by + h - 1);
    ctx.lineTo(x, tipY);
    ctx.lineTo(x + 7, by + h - 1);
    ctx.fillStyle = "#fff";
    ctx.stroke();
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillRect(x - 6, by + h - 3, 12, 4);
    ctx.fillStyle = "#1b1226";
    ctx.fillText(t, bx + w / 2, by + h / 2 + 1);
    ctx.restore();
  }

  private drawExaminerBubble(ctx: CanvasRenderingContext2D) {
    if (this.examSayT > 0 && this.examSay) {
      const a = clamp(this.examSayT / 0.25, 0, 1);
      this.bubble(ctx, this.examSay, EXAMINER_POS.x + 56, 214, a);
    }
  }

  private drawQueueBadge(ctx: CanvasRenderingContext2D) {
    const extra = this.queue.size - MAX_VISIBLE;
    if (extra <= 0) return;
    ctx.font = `16px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const t = `+${extra} more waiting`;
    const w = ctx.measureText(t).width + 28;
    rr(ctx, 200 - w / 2, 868, w, 26, 13);
    ctx.fillStyle = "#e4572e";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#1b1226";
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillText(t, 200, 882);
  }

  private drawToasts(ctx: CanvasRenderingContext2D) {
    let i = 0;
    for (const t of this.toasts) {
      const k = clamp(t.t / 0.3, 0, 1);
      const out = clamp((4 - t.t) / 0.5, 0, 1);
      const x = lerp(-180, 8, easeOutCubic(k));
      const y = 214 + i * 30;
      ctx.save();
      ctx.globalAlpha = out;
      ctx.font = `13px ${FONT}`;
      const txt = `${fitText(ctx, t.viewer.nickname, 110)} joined!`;
      const w = ctx.measureText(txt).width + 44;
      rr(ctx, x, y, w, 26, 13);
      ctx.fillStyle = "rgba(27,18,38,0.9)";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffd23c";
      ctx.stroke();
      this.avatars.drawCircle(ctx, t.viewer, x + 14, y + 13, 9);
      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, x + 30, y + 14);
      ctx.restore();
      i++;
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D) {
    for (const p of this.particles) {
      const k = p.life / p.max;
      ctx.save();
      ctx.globalAlpha = clamp(1 - k, 0, 1) * (p.kind === "smoke" ? 0.8 : 1);
      if (p.kind === "smoke") {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === "spark") {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 - k) + 1, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      }
      ctx.restore();
    }
  }

  private panel(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, scale: number, alpha: number, fill = "#fffbe8") {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    rr(ctx, -w / 2 + 5, -h / 2 + 7, w, h, 22);
    ctx.fillStyle = "rgba(20,10,30,0.35)";
    ctx.fill();
    rr(ctx, -w / 2, -h / 2, w, h, 22);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#1b1226";
    ctx.lineJoin = "round";
    ctx.stroke();
    return () => ctx.restore();
  }

  private drawOverlays(ctx: CanvasRenderingContext2D) {
    for (const tx of this.txs) {
      const s = tx.stage;
      const cy = 600;
      // ---- application card (real profile picture + username)
      if (s === "greet" || (s === "select" && !tx.veh.shown)) {
        const k = s === "greet" ? easeOutBack(tx.t / 0.45) : 1;
        const out = s === "select" ? 1 - clamp((tx.t - 2.0) / 0.3, 0, 1) : 1;
        if (out > 0) {
          const end = this.panel(ctx, W / 2, cy - 4, 400, 112, k, out);
          rr(ctx, -200, -56, 400, 26, 0);
          ctx.fillStyle = "#1f56c4";
          ctx.save();
          rr(ctx, -200, -56, 400, 112, 22);
          ctx.clip();
          ctx.fillRect(-200, -56, 400, 28);
          ctx.restore();
          ctx.font = `15px ${FONT}`;
          ctx.fillStyle = "#fff";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("DRIVING LICENSE APPLICATION", 0, -42);
          this.avatars.drawCircle(ctx, tx.viewer, -140, 8, 36);
          ctx.textAlign = "left";
          ctx.font = `28px ${FONT}`;
          ctx.fillStyle = "#1b1226";
          ctx.fillText(fitText(ctx, tx.viewer.nickname, 220), -92, -2);
          ctx.font = `17px ${FONT}`;
          ctx.fillStyle = "#6a5a3a";
          ctx.fillText(fitText(ctx, "@" + tx.viewer.uniqueId, 220), -92, 24);
          ctx.font = `13px ${FONT}`;
          ctx.fillStyle = tx.viewer.source === "demo" ? "#c62828" : "#1f9d55";
          ctx.fillText(tx.viewer.source === "demo" ? "DEMO APPLICANT" : "● LIVE VIEWER", -92, 44);
          end();
        }
      }
      // ---- random vehicle machine
      if (s === "select" && tx.t > 0.5 && tx.t < 2.9) {
        const inK = easeOutBack((tx.t - 0.5) / 0.35);
        const outK = tx.veh.shown ? 1 - clamp(tx.veh.dropT * 2.2 + (tx.veh.dropT < 0 ? 1 : 0), 0, 1) : 1;
        if (outK > 0.02) {
          const end = this.panel(ctx, W / 2, cy + 8, 330, 190, inK * (0.8 + outK * 0.2), outK, tx.revealed ? "#fff3b0" : "#e6f4ff");
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.font = `19px ${FONT}`;
          ctx.fillStyle = "#1b1226";
          ctx.fillText(tx.revealed ? "YOUR VEHICLE!" : "PICKING A RANDOM VEHICLE…", 0, -74);
          const img = this.vehImg(tx.spin);
          if (img && img.naturalWidth) {
            const h = Math.min(104, tx.spin.len * 0.9);
            const w = (img.naturalWidth / img.naturalHeight) * h;
            ctx.save();
            const wob = tx.revealed ? Math.sin(tx.t * 9) * 0.06 : 0;
            ctx.translate(0, -12);
            // top-down vehicles are shown side-on (nose to the right); the front-view tractor stays upright
            ctx.rotate(wob + (tx.spin.turn ? Math.PI / 2 : 0));
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            ctx.restore();
          }
          ctx.font = `22px ${FONT}`;
          ctx.fillStyle = tx.revealed ? "#c62828" : "#47516b";
          ctx.fillText(tx.spin.name, 0, 56);
          ctx.font = `14px ${FONT}`;
          ctx.fillStyle = "#47516b";
          ctx.fillText(CATEGORY_LABEL[tx.spin.category].toUpperCase(), 0, 78);
          end();
        }
      }
      // ---- big license card: print → stamp → handover
      if ((s === "print" && tx.t > 0.6) || s === "stamp" || (s === "handover" && tx.cardFly < 1)) {
        if (!tx.card) continue;
        let sc = 0.86;
        let x = W / 2;
        let y = cy + 6;
        let alpha = 1;
        let rot = 0;
        if (s === "print") {
          const k = clamp((tx.t - 0.6) / 1.9, 0, 1);
          // emerges from the printer at the counter and slides down into view
          x = lerp(277, W / 2, easeInOutCubic(k));
          y = lerp(300, cy + 6, easeInOutCubic(k));
          sc = lerp(0.1, 0.86, easeOutCubic(k));
          rot = (1 - k) * -0.2;
        } else if (s === "handover") {
          const k = easeInOutCubic(tx.cardFly);
          x = lerp(W / 2, tx.actor.x + 20, k);
          y = lerp(cy + 6, tx.actor.y - 50, k);
          sc = lerp(0.86, 0.13, k);
          rot = k * 0.25;
        }
        ctx.save();
        if (s === "stamp" || s === "print") {
          ctx.fillStyle = `rgba(20,10,30,${s === "stamp" ? 0.4 : 0.4 * clamp((tx.t - 1) / 1, 0, 1)})`;
          ctx.fillRect(0, 0, W, H);
        }
        ctx.globalAlpha = alpha;
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.scale(sc, sc);
        ctx.shadowColor = "rgba(0,0,0,0.45)";
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 10;
        ctx.drawImage(tx.card, -CARD_W / 2, -CARD_H / 2, CARD_W, CARD_H);
        ctx.shadowColor = "transparent";
        // APPROVED stamp
        if (tx.stamped >= 0 || s === "handover") {
          const t = s === "handover" ? 1 : tx.stamped;
          const slam = s === "handover" ? 1 : easeOutCubic(t / 0.14);
          const stScale = 1 + (1 - slam) * 1.8;
          ctx.save();
          ctx.translate(92, 52);
          ctx.rotate(-0.22);
          ctx.scale(stScale, stScale);
          ctx.globalAlpha = clamp(t / 0.06, 0, 1) * 0.95;
          ctx.lineWidth = 7;
          ctx.strokeStyle = "#d62828";
          rr(ctx, -112, -34, 224, 68, 12);
          ctx.stroke();
          ctx.lineWidth = 3;
          rr(ctx, -104, -26, 208, 52, 8);
          ctx.stroke();
          ctx.font = `46px ${FONT}`;
          ctx.fillStyle = "#d62828";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("APPROVED", 0, 3);
          ctx.restore();
          // impact shake ring
          if (s === "stamp" && t < 0.3) {
            ctx.save();
            ctx.translate(92, 52);
            ctx.globalAlpha = 1 - t / 0.3;
            ctx.strokeStyle = "#fff";
            ctx.lineWidth = 6;
            ctx.beginPath();
            ctx.arc(0, 0, 30 + t * 380, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }
        ctx.restore();
      }
    }
  }

  private drawEmpty(ctx: CanvasRenderingContext2D) {
    if (this.queue.size || this.txs.length) return;
    const y = 620 + Math.sin(this.time * 2) * 4;
    ctx.save();
    ctx.font = `20px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const t = "Waiting for viewers to join the LIVE…";
    const w = ctx.measureText(t).width + 40;
    rr(ctx, W / 2 - w / 2 - 36, y - 22, w, 44, 22);
    ctx.fillStyle = "rgba(27,18,38,0.88)";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#ffd23c";
    ctx.stroke();
    strokeText(ctx, t, W / 2 - 36, y + 1, "#fff", "#1b1226", 1);
    ctx.restore();
  }
}
