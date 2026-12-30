import * as THREE from 'three';
import { clamp, damp, noise2 } from '../core/math';
import type { Outfit, Season } from '../game/levels';
import { restArms, type V3 } from '../motion/types';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

export interface RiderPose {
  pos: THREE.Vector3; normal: THREE.Vector3; yaw: number; lean: number; roll: number; crouch: number; spin: number; flip: number;
  arms: { lu: V3; ll: V3; ru: V3; rl: V3 };
  mode: 'ride' | 'air' | 'grind' | 'crash'; crashT: number; speed: number; d: number; offPiste: number; airT: number; trick: boolean; grab: boolean; ducking: number;
}
export const idlePose = (): RiderPose => ({
  pos: V(), normal: V(0, 1, 0), yaw: 0, lean: 0, roll: 0, crouch: 0, spin: 0, flip: 0, arms: restArms(), mode: 'ride', crashT: 0, speed: 0, d: 0, offPiste: 0, airT: 0, trick: false, grab: false, ducking: 0,
});

/**
 * One soft lump of body on a spring. It is pushed by whatever the skeleton does:
 * landings, road seams, hard turns and crashes all arrive as velocity changes.
 */
class Wobble {
  readonly off = V();
  private vel = V();
  constructor(readonly node: THREE.Object3D, private home: THREE.Vector3, private freq: number, private damping: number, private gain: number, private limit: number) {}
  /** dv: velocity change of the skeleton in the lump's own frame, in m/s */
  update(dv: THREE.Vector3, dt: number) {
    this.vel.addScaledVector(dv, -this.gain);
    const w = this.freq * Math.PI * 2;
    for (let left = Math.min(dt, 0.05); left > 0; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240);
      this.vel.addScaledVector(this.off, -w * w * h).multiplyScalar(Math.exp(-2 * this.damping * w * h));
      this.off.addScaledVector(this.vel, h);
    }
    const l = this.off.length();
    if (l > this.limit) { this.off.multiplyScalar(this.limit / l); this.vel.multiplyScalar(0.8); }
    this.node.position.copy(this.home).add(this.off);
    // Keep the volume roughly constant: stretch one way, thin out the other.
    const sy = 1 + this.off.y * 1.9, sz = 1 - this.off.z * 1.5, sx = 1 / Math.sqrt(Math.max(0.5, sy * sz));
    this.node.scale.set(sx, sy, sz);
    this.node.rotation.set(this.off.y * 2.2, 0, -this.off.x * 2.6);
  }
}

function boardTexture(colors: [string, string, string], seed: number) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = colors[0]; g.fillRect(0, 0, 128, 512);
  g.fillStyle = colors[1]; g.beginPath(); g.moveTo(0, 120 + seed * 20); g.lineTo(128, 30); g.lineTo(128, 190); g.lineTo(0, 300); g.fill();
  g.fillStyle = colors[2]; g.beginPath(); g.moveTo(0, 330); g.lineTo(128, 220); g.lineTo(128, 262); g.lineTo(0, 372); g.fill();
  g.beginPath(); g.arc(64, 430, 34, 0, 7); g.fill(); g.fillStyle = colors[1]; g.beginPath(); g.arc(64, 430, 18, 0, 7); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

const loft = (profile: [number, number][], depth: number) => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 22).scale(1, 1, depth);

/** A fully procedural rider: snowboarder in winter, a big shirtless skater in summer. */
export class Rider {
  readonly root = new THREE.Group();
  /** World-space parts (scarf) */
  readonly loose = new THREE.Group();
  private body = new THREE.Group();
  private board = new THREE.Group();
  private torso = new THREE.Group();
  private hips = new THREE.Group();
  private head = new THREE.Group();
  private limbs: Record<string, THREE.Mesh> = {};
  private hands: THREE.Mesh[] = [];
  private feet: THREE.Object3D[] = [];
  private wheels: THREE.Mesh[] = [];
  private wobbles: Wobble[] = [];
  private lastPos = V(); private lastVel = V(); private primed = false;
  private crouch = 0; private lean = 0; private time = Math.random() * 9; private rough = 0; private kick = 0; private lastJoint = 0;
  private scarf: { p: THREE.Vector3[]; o: THREE.Vector3[]; geo: THREE.BufferGeometry } | null = null;
  private readonly summer: boolean;
  private readonly mats: THREE.Material[] = [];
  readonly headWorld = V();

  constructor(season: Season, o: Outfit, colors: [string, string, string], ghost = false) {
    this.summer = season === 'summer';
    this.root.add(this.body);
    this.body.add(this.board, this.torso, this.hips, this.head);
    this.buildBoard(colors, o);
    if (this.summer) this.buildSkater(o); else this.buildSnowboarder(o);
    this.root.traverse((m) => { if (m instanceof THREE.Mesh) { m.castShadow = !ghost; m.receiveShadow = !ghost; } });
    if (ghost) {
      const g = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.2, depthWrite: false });
      this.root.traverse((m) => { if (m instanceof THREE.Mesh) m.material = g; });
      this.loose.visible = false;
      this.mats.push(g);
    }
  }

  private mat(color: number, roughness = 0.8, extra: THREE.MeshPhysicalMaterialParameters = {}) {
    const m = new THREE.MeshPhysicalMaterial({ color, roughness, ...extra }); this.mats.push(m); return m;
  }
  private limb(name: string, r: number, len: number, m: THREE.Material, r2 = r) {
    const g = new THREE.CapsuleGeometry(r, len, 5, 14), p = g.attributes.position;
    if (r2 !== r) for (let i = 0; i < p.count; i++) { const f = clamp(p.getY(i) / len + 0.5), s = (r2 + (r - r2) * f) / r; p.setX(i, p.getX(i) * s); p.setZ(i, p.getZ(i) * s); }
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, m); this.limbs[name] = mesh; this.body.add(mesh); return mesh;
  }

  private buildBoard(colors: [string, string, string], o: Outfit) {
    const s = this.summer, L = s ? 1.08 : 1.58, W = s ? 0.27 : 0.29;
    const g = new THREE.BoxGeometry(W, s ? 0.022 : 0.026, L, 10, 1, 36), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = (p.getZ(i) / L) * 2, a = Math.abs(t);
      const round = Math.sqrt(Math.max(0, 1 - (a > 0.7 ? ((a - 0.7) / 0.3) ** 2 : 0))), waist = s ? 1 : 1 - 0.13 * (1 - Math.min(1, a / 0.7) ** 2);
      p.setX(i, p.getX(i) * round * waist);
      p.setY(i, p.getY(i) + (a > 0.66 ? ((a - 0.66) / 0.34) ** 1.7 * (s ? 0.1 : 0.13) : 0));
    }
    g.computeVertexNormals();
    const tex = boardTexture(colors, colors[0].charCodeAt(2) % 5), art = this.mat(0xffffff, 0.3, { map: tex, clearcoat: 0.8 }), edge = this.mat(0x30343a, 0.4), grip = this.mat(0x17191d, 0.95);
    const deck = new THREE.Mesh(g, [edge, edge, s ? grip : art, art, edge, edge]);
    deck.position.y = s ? 0.115 : 0.02;
    this.board.add(deck);
    if (s) {
      const truck = this.mat(0xb9bfc7, 0.35, { metalness: 0.8 }), wheel = this.mat(new THREE.Color(colors[1]).getHex(), 0.5);
      for (const z of [-0.33, 0.33]) {
        const t = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.07), truck); t.position.set(0, 0.07, z); this.board.add(t);
        for (const x of [-0.115, 0.115]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 14).rotateZ(Math.PI / 2), wheel); w.position.set(x, 0.045, z); this.board.add(w); this.wheels.push(w); }
      }
    } else {
      const bind = this.mat(0x22272e, 0.6);
      for (const z of [-0.27, 0.27]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 0.14), bind); b.position.set(0, 0.05, z); this.board.add(b); const h = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.13), bind); h.position.set(-0.13, 0.14, z); h.rotation.z = 0.16; this.board.add(h); }
    }
    const shoe = this.mat(s ? 0xf4f1ea : o.panel, 0.75), sole = this.mat(s ? 0xff4a1c : 0x15181c, 0.8);
    for (let i = 0; i < 2; i++) {
      const f = new THREE.Group(), b = new THREE.Mesh(new THREE.CapsuleGeometry(s ? 0.062 : 0.075, 0.16, 5, 12).rotateZ(Math.PI / 2), shoe), l = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.035, 0.12), sole);
      b.position.set(0.03, 0.06, 0); l.position.set(0.03, 0.012, 0); f.add(b, l);
      if (!s) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.085, 0.2, 12), shoe); c.position.set(-0.04, 0.16, 0); f.add(c); }
      this.feet.push(f); this.body.add(f);
    }
  }

  private addHead(skin: THREE.Material, r: number) {
    const h = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 18).scale(0.92, 1.08, 1), skin); h.position.y = 0.14; this.head.add(h);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.52, r * 0.6, 0.12, 12), skin); this.head.add(neck);
  }

  private buildSnowboarder(o: Outfit) {
    const jacket = this.mat(o.jacket, 0.72, { sheen: 0.6, sheenRoughness: 0.5 }), panel = this.mat(o.panel, 0.75), pants = this.mat(o.pants, 0.82), skin = this.mat(0xd59f78, 0.6), glove = this.mat(0x1a1f26, 0.7), shell = this.mat(o.helmet, 0.28, { clearcoat: 0.9 });
    this.torso.add(new THREE.Mesh(loft([[0.165, -0.06], [0.215, -0.04], [0.212, 0.08], [0.2, 0.2], [0.222, 0.36], [0.215, 0.44], [0.15, 0.53], [0.085, 0.57]], 0.76), jacket));
    // Quilting: soft rings that catch the light
    for (const [y, r] of [[0.06, 0.208], [0.2, 0.198], [0.33, 0.217]]) { const q = new THREE.Mesh(new THREE.TorusGeometry(r, 0.014, 6, 28).rotateX(Math.PI / 2).scale(1, 1, 0.77), panel); q.position.y = y; this.torso.add(q); }
    const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.17, 5, 14).scale(1.05, 1, 0.62), panel); pack.position.set(0, 0.29, 0.19); this.torso.add(pack);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.03, 0.02), jacket); strap.position.set(0, 0.3, 0.262); this.torso.add(strap);
    const hood = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.05, 8, 20).rotateX(1.25), jacket); hood.position.set(0, 0.54, 0.05); this.torso.add(hood);
    this.hips.add(new THREE.Mesh(loft([[0.02, -0.15], [0.14, -0.13], [0.185, -0.03], [0.175, 0.07], [0.15, 0.1]], 0.82), pants));
    for (const s of ['L', 'R']) { this.limb('thigh' + s, 0.112, 0.34, pants, 0.095); this.limb('shin' + s, 0.098, 0.32, pants, 0.09); this.limb('arm' + s, 0.08, 0.23, jacket, 0.07); this.limb('fore' + s, 0.07, 0.2, jacket, 0.058); }
    for (let i = 0; i < 2; i++) { const h = new THREE.Mesh(new THREE.SphereGeometry(0.068, 14, 12).scale(0.9, 1.25, 0.9), glove); this.hands.push(h); this.body.add(h); }
    this.addHead(skin, 0.112);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.146, 28, 18, 0, 7, 0, 1.85).scale(0.96, 1.06, 1.08), shell); helm.position.set(0, 0.155, 0.012); helm.rotation.x = 0.22; this.head.add(helm);
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.02, 0.17), panel); vent.position.set(0, 0.308, 0.03); this.head.add(vent);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.143, 0.017, 8, 30).rotateX(Math.PI / 2).scale(1, 1.6, 1.08), glove); band.position.y = 0.155; this.head.add(band);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.128, 22, 12, Math.PI * 1.17, Math.PI * 0.66, 1.15, 0.78), this.mat(o.lens, 0.08, { metalness: 0.7, clearcoat: 1, side: THREE.DoubleSide })); lens.position.set(0, 0.15, -0.02); this.head.add(lens);
    this.addScarf(o.scarf);
  }

  private buildSkater(o: Outfit) {
    const skin = this.mat(0xd9966c, 0.55, { sheen: 0.4, sheenColor: new THREE.Color(0xffb08a) }), rosy = this.mat(0xb0624c, 0.6), shorts = this.mat(o.jacket, 0.8), trim = this.mat(o.scarf, 0.8), hair = this.mat(0x3a2519, 0.9), sock = this.mat(0xf6f3ec, 0.9), gold = this.mat(0xffc93d, 0.25, { metalness: 0.9 });
    this.torso.add(new THREE.Mesh(loft([[0.2, -0.08], [0.272, -0.02], [0.285, 0.1], [0.262, 0.24], [0.258, 0.36], [0.225, 0.46], [0.15, 0.54], [0.09, 0.58]], 0.84), skin));
    const lump = (x: number, y: number, z: number, r: number, sc: V3, f: number, damping: number, gain: number, limit: number) => {
      const n = new THREE.Group(); n.add(new THREE.Mesh(new THREE.SphereGeometry(r, 24, 18).scale(...sc), skin)); this.torso.add(n);
      this.wobbles.push(new Wobble(n, V(x, y, z), f, damping, gain, limit)); return n;
    };
    // Belly first, then chest, love handles and lower back: each with its own rhythm.
    const belly = lump(0, 0.1, -0.13, 0.262, [1.02, 0.86, 0.94], 1.75, 0.13, 0.62, 0.13);
    const navel = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.009, 6, 12), rosy); navel.position.set(0, -0.02, -0.245); belly.add(navel);
    for (const s of [-1, 1]) {
      const chest = lump(s * 0.115, 0.365, -0.155, 0.118, [1.08, 0.82, 0.8], 2.5, 0.11, 0.5, 0.085);
      const nip = new THREE.Mesh(new THREE.SphereGeometry(0.02, 10, 8).scale(1, 1, 0.45), rosy); nip.position.set(s * 0.025, -0.03, -0.091); chest.add(nip);
      lump(s * 0.225, 0.03, 0.02, 0.1, [0.8, 0.85, 1.2], 2.2, 0.14, 0.4, 0.06);
      lump(s * 0.105, 0.2, 0.17, 0.12, [1.15, 0.62, 0.55], 2.4, 0.14, 0.34, 0.05);
    }
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.011, 6, 30).rotateX(Math.PI / 2 - 0.38), gold); chain.position.set(0, 0.5, -0.03); this.torso.add(chain);
    this.hips.add(new THREE.Mesh(loft([[0.02, -0.2], [0.2, -0.18], [0.27, -0.06], [0.275, 0.03], [0.255, 0.06]], 0.86), shorts));
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.262, 0.02, 8, 30).rotateX(Math.PI / 2).scale(1, 1, 0.86), trim); belt.position.y = 0.045; this.hips.add(belt);
    for (const s of ['L', 'R']) {
      this.limb('thigh' + s, 0.15, 0.3, shorts, 0.142); this.limb('shin' + s, 0.095, 0.33, skin, 0.064);
      const k = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.078, 0.12, 14), sock); k.position.y = -0.15; this.limbs['shin' + s].add(k);
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.146, 0.014, 6, 20).rotateX(Math.PI / 2), trim); cuff.position.y = -0.15; this.limbs['thigh' + s].add(cuff);
      this.limb('arm' + s, 0.092, 0.22, skin, 0.074); this.limb('fore' + s, 0.074, 0.2, skin, 0.05);
      const wb = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 14), trim); wb.position.y = -0.09; this.limbs['fore' + s].add(wb);
    }
    for (let i = 0; i < 2; i++) { const h = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 12).scale(0.8, 1.3, 0.95), skin); this.hands.push(h); this.body.add(h); }
    this.addHead(skin, 0.128);
    const chin = new THREE.Group(); chin.add(new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 12).scale(1.1, 0.6, 0.9), skin)); this.head.add(chin);
    this.wobbles.push(new Wobble(chin, V(0, 0.04, -0.055), 3, 0.12, 0.25, 0.03));
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.139, 24, 14, 0, 7, 0, 1.45).scale(0.97, 1.02, 1.05), trim); cap.position.y = 0.17; this.head.add(cap);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.016, 20, 1, false, -1.25, 2.5).scale(1, 1, 1.25), trim); brim.position.set(0, 0.185, 0.085); brim.rotation.x = 0.18; this.head.add(brim);
    const back = new THREE.Mesh(new THREE.SphereGeometry(0.132, 20, 12).scale(0.96, 0.72, 1), hair); back.position.set(0, 0.125, 0.014); this.head.add(back);
    const shades = this.mat(0x101216, 0.12, { clearcoat: 1 });
    for (const s of [-1, 1]) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.043, 14, 10).scale(1, 0.75, 0.35), shades); l.position.set(s * 0.05, 0.165, -0.123); this.head.add(l); const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.05, 4, 8).rotateZ(1.57 + s * 0.35), hair); m.position.set(s * 0.034, 0.095, -0.127); this.head.add(m); }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), rosy); nose.position.set(0, 0.13, -0.137); this.head.add(nose);
  }

  private addScarf(color: number) {
    const N = 9, geo = new THREE.BufferGeometry(), idx: number[] = [];
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3));
    for (let i = 0; i < N - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    geo.setIndex(idx);
    const m = new THREE.Mesh(geo, this.mat(color, 0.9, { side: THREE.DoubleSide })); m.frustumCulled = false; m.castShadow = true;
    this.loose.add(m);
    this.scarf = { p: Array.from({ length: N }, () => V()), o: Array.from({ length: N }, () => V()), geo };
  }

  /** Teleport without the soft parts reacting */
  reset() { this.primed = false; }

  private span(name: string, a: THREE.Vector3, b: THREE.Vector3) {
    const m = this.limbs[name];
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(UP, V().subVectors(a, b).normalize());
  }

  update(p: RiderPose, dt: number) {
    this.time += dt;
    const air = p.mode === 'air', crash = p.mode === 'crash';
    this.crouch = damp(this.crouch, clamp(p.crouch + p.ducking), 14, dt);
    this.lean = damp(this.lean, p.lean, 12, dt);

    // Road texture: constant chatter plus a seam in the surface every nine metres
    let jolt = 0;
    if (!air && !crash && p.speed > 1) {
      const k = this.summer ? 1 : 0.4;
      this.rough = noise2(p.d * 1.3, 0.5) * (0.007 + p.offPiste * 0.045) * k * Math.min(1, p.speed / 15);
      const seam = Math.floor(p.d / 9);
      if (seam !== this.lastJoint) { this.lastJoint = seam; if (this.summer) jolt = 0.55 + p.offPiste + Math.min(0.6, p.speed / 60); }
    } else this.rough = 0;

    this.root.position.copy(p.pos); this.root.position.y += this.rough;
    const align = new THREE.Quaternion().setFromUnitVectors(UP, p.normal);
    this.root.quaternion.copy(align).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -p.yaw, 0)));

    // Whole-body rotation about the hips: carving lean, spins, flips and tumbles
    const pivot = 0.85, rot = new THREE.Quaternion();
    if (crash) { const k = Math.max(0, 1 - p.crashT / 1.25); rot.setFromEuler(new THREE.Euler(-Math.min(1, p.crashT * 2.2) * Math.PI * 2 * (1 - k * 0.4) - (p.crashT < 1.2 ? 1.2 : 1.2 * (1.55 - p.crashT) / 0.35), Math.sin(p.crashT * 7) * k, p.crashT * 3 * k)); }
    else rot.setFromEuler(new THREE.Euler(p.flip, -p.spin, air ? -this.lean * 0.35 : 0, 'YXZ'));
    this.body.quaternion.copy(rot);
    const lift = air || crash ? pivot : 0;
    this.body.position.set(0, lift, 0).add(V(0, -lift, 0).applyQuaternion(rot));
    if (crash) this.body.position.y = Math.max(this.body.position.y - 0.45 * Math.min(1, p.crashT * 3), -0.2);
    const edge = air || crash ? 0 : -this.lean * (this.summer ? 0.42 : 0.62);
    this.body.rotateZ(edge);

    const c = this.crouch, tuckAir = air ? 0.16 + (p.grab ? 0.22 : 0) + (p.trick ? 0.14 : 0) : 0;
    // Plain skate hops get a kickflip
    this.kick = this.summer && air && !p.trick && !p.grab && p.airT < 0.62 ? Math.min(1, p.airT / 0.55) : 0;
    this.board.position.y = tuckAir + (this.kick ? Math.sin(this.kick * Math.PI) * -0.08 : 0);
    this.board.rotation.set(0, 0, this.kick * Math.PI * 2);
    for (const w of this.wheels) w.rotation.x -= (p.speed / 0.045) * dt * 0.25;
    const foot = (this.summer ? 0.14 : 0.07) + tuckAir, stance = this.summer ? 0.26 : 0.27;
    const breathe = Math.sin(this.time * 2.1) * 0.006;
    const hipH = (this.summer ? 0.84 : 0.87) - c * 0.36 - Math.abs(this.lean) * 0.07 + breathe + this.rough * -0.6 + tuckAir * 0.25;
    const P = V(-0.05 - c * 0.12, hipH, 0.03 + c * 0.02);
    const hipYaw = this.summer ? -1.15 : -0.95, chestYaw = this.summer ? -0.86 : -0.42;
    const flail = crash ? Math.max(0, 1.3 - p.crashT) : 0;
    const spineLean = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1 - c * 0.62, 0, -p.roll * 0.75 + this.lean * 0.12 + Math.sin(this.time * 17) * 0.2 * flail));
    const chestQ = spineLean.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, chestYaw));
    this.torso.position.copy(P); this.torso.quaternion.copy(chestQ);
    this.hips.position.copy(P); this.hips.quaternion.setFromEuler(new THREE.Euler(-c * 0.2, hipYaw, 0));
    const tip = V(0, 0.565, 0).applyQuaternion(chestQ).add(P);
    this.head.position.copy(tip);
    this.head.quaternion.setFromEuler(new THREE.Euler(0.06 + c * 0.12, -0.12 - this.lean * 0.3, -p.roll * 0.4 + this.lean * 0.18));

    // Legs: feet stay on the board, knees bend towards the toes
    const hw = this.summer ? 0.12 : 0.095, l1 = 0.43, l2 = 0.43;
    [['L', -1], ['R', 1]].forEach(([s, sg], i) => {
      const z = (sg as number) * stance, hip = V((sg as number) * hw, -0.08, 0).applyEuler(new THREE.Euler(0, hipYaw, 0)).add(P);
      const F = V(-0.01, foot, z); this.feet[i].position.set(0, foot - (this.summer ? 0.01 : 0), z); this.feet[i].rotation.y = i ? -0.12 : 0.22;
      const ankle = F.clone().add(V(-0.03, 0.12, 0));
      const dir = V().subVectors(ankle, hip), D = clamp(dir.length(), 0.12, l1 + l2 - 0.002); dir.normalize();
      const a = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
      const pole = V(1, 0.15, (sg as number) * 0.55); pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const knee = hip.clone().addScaledVector(dir, a).addScaledVector(pole, h);
      this.span('thigh' + s, hip, knee); this.span('shin' + s, knee, ankle);
    });

    // Arms copy the player's own arms directly
    const sw = this.summer ? 0.27 : 0.21, rollQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-c * 0.25, 0, 0));
    [['L', -1, p.arms.lu, p.arms.ll], ['R', 1, p.arms.ru, p.arms.rl]].forEach(([s, sg, u, l], i) => {
      const sh = V((sg as number) * sw, 0.445, 0).applyQuaternion(spineLean.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, chestYaw * 0.6))).add(P);
      const ud = V(...(u as V3)).applyQuaternion(rollQ), ld = V(...(l as V3)).applyQuaternion(rollQ);
      if (flail) { ud.add(V(Math.sin(this.time * 19 + i * 2), Math.cos(this.time * 23 + i), Math.sin(this.time * 15)).multiplyScalar(flail)).normalize(); ld.add(V(Math.cos(this.time * 21), Math.sin(this.time * 18 + i * 3), 0).multiplyScalar(flail)).normalize(); }
      const el = sh.clone().addScaledVector(ud, 0.29), wr = el.clone().addScaledVector(ld, 0.26);
      this.span('arm' + s, sh, el); this.span('fore' + s, el, wr);
      this.hands[i].position.copy(wr).addScaledVector(ld, 0.06); this.hands[i].quaternion.setFromUnitVectors(UP, ld);
    });

    this.root.updateMatrixWorld(true);
    this.torso.getWorldPosition(_a);
    this.head.getWorldPosition(this.headWorld);
    this.soft(_a, jolt, dt);
    if (this.scarf) this.updateScarf(dt);
  }

  private soft(at: THREE.Vector3, jolt: number, dt: number) {
    if (!this.primed) { this.lastPos.copy(at); this.lastVel.set(0, 0, 0); this.scarf?.p.forEach((q, i) => { q.copy(at); this.scarf!.o[i].copy(at); }); this.primed = true; return; }
    if (dt <= 0) return;
    const vel = V().subVectors(at, this.lastPos).divideScalar(dt), dv = V().subVectors(vel, this.lastVel);
    if (this.lastVel.lengthSq() === 0) dv.set(0, 0, 0);
    this.lastPos.copy(at); this.lastVel.copy(vel);
    dv.y += jolt;
    dv.clampLength(0, 5);
    if (!this.wobbles.length) return;
    this.torso.getWorldQuaternion(_q).invert(); dv.applyQuaternion(_q);
    for (const w of this.wobbles) w.update(dv, dt);
  }
  /** Current belly displacement in metres, for tests and the menu */
  get wobble() { return this.wobbles[0]?.off.length() ?? 0; }

  private updateScarf(dt: number) {
    const s = this.scarf!, h = Math.min(dt, 1 / 30), seg = 0.085;
    const anchor = V(0.02, 0.54, 0.1).applyMatrix4(this.torso.matrixWorld);
    s.p[0].copy(anchor);
    for (let i = 1; i < s.p.length; i++) {
      const p = s.p[i], o = s.o[i], vx = p.clone().sub(o).multiplyScalar(0.92); o.copy(p); p.add(vx.clampLength(0, 1.5));
      p.y -= 4 * h * h; p.x += Math.sin(this.time * 11 + i * 0.9) * 0.006; p.y += Math.cos(this.time * 9 + i * 1.1) * 0.005; p.z += 9 * h * h;
    }
    for (let k = 0; k < 4; k++) for (let i = 1; i < s.p.length; i++) { const a = s.p[i - 1], b = s.p[i], d = V().subVectors(b, a), l = d.length() || 1; b.copy(a).addScaledVector(d, seg / l); }
    const pos = s.geo.attributes.position as THREE.BufferAttribute;
    s.p.forEach((q, i) => { const w = 0.05 + i * 0.003, t = Math.sin(this.time * 6 + i * 0.7) * 0.02; pos.setXYZ(i * 2, q.x + t, q.y + w, q.z); pos.setXYZ(i * 2 + 1, q.x - t, q.y - w, q.z); });
    pos.needsUpdate = true; s.geo.computeVertexNormals();
  }

  dispose() {
    for (const g of [this.root, this.loose]) g.traverse((m) => { if (m instanceof THREE.Mesh) m.geometry.dispose(); });
    for (const m of this.mats) { (m as THREE.MeshPhysicalMaterial).map?.dispose(); m.dispose(); }
  }
}
const _a = V(), _q = new THREE.Quaternion();
