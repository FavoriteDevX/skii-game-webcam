import { clamp } from '../core/math';
import { Body, type BodyEvent, type Controls, type TrickResult } from './body';
import { Bot } from './bot';
import { CHAMPION, RIVALS, type Board, type Goal, type Level } from './levels';
import type { Ghost } from './save';
import { Track, type Gate, type PowerKind } from './track';

export type GameEvent =
  | BodyEvent
  | { type: 'coin'; chain: number } | { type: 'gate'; gate: Gate; hit: boolean } | { type: 'pad' } | { type: 'power'; kind: PowerKind }
  | { type: 'smash'; d: number; u: number } | { type: 'near' } | { type: 'shieldBreak' } | { type: 'bank'; points: number; mult: number }
  | { type: 'countdown'; n: number } | { type: 'finish' } | { type: 'fail'; why: string } | { type: 'lesson'; index: number } | { type: 'lessonDone' } | { type: 'bump' };

export interface Rival { name: string; body: Body; bot: Bot; skill: number; def: (typeof RIVALS)[number]; time: number }
export interface Lesson { d: number; title: string; text: string; icon: 'left' | 'right' | 'tuck' | 'jump' | 'spin' | 'flip' | 'grab' | 'balance'; done: (g: Game, c: Controls) => boolean }

const LESSONS: Lesson[] = [
  { d: 15, icon: 'left', title: 'Lean left', text: 'Tilt your upper body to the left', done: (_, c) => c.steer < -0.4 },
  { d: 60, icon: 'right', title: 'Lean right', text: 'Now tilt to the right and follow the coins', done: (_, c) => c.steer > 0.4 },
  { d: 220, icon: 'tuck', title: 'Tuck for speed', text: 'Bend your knees and stay low', done: (_, c) => c.crouch > 0.6 },
  { d: 370, icon: 'jump', title: 'Hop', text: 'Hop on the spot to clear the logs', done: (g) => g.body.mode === 'air' },
  { d: 575, icon: 'spin', title: 'Spin', text: 'In the air, lean hard to one side', done: (g) => g.body.mode === 'air' && Math.abs(g.body.spin) > 2.6 },
  { d: 705, icon: 'flip', title: 'Backflip', text: 'In the air, throw both hands up', done: (g) => g.body.flipTarget !== 0 },
  { d: 835, icon: 'grab', title: 'Style it', text: 'In the air, raise one hand or open both arms', done: (g) => g.body.grabTime > 0.2 },
  { d: 965, icon: 'balance', title: 'Balance the rail', text: 'Lean against the tilt to stay on', done: (g) => g.body.mode === 'grind' && g.body.d - g.body.grindFrom > 22 },
];

export interface Result {
  level: Level; time: number; score: number; coins: number; crashes: number; place: number; gates: number; gateTotal: number; bestTrick: TrickResult | null;
  maxSpeed: number; meters: number; stars: boolean[]; failed: string | null; ghost: Ghost; tricks: number; flips: number; maxCombo: number; maxAir: number; maxSpin: number; corks: number;
}

/** One run, start to finish. No rendering in here, so tests can play it headless. */
export class Game {
  readonly track: Track;
  readonly body: Body;
  readonly rivals: Rival[] = [];
  phase: 'countdown' | 'run' | 'done' = 'countdown';
  countdown = 3.6;
  time = 0; penalty = 0; score = 0; pending = 0; combo = 1; comboT = 0; coins = 0; coinChain = 0; crashes = 0; hearts = 3;
  gatesHit = 0; gatesSeen = 0; railsDone = 0; tricks = 0; flips = 0; maxCombo = 1; maxAir = 0; maxSpin = 0; corks = 0; maxSpeed = 0;
  slideGap = 85;
  magnet = 0; double = 0;
  best: TrickResult | null = null;
  failed: string | null = null;
  lesson = -1; lessonDone = true;
  events: GameEvent[] = [];
  ghost: Ghost = [];
  /** World time runs slower during long airs: cinematic, and it gives a webcam time to see the trick. */
  timeScale = 1;
  private ghostT = 0; private coinT = 0; private lastCount = 4; private passed = new WeakSet<object>();

  constructor(readonly level: Level, board: Board, seed?: number) {
    this.track = new Track(level, seed);
    this.body = new Body(this.track, level.speed);
    this.body.stats.speed = board.speed; this.body.stats.carve = board.carve; this.body.stats.pop = board.pop;
    const defs = level.mode === 'summit' ? [CHAMPION] : RIVALS.slice(0, level.rivals ?? 0);
    defs.forEach((def, i) => {
      const body = new Body(this.track, level.speed);
      body.u = [-5, 5, -8][i]; body.d = 1.5; body.y = this.track.ground(body.d, body.u);
      this.rivals.push({ name: def.name, body, bot: new Bot(body, { tricks: i === 0, home: [-3, 3, 0][i] }), skill: def.skill, def, time: 0 });
    });
  }

  get progress() { return clamp(this.body.d / this.level.length); }
  get place() { return 1 + this.rivals.filter((r) => (r.time && (!this.finished || r.time < this.time)) || (!r.time && r.body.d > this.body.d)).length; }
  get finished() { return this.phase === 'done' && !this.failed; }
  get totalTime() { return this.time + this.penalty; }
  get distance() { return Math.max(0, this.body.d); }

  update(dtReal: number, c: Controls) {
    this.track.ensure(this.body.d + 700);
    if (this.phase === 'countdown') {
      this.countdown -= dtReal;
      const n = Math.ceil(this.countdown);
      if (n < this.lastCount && n >= 0) { this.lastCount = n; this.events.push({ type: 'countdown', n }); }
      this.body.steer = c.steer; this.body.crouch = c.crouch;
      if (this.countdown <= 0) { this.phase = 'run'; this.body.speed = 6; this.rivals.forEach((r) => (r.body.speed = 6)); }
      return;
    }
    const b = this.body;
    const slow = b.mode === 'air' && b.airMax > 1.4 && b.timeToLand() > 0.25 ? 0.74 : 1;
    this.timeScale += (slow - this.timeScale) * Math.min(1, dtReal * 6);
    let dt = dtReal * this.timeScale;
    const jump = c.jump;
    for (let first = true; dt > 1e-6; first = false) {
      const h = Math.min(dt, 1 / 120);
      this.tick(h, { ...c, jump: jump && first });
      dt -= h;
    }
  }

  private tick(dt: number, c: Controls) {
    const b = this.body, L = this.level;
    if (this.phase === 'done') { b.cruise = Math.max(0, b.cruise - dt * 14); c = { steer: 0, crouch: 0, jump: false, leftUp: false, rightUp: false, spread: false }; }
    else {
      this.time += dt;
      b.cruise = L.mode === 'endless' ? Math.min(37, L.speed + b.d / 420) : L.mode === 'training' ? L.speed : L.speed * (1 + 0.1 * this.progress);
    }
    const from = b.d;
    b.step(dt, c);
    this.maxSpeed = Math.max(this.maxSpeed, b.speed);
    if (this.phase === 'run') {
      this.pickups(dt, from);
      this.obstacles();
      this.lessons(c);
      this.record(dt);
      if (this.combo > 1 || this.pending) { if (b.mode === 'ride') this.comboT -= dt; if (this.comboT <= 0) this.bank(); }
      this.magnet = Math.max(0, this.magnet - dt); this.double = Math.max(0, this.double - dt);
      if (L.mode === 'endless') this.score += b.speed * dt * 2 * (this.double > 0 ? 2 : 1);
      if (L.avalanche) this.slide(dt, L.avalanche);
    }
    for (const r of this.rivals) this.stepRival(r, dt);
    for (const e of b.events) this.onBody(e);
    b.events.length = 0;
    if (this.phase === 'run' && b.d >= L.length) this.finish();
  }

  private slide(dt: number, v: number) {
    this.slideGap = Math.min(95, this.slideGap + (this.body.speed * Math.cos(this.body.heading) - v * (0.94 + 0.1 * this.progress)) * dt);
    if (this.slideGap <= 0) this.fail('Buried by the slide');
  }

  private stepRival(r: Rival, dt: number) {
    const b = r.body, p = this.body;
    if (r.time) { b.cruise = Math.max(0, b.cruise - dt * 14); }
    else {
      const gap = p.d - b.d;
      b.cruise = this.level.speed * (1 + 0.1 * clamp(b.d / this.level.length)) * r.skill * (1 + clamp(gap * 0.0022, -0.11, 0.14));
    }
    b.step(dt, r.bot.update());
    b.events.length = 0;
    if (b.mode !== 'crash') for (const ch of this.track.near(b.d - 2, b.d + 2)) for (const o of ch.obstacles)
      if (!o.gone && o.kind !== 'snowman' && Math.abs(o.d - b.d) < o.r + 0.4 && Math.abs(o.u - b.u) < o.hw + 0.3 && b.altitude < o.h) { b.crash('hit'); break; }
    if (this.phase === 'run' && Math.abs(b.d - p.d) < 1.8 && Math.abs(b.u - p.u) < 1.3 && Math.abs(b.y - p.y) < 1.5) {
      const s = Math.sign(p.u - b.u) || 1;
      p.u += s * 0.35; b.u -= s * 0.5; p.heading += s * 0.2; b.heading -= s * 0.25;
      this.events.push({ type: 'bump' });
    }
    if (!r.time && b.d >= this.level.length) r.time = this.time || 0.01;
  }

  private add(points: number) { this.pending += points * (this.double > 0 ? 2 : 1); this.comboT = 3.2; }
  private chain() { this.combo = Math.min(12, this.combo + 1); this.maxCombo = Math.max(this.maxCombo, this.combo); }
  bank() {
    if (this.pending > 0) { const p = Math.round(this.pending * this.combo); this.score += p; this.events.push({ type: 'bank', points: p, mult: this.combo }); }
    this.pending = 0; this.combo = 1; this.comboT = 0;
  }

  private onBody(e: BodyEvent) {
    this.events.push(e);
    if (this.phase !== 'run') return;
    if (e.type === 'land') {
      this.maxAir = Math.max(this.maxAir, this.body.airT);
      const t = e.trick;
      if (!t) return;
      if (t.grade === 'sketchy') { this.combo = 1; this.add(t.points); return; }
      if (this.pending) this.chain();
      this.add(t.points);
      this.tricks++; this.flips += t.flips; this.maxSpin = Math.max(this.maxSpin, t.spin);
      if (t.flips && t.spin) this.corks++;
      if (!this.best || t.points > this.best.points) this.best = t;
    } else if (e.type === 'grindEnd') {
      if (this.pending) this.chain();
      this.add(e.points);
      if (e.meters > 14) this.railsDone++;
    } else if (e.type === 'crash') {
      this.crashes++; this.pending = 0; this.combo = 1; this.comboT = 0; this.coinChain = 0;
      if (this.level.mode === 'endless' && --this.hearts <= 0) this.fail('Out of hearts');
    }
  }

  private pickups(dt: number, from: number) {
    const b = this.body, alt = b.altitude;
    this.coinT -= dt;
    if (this.coinT < 0) this.coinChain = 0;
    const R = this.magnet > 0 ? 9 : 0;
    for (const ch of this.track.near(b.d - 12, b.d + 14)) {
      for (const c of ch.coins) {
        if (c.taken) continue;
        const dd = c.d - b.d, du = c.u - b.u;
        if (R && dd * dd + du * du < R * R) { c.d -= dd * dt * 9; c.u -= du * dt * 9; c.y += (alt + 0.9 - c.y) * dt * 9; }
        if (Math.abs(dd) < 1.1 && Math.abs(du) < 1.25 && Math.abs(c.y - alt - 0.8) < 1.6) {
          c.taken = true; this.coins++; this.coinChain++; this.coinT = 1.4; this.score += 20 * (this.double > 0 ? 2 : 1);
          b.meter = clamp(b.meter + 0.012);
          this.events.push({ type: 'coin', chain: this.coinChain });
        }
      }
      for (const p of ch.powers) if (!p.taken && Math.abs(p.d - b.d) < 1.4 && Math.abs(p.u - b.u) < 1.6 && alt < 3) {
        p.taken = true;
        if (p.kind === 'shield') b.shield = true;
        if (p.kind === 'magnet') this.magnet = 10;
        if (p.kind === 'double') this.double = 12;
        if (p.kind === 'rocket') b.boost = 3.5;
        this.events.push({ type: 'power', kind: p.kind });
      }
      for (const p of ch.pads) if (from < p.d && b.d >= p.d && Math.abs(p.u - b.u) < 1.9 && alt < 1.2) { b.boost = Math.max(b.boost, 1.6); this.events.push({ type: 'pad' }); }
      for (const g of ch.gates) if (!g.state && b.d >= g.d) {
        const hit = Math.abs(g.u - b.u) < g.w / 2 + 0.2;
        g.state = hit ? 1 : -1;
        this.gatesSeen++;
        if (hit) { this.gatesHit++; if (this.pending) this.chain(); this.add(150); b.meter = clamp(b.meter + 0.05); }
        else { if (this.level.mode === 'slalom') this.penalty += 2; this.combo = 1; }
        this.events.push({ type: 'gate', gate: g, hit });
      }
    }
  }

  private obstacles() {
    const b = this.body;
    if (b.mode === 'crash' || b.mode === 'grind') return;
    for (const ch of this.track.near(b.d - 3, b.d + 3)) for (const o of ch.obstacles) {
      if (o.gone) continue;
      const dd = Math.abs(o.d - b.d), du = Math.abs(o.u - b.u);
      if (dd < o.r + 0.35 && du < o.hw + 0.3 && b.altitude < o.h * (o.kind === 'log' ? 0.7 : 0.9)) {
        if (o.kind === 'snowman') { o.gone = true; if (this.pending) this.chain(); this.add(200); this.events.push({ type: 'smash', d: o.d, u: o.u }); continue; }
        if (b.invuln > 0) continue;
        if (b.shield) { b.shield = false; b.invuln = 1.2; o.gone = true; this.events.push({ type: 'shieldBreak' }, { type: 'smash', d: o.d, u: o.u }); continue; }
        b.crash({ pine: 'Hit a tree', rock: 'Hit a rock', log: 'Hop over the logs' }[o.kind]);
        return;
      }
      if (o.kind !== 'log' && o.kind !== 'snowman' && b.d > o.d && !this.passed.has(o)) {
        this.passed.add(o);
        if (du < o.hw + 1.25 && b.speed > 15 && b.invuln <= 0) { this.add(80); b.meter = clamp(b.meter + 0.06); this.events.push({ type: 'near' }); }
      }
    }
  }

  private lessons(c: Controls) {
    if (this.level.mode !== 'training') return;
    const n = LESSONS[this.lesson + 1];
    if (n && this.body.d > n.d) { this.lesson++; this.lessonDone = false; this.events.push({ type: 'lesson', index: this.lesson }); }
    const l = LESSONS[this.lesson];
    if (l && !this.lessonDone && l.done(this, c)) { this.lessonDone = true; this.events.push({ type: 'lessonDone' }); }
  }
  get currentLesson() { return LESSONS[this.lesson] ?? null; }

  private record(dt: number) {
    if (this.level.mode === 'endless') return;
    this.ghostT -= dt;
    if (this.ghostT > 0) return;
    this.ghostT += 0.1;
    const b = this.body;
    this.ghost.push(b.d, b.u, b.altitude, b.heading, b.spin, b.flip, b.crouch);
  }

  private finish() { this.bank(); this.phase = 'done'; this.events.push({ type: 'finish' }); }
  private fail(why: string) { if (this.phase === 'done') return; this.bank(); this.failed = why; this.phase = 'done'; this.events.push({ type: 'fail', why }); }

  goalMet(g: Goal) {
    const over = this.level.mode === 'endless';
    if (!over && this.failed) return false;
    switch (g.kind) {
      case 'finish': return this.finished;
      case 'time': return this.totalTime <= g.value;
      case 'score': return this.score >= g.value;
      case 'coins': return this.coins >= g.value;
      case 'gates': return this.gatesHit >= g.value * Math.max(1, this.track.gateCount);
      case 'place': return this.place <= g.value;
      case 'crashes': return this.finished && this.crashes <= g.value;
      case 'trick': return this.tricks >= g.value;
      case 'rails': return this.railsDone >= g.value;
    }
  }
  result(): Result {
    return {
      level: this.level, time: this.totalTime, score: Math.round(this.score), coins: this.coins, crashes: this.crashes, place: this.place, gates: this.gatesHit, gateTotal: this.track.gateCount,
      bestTrick: this.best, maxSpeed: this.maxSpeed, meters: this.distance, stars: this.level.goals.map((g) => this.goalMet(g)), failed: this.failed, ghost: this.ghost,
      tricks: this.tricks, flips: this.flips, maxCombo: this.maxCombo, maxAir: this.maxAir, maxSpin: this.maxSpin, corks: this.corks,
    };
  }
}
