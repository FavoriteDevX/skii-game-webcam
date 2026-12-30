import { clamp, damp } from '../core/math';
import { rampLip, type Rail, type Track } from './track';

export interface Controls { steer: number; crouch: number; jump: boolean; leftUp: boolean; rightUp: boolean; spread: boolean }
export const G = 14.5;
export type BodyMode = 'ride' | 'air' | 'grind' | 'crash';
export type Grab = 'Indy' | 'Method' | 'Eagle';
export interface TrickResult { name: string; points: number; grade: 'stomped' | 'clean' | 'sketchy'; airTime: number; spin: number; flips: number }
export type BodyEvent =
  | { type: 'jump' } | { type: 'launch'; power: number } | { type: 'land'; impact: number; trick: TrickResult | null }
  | { type: 'crash'; why: string } | { type: 'recover' } | { type: 'grind' } | { type: 'grindEnd'; points: number; clean: boolean; meters: number }
  | { type: 'flip'; dir: number } | { type: 'grab'; grab: Grab } | { type: 'boost' };

const TAU = Math.PI * 2;

/** Physics of one rider on the mountain. The player, the rivals and the test bot all use it. */
export class Body {
  d = 0; u = 0; y: number; vy = 0; speed = 0; heading = 0;
  mode: BodyMode = 'ride';
  steer = 0; crouch = 0;
  spin = 0; spinV = 0; flip = 0; flipDir = 0; flipTarget = 0; grab: Grab | null = null; grabTime = 0;
  airT = 0; airMax = 0; crashT = 0; invuln = 0; boost = 0; meter = 0; ice = false; offPiste = 0;
  rail: Rail | null = null; balance = 0; grindFrom = 0;
  shield = false; mult = 1;
  events: BodyEvent[] = [];
  readonly stats = { speed: 1, carve: 1, pop: 1 };
  private crouchArmed = false; private crouchHeld = 0; private lipCharge = 0; private grabs = new Set<Grab>(); private flipsDone = 0; private balNoise = 0; private balT = 0;

  constructor(readonly track: Track, public cruise: number) { this.y = track.ground(0, 0); }

  get altitude() { return this.y - this.track.terrain(this.d, this.u); }
  /** Seconds until touchdown if nothing changes */
  timeToLand() {
    if (this.mode !== 'air') return 0;
    const v = this.speed * Math.cos(this.heading);
    for (let t = 0.05; t < 5; t += 0.05) if (this.y + this.vy * t - 0.5 * G * t * t <= this.track.terrain(this.d + v * t, this.u)) return t;
    return 5;
  }

  step(dt: number, c: Controls) {
    this.invuln = Math.max(0, this.invuln - dt);
    this.boost = Math.max(0, this.boost - dt);
    this.steer = c.steer;
    if (this.mode === 'crash') return this.stepCrash(dt);
    this.crouch = c.crouch;
    if (c.leftUp && c.rightUp && this.mode !== 'air' && this.meter >= 1) { this.meter = 0; this.boost = 3; this.events.push({ type: 'boost' }); }
    if (this.mode === 'ride') this.stepRide(dt, c);
    else if (this.mode === 'air') this.stepAir(dt, c);
    else this.stepGrind(dt, c);
  }

  private stepSpeed(dt: number) {
    const slope = -this.track.slope(this.d, this.u);
    const steep = 1 + clamp((slope - this.track.level.grade) * 0.9, -0.25, 0.25);
    const carve = 1 - 0.16 * Math.abs(Math.sin(this.heading));
    const target = this.cruise * this.stats.speed * steep * carve * (1 + 0.24 * this.crouch) * (this.boost > 0 ? 1.42 : 1) * (1 - 0.5 * this.offPiste);
    this.speed = damp(this.speed, target, target > this.speed ? (this.boost > 0 ? 2.4 : 0.75) : 0.8 + this.offPiste, dt);
  }

  private move(dt: number, c: Controls, grip: number) {
    const t = this.track;
    const target = c.steer * 0.86;
    this.heading = damp(this.heading, target, 5.2 * grip * this.stats.carve, dt);
    this.d += this.speed * Math.cos(this.heading) * dt;
    this.u += this.speed * Math.sin(this.heading) * 0.82 * dt;
    // Bends push the rider to the outside, so they have to be leaned into.
    if (this.mode === 'ride') this.u -= clamp(t.curvature(this.d) * this.speed * this.speed * 0.32, -4.2, 4.2) * dt;
    const w = t.halfWidth(this.d), over = Math.abs(this.u) - w;
    this.offPiste = clamp(over / 3 + 0.3);
    if (over > 0) this.u -= Math.sign(this.u) * over * 3.4 * dt;
    if (over > 4) this.u = Math.sign(this.u) * (w + 4);
  }

  private stepRide(dt: number, c: Controls) {
    const t = this.track, before = t.kickerAt(this.d, this.u);
    this.ice = false;
    for (const ch of t.near(this.d - 100, this.d)) for (const i of ch.ices) if (this.d > i.d0 && this.d < i.d1 && Math.abs(this.u - i.u) < i.w / 2) this.ice = true;
    this.stepSpeed(dt);
    this.move(dt, c, this.ice ? 0.3 : 1);
    this.lipCharge = Math.max(0, this.lipCharge - dt);
    if (c.jump) this.lipCharge = 0.4;
    if (before && this.d > before.d0 + before.len && Math.abs(this.u - before.u) < before.w / 2 + 0.6) {
      if (before.rail) return this.startGrind(before.rail);
      const v = this.speed;
      const lift = Math.min(v * rampLip(before), 16.5) * (0.94 + 0.06 * this.stats.pop) + (this.lipCharge > 0 ? 2.2 * this.stats.pop : 0);
      this.y = t.terrain(this.d, this.u) + before.h;
      this.takeOff(lift + t.slope(this.d, this.u) * v);
      this.events.push({ type: 'launch', power: lift });
      return;
    }
    if (c.jump && !before) {
      this.y = t.ground(this.d, this.u);
      this.takeOff(6.4 * this.stats.pop + t.slope(this.d, this.u) * this.speed);
      this.events.push({ type: 'jump' });
      return;
    }
    this.y = t.ground(this.d, this.u);
  }

  private takeOff(vy: number) {
    this.mode = 'air'; this.vy = vy; this.airT = 0; this.spin = 0; this.spinV = 0; this.flip = 0; this.flipTarget = 0; this.flipsDone = 0;
    this.grab = null; this.grabTime = 0; this.grabs.clear(); this.crouchArmed = false; this.crouchHeld = 0; this.lipCharge = 0;
    this.airMax = this.timeToLand();
  }

  private stepAir(dt: number, c: Controls) {
    this.airT += dt;
    this.vy -= G * dt;
    this.y += this.vy * dt;
    this.move(dt, { ...c, steer: c.steer * 0.45 }, 0.5);
    const left = this.timeToLand();
    // Spin follows the lean; letting go glides to the nearest half turn.
    if (Math.abs(c.steer) > 0.42 && this.airMax > 0.7) this.spinV = damp(this.spinV, Math.sign(c.steer) * (3.4 + 3 * Math.abs(c.steer)), 7, dt);
    else {
      const goal = Math.round((this.spin + this.spinV * 0.12) / Math.PI) * Math.PI;
      this.spinV = damp(this.spinV, clamp((goal - this.spin) * 7, -6, 6), 12, dt);
    }
    this.spin += this.spinV * dt;
    // Flips commit to a full rotation. Start one too late and the landing is on your head.
    if (c.crouch < 0.35) { this.crouchArmed = true; this.crouchHeld = 0; } else if (c.crouch > 0.6) this.crouchHeld += dt;
    if (this.flipTarget === this.flip && this.airMax > 1.1) {
      const back = c.leftUp && c.rightUp, front = this.crouchArmed && this.crouchHeld > 0.22;
      if ((back || front) && left > 0.5) {
        this.flipDir = back ? 1 : -1;
        this.flipTarget = this.flip + this.flipDir * TAU;
        this.crouchArmed = false;
        this.events.push({ type: 'flip', dir: this.flipDir });
      }
    }
    if (this.flip !== this.flipTarget) {
      const rem = Math.abs(this.flipTarget - this.flip);
      const rate = clamp(rem / Math.max(0.12, left - 0.12), 5.2, 9);
      this.flip += this.flipDir * Math.min(rem, rate * dt);
      if (Math.abs(this.flipTarget - this.flip) < 1e-4) { this.flip = this.flipTarget; this.flipsDone++; }
    }
    const g: Grab | null = c.spread ? 'Eagle' : c.leftUp !== c.rightUp ? (c.leftUp ? 'Method' : 'Indy') : null;
    if (g && this.airT > 0.12) {
      if (g !== this.grab && !this.grabs.has(g)) { this.grabs.add(g); this.events.push({ type: 'grab', grab: g }); }
      this.grabTime += dt;
    }
    this.grab = g;
    // Coming down onto a rail
    if (this.vy < 0) for (const ch of this.track.near(this.d - 60, this.d)) for (const r of ch.rails)
      if (this.d > r.d0 && this.d < r.d1 - 4 && Math.abs(this.u - r.u) < 1.3) {
        const h = this.altitude;
        if (h < r.h + 0.25 && h > r.h - 0.6 && this.flip === this.flipTarget) return this.startGrind(r);
      }
    const gy = this.track.ground(this.d, this.u);
    if (this.y <= gy) this.land(gy, c);
  }

  private land(gy: number, c: Controls) {
    const impact = clamp(-(this.vy - this.track.slope(this.d, this.u) * this.speed) / 16);
    this.y = gy;
    this.mode = 'ride';
    const flipOff = Math.abs(this.flipTarget - this.flip);
    if (flipOff > 0.95) return this.crash('Under-rotated');
    if (flipOff > 0) { this.flip = this.flipTarget; this.flipsDone++; }
    const half = Math.round(this.spin / Math.PI), off = Math.abs(this.spin - half * Math.PI);
    const turns = Math.abs(half) * 180, flips = Math.abs(Math.round(this.flip / TAU));
    const grabbed = this.grabTime > 0.15 ? [...this.grabs] : [];
    let trick: TrickResult | null = null;
    if (turns >= 180 || flips || grabbed.length || this.airT > 1.6) {
      const grade = off > 0.95 ? 'sketchy' : c.crouch > 0.3 && c.crouch < 0.98 ? 'stomped' : 'clean';
      let pts = turns * 1.6 + flips * 900 + grabbed.length * 180 + this.grabTime * 420 + Math.max(0, this.airT - 0.8) * 160;
      if (flips && turns) pts *= 1.35;
      pts *= { sketchy: 0.4, clean: 1, stomped: 1.3 }[grade];
      trick = { name: trickName(this.flip, turns, this.spin, grabbed), points: Math.round(pts / 10) * 10, grade, airTime: this.airT, spin: turns, flips };
      if (grade === 'sketchy') this.speed *= 0.72;
      else this.meter = clamp(this.meter + pts / 3200);
    }
    this.spin = 0; this.flip = 0; this.flipTarget = 0; this.grab = null;
    this.events.push({ type: 'land', impact, trick });
  }

  private startGrind(r: Rail) {
    this.mode = 'grind'; this.rail = r; this.balance = 0; this.grindFrom = this.d; this.balT = 0; this.spin = 0; this.flip = 0; this.flipTarget = 0;
    this.events.push({ type: 'grind' });
  }
  private stepGrind(dt: number, c: Controls) {
    const r = this.rail!;
    this.balT += dt;
    this.balNoise = Math.sin(this.balT * 2.3 + r.d0) * 0.5 + Math.sin(this.balT * 4.1 + r.u) * 0.25;
    this.balance += (this.balance * 0.9 + this.balNoise * 0.75 + c.steer * 2.3) * dt;
    this.heading = damp(this.heading, 0, 9, dt);
    this.u = damp(this.u, r.u, 14, dt);
    this.speed = damp(this.speed, Math.max(this.speed, this.cruise), 1, dt);
    this.d += this.speed * dt;
    this.y = this.track.terrain(this.d, this.u) + r.h;
    const off = Math.abs(this.balance) > 1, meters = this.d - this.grindFrom;
    if (!off && !c.jump && this.d < r.d1) return;
    const points = Math.round((meters * 16) / 10) * 10;
    this.meter = clamp(this.meter + (off ? 0 : meters / 90));
    this.events.push({ type: 'grindEnd', points: off ? Math.round(points / 2) : points, clean: !off, meters });
    this.rail = null;
    if (off) { this.u += Math.sign(this.balance) * 0.9; this.speed *= 0.8; }
    this.takeOff((c.jump ? 6 * this.stats.pop : off ? 1 : 3.4) + this.track.slope(this.d, this.u) * this.speed);
  }

  crash(why: string) {
    if (this.invuln > 0 || this.mode === 'crash') return false;
    this.mode = 'crash'; this.crashT = 0; this.meter *= 0.5; this.boost = 0; this.rail = null; this.grab = null;
    this.events.push({ type: 'crash', why });
    return true;
  }
  private stepCrash(dt: number) {
    this.crashT += dt;
    this.speed = damp(this.speed, 0, 2.6, dt);
    this.d += this.speed * dt;
    this.crouch = 0;
    const gy = this.track.ground(this.d, this.u);
    this.vy -= G * dt;
    this.y = Math.max(gy, this.y + Math.min(0, this.vy) * dt);
    if (this.y === gy) this.vy = 0;
    if (this.crashT > 1.55) {
      this.mode = 'ride'; this.y = gy; this.spin = 0; this.flip = 0; this.flipTarget = 0; this.heading = 0; this.vy = 0;
      this.speed = Math.max(this.speed, 7); this.invuln = 2;
      this.events.push({ type: 'recover' });
    }
  }
}

function trickName(flip: number, turns: number, spin: number, grabs: Grab[]) {
  const n = Math.abs(Math.round(flip / TAU)), back = flip > 0, parts: string[] = [];
  const count = ['', '', 'Double ', 'Triple ', 'Quad '][Math.min(n, 4)];
  if (n && turns) parts.push(`${count}${back ? 'Cork' : 'Rodeo'} ${turns}`);
  else if (n) parts.push(`${count}${back ? 'Backflip' : 'Frontflip'}`);
  else if (turns) parts.push(`${spin > 0 ? 'Frontside' : 'Backside'} ${turns}`);
  if (grabs.length) parts.push(grabs.join(' to '));
  return parts.join(' ') || 'Big Air';
}
