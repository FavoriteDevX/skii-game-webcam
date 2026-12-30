import { clamp, fbm, mulberry, noise2, smooth, type Rng } from '../core/math';
import type { Level, SectionKind } from './levels';

export const CHUNK = 60;
export type ObstacleKind = 'pine' | 'rock' | 'log' | 'snowman';
export interface Obstacle { kind: ObstacleKind; d: number; u: number; r: number; hw: number; h: number; rot: number; scale: number; gone?: boolean }
export interface Kicker { d0: number; len: number; u: number; w: number; h: number; rail?: Rail }
export interface Rail { d0: number; d1: number; u: number; h: number }
export interface Coin { d: number; u: number; y: number; taken?: boolean }
export interface Gate { d: number; u: number; w: number; red: boolean; state: 0 | 1 | -1 }
export interface Pad { d: number; u: number }
export interface Ice { d0: number; d1: number; u: number; w: number }
export type PowerKind = 'shield' | 'magnet' | 'double' | 'rocket';
export interface Power { d: number; u: number; kind: PowerKind; taken?: boolean }
export interface Chunk { i: number; obstacles: Obstacle[]; kickers: Kicker[]; rails: Rail[]; coins: Coin[]; gates: Gate[]; pads: Pad[]; ices: Ice[]; powers: Power[] }

const emptyChunk = (i: number): Chunk => ({ i, obstacles: [], kickers: [], rails: [], coins: [], gates: [], pads: [], ices: [], powers: [] });
export const rampRise = (k: Kicker, d: number) => { const t = (d - k.d0) / k.len; return t < 0 || t > 1 ? 0 : k.h * t * t * (1.35 - 0.35 * t); };
/** Rise over run at the lip */
export const rampLip = (k: Kicker) => (k.h / k.len) * 1.65;

/**
 * The mountain. Positions are (d, u): metres down the run and metres to the
 * side of its centre line. Everything is generated lazily from the seed, so the
 * same code serves the fixed levels and the endless one.
 */
export class Track {
  readonly chunks: Chunk[] = [];
  gateCount = 0;
  private cursor = 0;
  private rng: Rng;
  private script: [SectionKind, number][];
  private lastKind: SectionKind | null = null;
  private side = 1;
  private readonly p: number[];

  constructor(readonly level: Level, readonly seed = level.seed) {
    this.rng = mulberry(seed);
    this.p = [0, 1, 2, 3].map(() => this.rng() * 6.28);
    this.script = [...(level.script ?? [])];
    this.cursor = level.script ? 0 : 100;
    this.ensure(0);
  }

  center(d: number) {
    const a = this.level.curve, k = smooth(20, 260, d), p = this.p;
    return k * (a * Math.sin(d / 118 + p[0]) + a * 0.7 * Math.sin(d / 71 + p[1]));
  }
  centerSlope(d: number) { return (this.center(d + 1) - this.center(d - 1)) / 2; }
  curvature(d: number) { return (this.center(d + 6) + this.center(d - 6) - 2 * this.center(d)) / 36; }
  halfWidth(d: number) { return this.level.width + 1.8 * Math.sin(d / 63 + this.p[2]); }

  /** Height of the run's centre line */
  spine(d: number) {
    const g = this.level.grade;
    return -g * d - 14 * g * Math.sin(d / 88 + this.p[3]) + 0.45 * Math.sin(d / 21);
  }
  /** Snow surface without ramps */
  terrain(d: number, u: number) {
    const w = this.halfWidth(d), a = Math.abs(u);
    let y = this.spine(d) + noise2(d * 0.05, u * 0.09) * 0.22 + 0.0016 * u * u;
    if (a > w - 2) {
      const o = a - (w - 2), k = this.level.wall;
      const ridge = fbm(d * 0.018 + (u > 0 ? 40 : 0), u * 0.022, 4);
      y += k * (o * o) / (o + 14) * (1 + 0.45 * ridge) + Math.min(1, o / 14) * (1.1 + ridge * 3.2);
      if (k > 1.5) y += smooth(6, 20, o) * 13 * (1 + 0.6 * noise2(d * 0.03, u * 0.02));
    }
    return y;
  }
  kickerAt(d: number, u: number): Kicker | null {
    const i = Math.floor(d / CHUNK);
    for (let c = Math.max(0, i - 1); c <= i; c++) for (const k of this.chunks[c]?.kickers ?? [])
      if (d >= k.d0 && d <= k.d0 + k.len && Math.abs(u - k.u) < k.w / 2 + 0.3) return k;
    return null;
  }
  ground(d: number, u: number) {
    const k = this.kickerAt(d, u);
    return this.terrain(d, u) + (k ? rampRise(k, d) : 0);
  }
  slope(d: number, u: number) { return (this.terrain(d + 1, u) - this.terrain(d - 1, u)) / 2; }

  /** All chunks overlapping [a, b] */
  *near(a: number, b: number) {
    for (let i = Math.max(0, Math.floor(a / CHUNK)); i <= Math.floor(b / CHUNK); i++) { const c = this.chunks[i]; if (c) yield c; }
  }

  private at(d: number) { const i = Math.max(0, Math.floor(d / CHUNK)); while (this.chunks.length <= i) this.chunks.push(emptyChunk(this.chunks.length)); return this.chunks[i]; }

  /** Generates at least up to distance d */
  ensure(d: number) {
    const end = this.level.length - 90;
    while (this.cursor < d + 420) {
      if (this.cursor >= end) { this.at(d + 420); return; }
      this.section(end);
    }
    this.at(this.cursor);
  }

  private pick(): SectionKind {
    const e = Object.entries(this.level.sections) as [SectionKind, number][];
    const big = this.lastKind === 'kicker' || this.lastKind === 'bigkicker';
    const w = e.map(([k, v]) => (k === this.lastKind && k !== 'gates' ? v * 0.15 : big && k === 'rails' ? v * 0.4 : v));
    let r = this.rng() * w.reduce((a, b) => a + b, 0);
    for (let i = 0; i < e.length; i++) if ((r -= w[i]) <= 0) return e[i][0];
    return e[0][0];
  }

  private section(end: number) {
    const s = this.script.shift();
    let kind: SectionKind = s?.[0] ?? (this.level.script ? 'coins' : this.pick());
    const R = this.rng, d = this.cursor;
    const room = end - d;
    if ((kind === 'bigkicker' && room < 200) || (kind === 'kicker' && room < 140) || (kind === 'rails' && room < 110) || room < 60) kind = 'open';
    this.lastKind = kind;
    const len = this[`make_${kind}`](d, R);
    this.cursor = d + (s?.[1] ?? len);
  }

  private coinLine(d: number, n: number, gap: number, u: (i: number) => number, y: (i: number) => number = () => 0.9) {
    for (let i = 0; i < n; i++) { const dd = d + i * gap; if (dd < this.level.length - 40) this.at(dd).coins.push({ d: dd, u: u(i), y: y(i) }); }
  }
  private lane(k = 0.7) { return (this.rng() * 2 - 1) * this.level.width * k; }

  private make_open() { return 40; }
  private make_coins(d: number, R: Rng) {
    const a = 3 + R() * (this.level.width - 7), f = 7 + R() * 4, s = R() < 0.5 ? 1 : -1;
    this.coinLine(d + 6, 16, 4.4, (i) => s * a * Math.sin(i / (f / 2.6)));
    return 86;
  }
  private make_gates(d: number, R: Rng) {
    const n = 5 + Math.floor(R() * 3), gap = 27 - this.level.difficulty;
    for (let i = 0; i < n; i++) {
      const u = this.side * (2.4 + R() * (this.level.width - 7.5));
      const g: Gate = { d: d + 12 + i * gap, u, w: 6.6, red: this.side > 0, state: 0 };
      if (g.d > this.level.length - 60) break;
      this.at(g.d).gates.push(g);
      this.gateCount++;
      if (i % 2) this.coinLine(g.d - 4, 3, 4, () => u);
      this.side *= -1;
    }
    return n * gap + 14;
  }
  private make_kicker(d: number, R: Rng, big = false) {
    const h = big ? 4.6 : 2.7 + R() * 0.7, len = big ? 19 : 13, u = this.level.mode === 'training' ? 0 : this.lane(0.45);
    const k: Kicker = { d0: d + 22, len, u, w: big ? 9 : 7.5, h };
    this.at(k.d0).kickers.push(k);
    this.coinLine(k.d0 - 14, 3, 4.5, () => u);
    const v = this.level.speed * 1.06, vy = v * rampLip(k);
    this.coinLine(k.d0 + len + 4, big ? 11 : 8, 5, () => u, (i) => { const t = (4 + i * 5) / v; return Math.max(0.9, h + vy * t - 7.5 * t * t + 0.8); });
    return big ? 185 : 122;
  }
  private make_bigkicker(d: number, R: Rng) { return this.make_kicker(d, R, true); }
  private make_rails(d: number, R: Rng) {
    const n = this.level.mode === 'training' ? 1 : R() < 0.5 ? 2 : 1, u0 = n === 2 ? -3.6 : this.level.mode === 'training' ? 0 : this.lane(0.4);
    const len = 32 + R() * 18;
    for (let i = 0; i < n; i++) {
      const u = u0 + i * 7.2;
      const rail: Rail = { d0: d + 24, d1: d + 24 + len, u, h: 1.05 };
      this.at(rail.d0).rails.push(rail);
      const k: Kicker = { d0: rail.d0 - 6.5, len: 6.5, u, w: 4, h: 1.15, rail };
      this.at(k.d0).kickers.push(k);
      this.coinLine(rail.d0 + 3, Math.floor(len / 5), 5, () => u, () => 2);
    }
    return len + 58;
  }
  private obstacle(kind: ObstacleKind, d: number, u: number, scale: number) {
    const s = { pine: [0.62, 0.62, 9], rock: [1.25, 1.25, 1.7], log: [0.6, 3.2, 1], snowman: [0.9, 0.9, 1.9] }[kind];
    this.at(d).obstacles.push({ kind, d, u, r: s[0] * scale, hw: s[1] * scale, h: s[2] * scale, rot: this.rng() * 6.28, scale });
  }
  /** Rows with one clear lane, so there is always a way through */
  private rows(kind: 'pine' | 'rock', d: number, R: Rng) {
    const n = 4 + Math.floor(R() * 2), gap = 25, w = this.level.width;
    let lane = this.lane(0.5);
    for (let i = 0; i < n; i++) {
      lane = clamp(lane + (R() * 2 - 1) * 8, -w * 0.62, w * 0.62);
      for (let u = -w + 1; u <= w - 1; u += 4.6 + R() * 3)
        if (Math.abs(u - lane) > 3.5) this.obstacle(kind, d + 12 + i * gap + (R() - 0.5) * 5, u + (R() - 0.5), kind === 'pine' ? 0.85 + R() * 0.4 : 0.75 + R() * 0.6);
      if (i % 2 === 0) this.coinLine(d + 8 + i * gap, 3, 4, () => lane);
    }
    return n * gap + 22;
  }
  private make_trees(d: number, R: Rng) { return this.rows('pine', d, R); }
  private make_rocks(d: number, R: Rng) { return this.rows('rock', d, R); }
  private make_logs(d: number, R: Rng) {
    const n = this.level.mode === 'training' ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const dd = d + 26 + i * 48;
      for (let u = -this.level.width + 3; u < this.level.width; u += 6.4) this.obstacle('log', dd, u, 1);
      const u = this.level.mode === 'training' ? 0 : this.lane(0.5);
      this.coinLine(dd - 8, 5, 4, () => u, (k) => 1.1 + 1.6 * Math.sin((k / 4) * Math.PI));
    }
    return n * 48 + 34 + R() * 10;
  }
  private make_snowmen(d: number, R: Rng) {
    for (let i = 0; i < 6; i++) this.obstacle('snowman', d + 14 + i * 13, this.lane(0.75), 0.9 + R() * 0.3);
    return 100;
  }
  private make_ice(d: number, R: Rng) {
    const l = 65 + R() * 25, u = this.lane(0.3);
    this.at(d).ices.push({ d0: d + 8, d1: d + 8 + l, u, w: 14 });
    this.obstacle('rock', d + 30, u - 5 - R() * 3, 0.9);
    this.obstacle('rock', d + 56, u + 5 + R() * 3, 0.9);
    this.coinLine(d + 14, 12, 5, (i) => u + 3 * Math.sin(i / 2.2));
    return l + 26;
  }
  private make_pads(d: number, R: Rng) {
    let u = this.lane(0.5);
    for (let i = 0; i < 3; i++) { this.at(d + 10 + i * 30).pads.push({ d: d + 10 + i * 30, u }); u = clamp(u + (R() * 2 - 1) * 7, -8, 8); }
    return 105;
  }
  private make_power(d: number, R: Rng) {
    const kinds: PowerKind[] = ['shield', 'magnet', 'double', 'rocket'];
    const a = Math.floor(R() * 4), b = (a + 1 + Math.floor(R() * 3)) % 4;
    this.at(d + 25).powers.push({ d: d + 25, u: -4.5, kind: kinds[a] }, { d: d + 25, u: 4.5, kind: kinds[b] });
    return 55;
  }
}
