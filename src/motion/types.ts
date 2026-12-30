export interface Landmark { x: number; y: number; z: number; visibility?: number }
export type V3 = [number, number, number];

/** Everything the game needs to know about the player's body this frame. */
export interface MotionState {
  /** -1 (player's left) .. 1 (player's right) */
  steer: number;
  /** 0 standing .. 1 deep crouch */
  crouch: number;
  leftUp: boolean;
  rightUp: boolean;
  /** both arms stretched out sideways */
  spread: boolean;
  /** Set for one frame when the player hops. Consumed by the game. */
  jump: boolean;
  /** Torso roll in radians, for the avatar */
  roll: number;
  /** Limb directions in rider space (x right, y up, -z downhill) */
  arms: { lu: V3; ll: V3; ru: V3; rl: V3 };
  tracked: boolean;
}

export const restArms = () => ({
  lu: [-0.62, -0.7, -0.25] as V3, ll: [-0.35, -0.35, -0.85] as V3,
  ru: [0.62, -0.7, 0.1] as V3, rl: [0.55, -0.25, -0.75] as V3,
});
export const neutralMotion = (): MotionState => ({
  steer: 0, crouch: 0, leftUp: false, rightUp: false, spread: false, jump: false, roll: 0, arms: restArms(), tracked: false,
});
