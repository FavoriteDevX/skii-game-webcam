import { neutralMotion, type MotionState, type V3 } from './types';

/** Keyboard stand-in for the body, for testing and for players who cannot use a camera. */
export class Keyboard {
  readonly keys = new Set<string>();
  readonly state: MotionState = neutralMotion();
  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') this.state.jump = true;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }
  update(dt: number) {
    const k = (...c: string[]) => c.some((x) => this.keys.has(x));
    const s = this.state, r = 1 - Math.exp(-9 * dt);
    const steer = (k('ArrowRight', 'KeyD') ? 1 : 0) - (k('ArrowLeft', 'KeyA') ? 1 : 0);
    s.steer += (steer - s.steer) * r;
    s.crouch += ((k('ArrowDown', 'KeyS') ? 1 : 0) - s.crouch) * r;
    s.leftUp = k('KeyQ', 'ArrowUp', 'KeyW');
    s.rightUp = k('KeyE', 'ArrowUp', 'KeyW');
    s.spread = k('KeyT', 'ShiftLeft');
    s.roll = s.steer * 0.45;
    s.tracked = true;
    s.arms = poseArms(s, s.arms, r);
  }
}

/** Plausible arm directions for riders that have no real body behind them (keyboard, rivals). */
export function poseArms(s: { steer: number; leftUp: boolean; rightUp: boolean; spread: boolean }, prev: MotionState['arms'], r: number): MotionState['arms'] {
  const side = (sg: number, up: boolean): [V3, V3] => up ? [[0.35 * sg, 0.93, -0.1], [0.05 * sg, 0.98, -0.15]]
    : s.spread ? [[0.99 * sg, 0.08, 0], [0.99 * sg, 0.12, -0.1]]
      : [[0.66 * sg, -0.62 - 0.35 * s.steer * sg, -0.12], [0.62 * sg, -0.2 - 0.4 * s.steer * sg, -0.66]];
  const [lu, ll] = side(-1, s.leftUp), [ru, rl] = side(1, s.rightUp);
  const mix = (a: V3, b: V3): V3 => {
    const v = a.map((c, i) => c + (b[i] - c) * r) as V3, n = Math.hypot(...v) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  return { lu: mix(prev.lu, lu), ll: mix(prev.ll, ll), ru: mix(prev.ru, ru), rl: mix(prev.rl, rl) };
}
