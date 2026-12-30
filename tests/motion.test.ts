import { expect, it } from 'vitest';
import { Interpreter } from '../src/motion/interpreter';
import type { Landmark } from '../src/motion/types';

type Pose = { lean?: number; drop?: number; up?: 'L' | 'R' | 'both'; tee?: boolean };
/** A stick figure facing the camera. The picture is not mirrored: the player's right is on its left side. */
function figure({ lean = 0, drop = 0, up, tee }: Pose): Landmark[] {
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 })), foot = [0.5, 0.95];
  const put = (i: number, right: number, h: number) => { // offsets from the feet, rotated by the lean, in picture heights
    const x = right * Math.cos(lean) + h * Math.sin(lean), y = -right * Math.sin(lean) + h * Math.cos(lean);
    lm[i] = { x: foot[0] - (x * 3) / 4, y: foot[1] - y, z: 0, visibility: 1 };
  };
  put(0, 0, 0.72 - drop); put(11, -0.09, 0.6 - drop); put(12, 0.09, 0.6 - drop); put(23, -0.06, 0.35 - drop * 0.6); put(24, 0.06, 0.35 - drop * 0.6);
  for (const [e, w, s, k] of [[13, 15, -1, 'L'], [14, 16, 1, 'R']] as const) {
    const raised = up === k || up === 'both';
    put(e, s * (tee ? 0.23 : 0.13), (raised ? 0.7 : tee ? 0.6 : 0.47) - drop); put(w, s * (tee ? 0.37 : 0.13), (raised ? 0.84 : tee ? 0.6 : 0.34) - drop);
  }
  return lm;
}
function ready() {
  const m = new Interpreter(); m.setAspect(4 / 3); let t = 1, jumps = 0;
  const run = (secs: number, p: (k: number) => Pose) => { for (let i = 0, n = secs * 30; i < n; i++) { t += 1 / 30; m.update(figure(p(i / n)), null, t); if (m.state.jump) { jumps++; m.state.jump = false; } } };
  m.startCalibration(); run(2.5, () => ({})); expect(m.base).not.toBeNull();
  return { m, run, get jumps() { return jumps; } };
}
it('leaning to your right steers right, and back again', () => { const q = ready(); q.run(1, () => ({ lean: 0.35 })); expect(q.m.state.steer).toBeGreaterThan(0.6); q.run(1, () => ({ lean: -0.35 })); expect(q.m.state.steer).toBeLessThan(-0.6); expect(q.jumps).toBe(0); });
it('a crouch tucks and is not a jump', () => { const q = ready(); q.run(1, () => ({ drop: 0.16 })); expect(q.m.state.crouch).toBeGreaterThan(0.7); q.run(1, () => ({})); expect(q.m.state.crouch).toBeLessThan(0.1); expect(q.jumps).toBe(0); });
it('one hop is one jump', () => { const q = ready(); q.run(0.45, (k) => ({ drop: -0.11 * Math.sin(k * Math.PI) })); q.run(1, () => ({})); expect(q.jumps).toBe(1); });
it('raised hands are told apart and move the pointer', () => {
  const q = ready(); q.run(0.6, () => ({ up: 'R' })); expect([q.m.state.leftUp, q.m.state.rightUp]).toEqual([false, true]); expect(q.m.cursor).not.toBeNull();
  q.run(0.6, () => ({ up: 'both' })); expect([q.m.state.leftUp, q.m.state.rightUp]).toEqual([true, true]); q.run(0.6, () => ({})); expect(q.m.cursor).toBeNull();
});
it('carving with open arms is neither a raised hand nor a pointer', () => { const q = ready(); q.run(1, () => ({ tee: true, lean: 0.35 })); expect(q.m.state.leftUp || q.m.state.rightUp).toBe(false); expect(q.m.cursor).toBeNull(); expect(q.m.state.spread).toBe(true); });
