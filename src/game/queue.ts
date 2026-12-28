/**
 * Queue management. The whole waiting line (300+ viewers) lives here as plain data; the renderer
 * only ever shows the first ~16. Ordering is a FAIR PRIORITY order:
 *
 *   1. the viewer currently being served is never in this list (the engine removes them)
 *   2. qualified gifters (tier 0) – earliest qualification first
 *   3. qualified likers  (tier 1) – earliest qualification first
 *   4. regular viewers   (tier 2) – strict FIFO by arrival
 *
 * A viewer can never appear twice (dedupe by source:key) and a repeated gift/like never moves the
 * same person again (their `qualifiedAt` is only set when their tier actually improves).
 *
 * The server is authoritative: `replace()` rebuilds the whole line from a snapshot so the browser
 * and the server always agree after a reconnect or a reset.
 */
import type { Viewer } from "./avatars";

type Listener = () => void;

const tierOf = (v: Viewer): number => v.tier ?? 2;
const qualOf = (v: Viewer): number => v.qualifiedAt ?? v.seq ?? 0;

export class QueueManager {
  private line: Viewer[] = [];
  private known = new Set<string>();
  served = 0;
  duplicates = 0;
  private listeners = new Set<Listener>();
  version = 0;

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify() {
    this.version++;
    this.listeners.forEach((f) => f());
  }

  get size() {
    return this.line.length;
  }

  private id(v: { source: string; key: string }): string {
    return `${v.source}:${v.key}`;
  }

  has(v: { source: string; key: string }) {
    return this.known.has(`${v.source}:${v.key}`);
  }

  getByKey(key: string, source?: string) {
    return this.line.find((v) => v.key === key && (!source || v.source === source));
  }

  /** Returns false for duplicates. */
  add(v: Viewer): boolean {
    const id = this.id(v);
    if (this.known.has(id)) {
      this.duplicates++;
      return false;
    }
    this.known.add(id);
    this.line.push(v);
    this.sort();
    this.notify();
    return true;
  }

  /** Mark as known-but-already-served (used when replaying server history). */
  addServed(v: Viewer) {
    this.known.add(`${v.source}:${v.key}`);
  }

  peek(n: number): Viewer[] {
    return this.line.slice(0, n);
  }

  all(): readonly Viewer[] {
    return this.line;
  }

  takeNext(): Viewer | undefined {
    const v = this.line.shift();
    if (v) {
      this.served++;
      this.notify();
    }
    return v;
  }

  positionOf(key: string, source: string) {
    return this.line.findIndex((x) => x.key === key && x.source === source) + 1;
  }

  /** Apply a server update (priority / likes / badges / supercar) to a queued viewer. */
  update(v: Viewer): boolean {
    const i = this.line.findIndex((x) => x.key === v.key && x.source === v.source);
    if (i < 0) return false;
    Object.assign(this.line[i], v);
    this.sort();
    this.notify();
    return true;
  }

  /** Rebuild the whole line from a server snapshot (identity-preserving for current viewers). */
  replace(viewers: Viewer[]) {
    const prev = new Map<string, Viewer>(this.line.map((v) => [`${v.source}:${v.key}`, v]));
    const next: Viewer[] = [];
    const known = new Set<string>();
    for (const incoming of viewers) {
      const id = this.id(incoming);
      const existing = prev.get(id);
      if (existing) {
        Object.assign(existing, incoming);
        next.push(existing);
      } else {
        next.push(incoming);
      }
      known.add(id);
    }
    this.line = next;
    this.known = known;
    this.sort();
    this.notify();
  }

  remove(key: string, source: string) {
    const id = `${source}:${key}`;
    const before = this.line.length;
    this.line = this.line.filter((v) => `${v.source}:${v.key}` !== id);
    this.known.delete(id);
    if (this.line.length !== before) this.notify();
  }

  /** Drop all viewers of one source (e.g. demo viewers when going live). */
  clearSource(source: Viewer["source"]) {
    this.line = this.line.filter((v) => v.source !== source);
    for (const k of [...this.known]) if (k.startsWith(source + ":")) this.known.delete(k);
    this.notify();
  }

  reset() {
    this.line = [];
    this.known.clear();
    this.served = 0;
    this.duplicates = 0;
    this.notify();
  }

  /** Stable priority sort. */
  private sort() {
    this.line.sort((a, b) => {
      const t = tierOf(a) - tierOf(b);
      if (t) return t;
      const q = qualOf(a) - qualOf(b);
      if (q) return q;
      return (a.seq ?? 0) - (b.seq ?? 0);
    });
  }

  counts() {
    let gift = 0;
    let like = 0;
    let normal = 0;
    for (const v of this.line) {
      const t = tierOf(v);
      if (t === 0) gift++;
      else if (t === 1) like++;
      else normal++;
    }
    return { gift, like, normal, total: this.line.length };
  }
}
