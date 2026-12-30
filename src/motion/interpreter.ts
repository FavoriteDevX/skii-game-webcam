import { clamp, OneEuro, smooth } from '../core/math';
import { neutralMotion, restArms, type Landmark, type MotionState, type V3 } from './types';

/** MediaPipe pose landmark indices */
const NOSE = 0, LS = 11, RS = 12, LE = 13, RE = 14, LW = 15, RW = 16, LH = 23, RH = 24;

interface Sample { sx: number; sy: number; hx: number; hy: number; nx: number; ny: number; sw: number; torso: number; hips: boolean; shoulderRoll: number; headRoll: number }
interface Baseline { sx: number; sy: number; scale: number; angle: number; hips: boolean; ny: number }
export type FrameHint = 'ok' | 'none' | 'far' | 'close' | 'off-center';

const vis = (l: Landmark) => l.visibility ?? 1;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

/**
 * Turns raw landmarks into game controls. All distances are measured in torso
 * lengths, so it behaves the same at 1.5 m and at 4 m from the camera.
 */
export class Interpreter {
  state: MotionState = neutralMotion();
  base: Baseline | null = null;
  /** Desk mode: hips are out of frame, steer with shoulders and head. */
  seated = false;
  /** Rising quickly from a crouch also counts as a jump. */
  softJump = false;
  sensitivity = 1;
  hint: FrameHint = 'none';
  /** Pointer for the menus, 0..1 in screen space, or null when no hand is raised */
  cursor: { x: number; y: number } | null = null;
  calibration = 0;

  private fSteer = new OneEuro(2.2, 0.9);
  private fCrouch = new OneEuro(2, 0.9);
  private fRoll = new OneEuro(2, 0.6);
  private fCx = new OneEuro(1.2, 1.4);
  private fCy = new OneEuro(1.2, 1.4);
  private fArms = Array.from({ length: 12 }, () => new OneEuro(2.4, 0.8));
  private hist: { t: number; y: number; roll: number }[] = [];
  private tilt = 0;
  private samples: Sample[] = [];
  private lastT = 0;
  private lastJump = -9;
  private lastDeep = -9;
  private lostSince = 0;
  private cursorHand: 'L' | 'R' | null = null;
  private aspect = 4 / 3;
  private last: Sample | null = null;

  setAspect(a: number) { if (a > 0) this.aspect = a; }

  startCalibration() { this.samples = []; this.calibration = 0; this.base = null; }

  /** Called during the countdown: wherever the player now stands becomes neutral. */
  recenter(dt: number) {
    const b = this.base, s = this.last;
    if (!b || !s || !this.state.tracked) return;
    const k = 1 - Math.exp(-dt * 2.5);
    b.sx += (s.sx - b.sx) * k;
    if (Math.abs(b.sy - s.sy) < b.scale * 0.3) b.sy += (s.sy - b.sy) * k;
  }

  private measure(lm: Landmark[]): Sample {
    const ax = this.aspect;
    const X = (i: number) => -lm[i].x * ax; // flip so + is the player's right
    const Y = (i: number) => -lm[i].y; // + is up
    const hips = vis(lm[LH]) > 0.55 && vis(lm[RH]) > 0.55 && lm[LH].y < 1.02 && lm[RH].y < 1.02;
    const sx = (X(LS) + X(RS)) / 2, sy = (Y(LS) + Y(RS)) / 2;
    const hx = (X(LH) + X(RH)) / 2, hy = (Y(LH) + Y(RH)) / 2;
    const sw = Math.hypot(X(LS) - X(RS), Y(LS) - Y(RS));
    return {
      sx, sy, hx, hy, nx: X(NOSE), ny: Y(NOSE), sw, hips,
      torso: Math.hypot(sx - hx, sy - hy),
      shoulderRoll: Math.atan2(Y(LS) - Y(RS), Math.max(0.02, X(RS) - X(LS))),
      headRoll: Math.atan2(X(NOSE) - sx, Math.max(0.02, Y(NOSE) - sy)),
    };
  }

  private frameHint(lm: Landmark[], s: Sample): FrameHint {
    if (vis(lm[LS]) < 0.5 || vis(lm[RS]) < 0.5) return 'none';
    if (s.sw > 0.62) return 'close';
    if (s.sw < 0.07) return 'far';
    const cx = (lm[LS].x + lm[RS].x) / 2;
    if (cx < 0.2 || cx > 0.8) return 'off-center';
    return 'ok';
  }

  update(lm: Landmark[] | null, world: Landmark[] | null, t: number) {
    const dt = clamp(t - this.lastT, 0.004, 0.2);
    this.lastT = t;
    const st = this.state;
    if (!lm || vis(lm[LS]) < 0.35 || vis(lm[RS]) < 0.35) {
      this.lostSince ||= t;
      this.hint = 'none';
      this.cursor = null;
      if (t - this.lostSince > 0.5) { st.tracked = false; st.steer *= 0.9; st.crouch *= 0.9; }
      return;
    }
    this.lostSince = 0;
    st.tracked = true;
    const s = this.last = this.measure(lm);
    this.hint = this.frameHint(lm, s);
    if (!this.base) this.calibrate(s, dt);
    else this.controls(s, t, dt);
    this.hands(lm, s, dt);
    if (world) this.limbs(world, lm, dt);
  }

  private calibrate(s: Sample, dt: number) {
    if (this.hint !== 'ok') { this.samples = []; this.calibration = 0; return; }
    const first = this.samples[0];
    if (first && Math.hypot(s.sx - first.sx, s.sy - first.sy) > first.sw * 0.35) { this.samples = []; this.calibration = 0; return; }
    this.samples.push(s);
    this.calibration = clamp(this.calibration + dt / 1.6);
    if (this.calibration < 1 || this.samples.length < 6) return;
    const m = (f: (x: Sample) => number) => median(this.samples.map(f));
    const hips = this.samples.filter((x) => x.hips).length > this.samples.length * 0.7;
    this.seated = !hips;
    // Shoulder width is unreliable when the player stands side-on, so prefer torso length.
    const scale = hips ? Math.max(m((x) => x.torso), m((x) => x.sw) * 0.9) : m((x) => x.sw) * 1.35;
    this.base = {
      sx: m((x) => x.sx), sy: m((x) => x.sy), ny: m((x) => x.ny), scale, hips,
      angle: hips ? m((x) => Math.atan2(x.sx - x.hx, x.sy - x.hy)) : m((x) => x.headRoll),
    };
    this.hist = [];
  }

  private controls(s: Sample, t: number, dt: number) {
    const b = this.base!, st = this.state;
    const shift = (s.sx - b.sx) / b.scale;
    let raw: number, roll: number;
    if (b.hips && s.hips) {
      roll = Math.atan2(s.sx - s.hx, s.sy - s.hy) - b.angle;
      raw = roll / 0.42 + clamp(shift, -0.9, 0.9) * 0.45;
    } else {
      roll = s.shoulderRoll;
      raw = roll / 0.5 + clamp(shift, -1, 1) * 1.1 + (s.headRoll - (b.hips ? 0 : b.angle)) * 0.5;
    }
    this.tilt = clamp(roll, -0.8, 0.8);
    raw *= this.sensitivity;
    const mag = Math.abs(raw);
    const curved = Math.sign(raw) * clamp((mag - 0.1) / 0.9) ** 1.15;
    st.steer = clamp(this.fSteer.next(curved, dt), -1, 1);
    st.roll = clamp(this.fRoll.next(roll, dt), -0.9, 0.9);

    const drop = (b.sy - s.sy) / b.scale;
    st.crouch = clamp(this.fCrouch.next(smooth(0.13, this.seated ? 0.42 : 0.52, drop), dt));

    // Jump: shoulders moving up fast AND clearly above standing height.
    this.hist.push({ t, y: s.sy, roll });
    while (this.hist.length > 2 && t - this.hist[0].t > 0.14) this.hist.shift();
    const h0 = this.hist[0];
    const vy = t > h0.t ? (s.sy - h0.y) / (t - h0.t) / b.scale : 0;
    if (st.crouch > 0.55) this.lastDeep = t;
    // Swinging from one lean to the other also lifts the shoulders; that is not a hop.
    const swing = Math.abs(roll - h0.roll) > 0.22;
    const hop = !swing && -drop > 0.09 && vy > 0.75;
    const pop = (this.seated || this.softJump) && t - this.lastDeep < 0.45 && st.crouch < 0.3 && vy > 0.9;
    if ((hop || pop) && t - this.lastJump > 0.65) { st.jump = true; this.lastJump = t; this.lastDeep = -9; }

    // People wander while they play. Re-centre slowly, only while standing neutral.
    if (Math.abs(st.steer) < 0.18 && Math.abs(drop) < 0.12) {
      const k = 1 - Math.exp(-dt / 7);
      b.sx += (s.sx - b.sx) * k;
      b.sy += (s.sy - b.sy) * k;
    }
  }

  private hands(lm: Landmark[], s: Sample, dt: number) {
    const st = this.state, ax = this.aspect;
    const scale = this.base?.scale ?? (s.hips ? s.torso : s.sw * 1.35);
    // Height is measured along the leaning torso, so carving with open arms is not a raised hand.
    const sin = Math.sin(this.tilt), cos = Math.cos(this.tilt), along = (x: number, y: number) => (x - s.sx) * sin + (y - s.sy) * cos, head = along(s.nx, s.ny);
    const up = (w: number, was: boolean) => vis(lm[w]) > 0.4 && along(-lm[w].x * ax, -lm[w].y) - head > scale * (was ? 0.02 : 0.14);
    st.leftUp = up(LW, st.leftUp);
    st.rightUp = up(RW, st.rightUp);
    const out = (w: number, sh: number) =>
      vis(lm[w]) > 0.4 && Math.abs(lm[w].x - lm[sh].x) * ax > scale * 0.72 && Math.abs(lm[w].y - lm[sh].y) < scale * 0.42;
    st.spread = out(LW, LS) && out(RW, RS);

    // Menu pointer: the raised hand moves inside a comfortable box beside the shoulder.
    const far = (w: number) => Math.abs(-lm[w].x * ax - s.sx) > scale * 1.3; // an arm held straight out is a pose, not a pointer
    const reach = (w: number, e: number) => (!st.spread && !far(w) && vis(lm[w]) > 0.5 && -lm[w].y > s.sy - scale * 0.45 && lm[w].y < lm[e].y + scale * 0.1 ? -lm[w].y : -Infinity);
    const l = reach(LW, LE), r = reach(RW, RE);
    if (l === -Infinity && r === -Infinity) { this.cursor = null; this.cursorHand = null; this.fCx.reset(); this.fCy.reset(); return; }
    const want = r >= l ? 'R' : 'L';
    if (!this.cursorHand || (this.cursorHand === 'R' ? r : l) === -Infinity || Math.abs(r - l) > scale * 0.35) {
      if (this.cursorHand !== want) { this.fCx.reset(); this.fCy.reset(); }
      this.cursorHand = want;
    }
    const right = this.cursorHand === 'R';
    const w = lm[right ? RW : LW], sh = lm[right ? RS : LS];
    const dx = (-(w.x - sh.x) * ax) / scale, dy = (w.y - sh.y) / scale;
    const x = clamp(0.5 + (dx - (right ? 0.3 : -0.3)) / 1.25);
    const y = clamp((dy + 0.95) / 1.15);
    this.cursor = { x: clamp(this.fCx.next(x, dt)), y: clamp(this.fCy.next(y, dt)) };
  }

  private limbs(w: Landmark[], lm: Landmark[], dt: number) {
    // Player faces the camera, rider is seen from behind: a half turn about the
    // vertical axis, which keeps the player's right on the rider's right.
    let k = 0;
    const rest = restArms();
    const dir = (a: number, b: number, fallback: V3): V3 => {
      const ok = vis(lm[a]) > 0.35 && vis(lm[b]) > 0.3;
      let v: V3 = ok ? [-(w[b].x - w[a].x), -(w[b].y - w[a].y), (w[b].z - w[a].z) * 0.7] : fallback;
      const n = Math.hypot(...v) || 1;
      v = v.map((c) => this.fArms[k++].next(c / n, dt)) as V3;
      const m = Math.hypot(...v) || 1;
      return [v[0] / m, v[1] / m, v[2] / m];
    };
    this.state.arms = { lu: dir(LS, LE, rest.lu), ll: dir(LE, LW, rest.ll), ru: dir(RS, RE, rest.ru), rl: dir(RE, RW, rest.rl) };
  }
}
