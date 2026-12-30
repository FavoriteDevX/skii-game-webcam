import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry } from '../core/math';
import type { Season } from '../game/levels';

type ColorFn = (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color;
type Geo = THREE.BufferGeometry;
const v = new THREE.Vector3(), nv = new THREE.Vector3();
const C = (h: number) => new THREE.Color(h);
const cl = THREE.MathUtils.clamp;

/** Bake a colour into a geometry and flatten it so parts can be merged into one draw call. */
export function paint(g: Geo, color: number | ColorFn, glow = 0): Geo {
  const o = g.index ? g.toNonIndexed() : g;
  o.computeVertexNormals();
  const p = o.attributes.position, nn = o.attributes.normal, col = new Float32Array(p.count * 3), gl = new Float32Array(p.count).fill(glow);
  const fixed = typeof color === 'number' ? C(color) : null;
  for (let i = 0; i < p.count; i++) {
    const c = fixed ?? (color as ColorFn)(v.fromBufferAttribute(p, i), nv.fromBufferAttribute(nn, i));
    col.set([c.r, c.g, c.b], i * 3);
  }
  o.deleteAttribute('uv');
  o.setAttribute('color', new THREE.BufferAttribute(col, 3)); o.setAttribute('glow', new THREE.BufferAttribute(gl, 1));
  return o;
}
export const merge = (...g: Geo[]) => mergeGeometries(g)!;

/** Vertex colours, flat facets, optional self-lit vertices */
export function propMaterial(opts: { spin?: boolean; sway?: boolean; roughness?: number; metalness?: number } = {}) {
  const time = { value: 0 };
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: opts.roughness ?? 0.85, metalness: opts.metalness ?? 0 });
  m.onBeforeCompile = (s) => {
    s.uniforms.time = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow; uniform float time;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n vGlow=glow;
        ${opts.spin ? 'float sa=time*3.2+instanceMatrix[3].z*.35; transformed.xz=mat2(cos(sa),-sin(sa),sin(sa),cos(sa))*transformed.xz; transformed.y+=sin(time*2.4+instanceMatrix[3].z*.35)*.12;' : ''}
        ${opts.sway ? 'float sw=transformed.y*transformed.y*.0016; transformed.x+=sin(time*1.5+instanceMatrix[3].x+instanceMatrix[3].z*.3)*sw;' : ''}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=vColor.rgb*vGlow;');
  };
  m.userData.time = time;
  m.customProgramCacheKey = () => `prop${+!!opts.spin}${+!!opts.sway}`;
  return m;
}

function pine(seed: number, snowy: boolean) {
  const r = mulberry(seed), tiers = 7, H = 9.4;
  const parts = [paint(new THREE.CylinderGeometry(0.16, 0.34, 2.4, 7).translate(0, 1.1, 0), 0x4a3426)];
  const g1 = C(0x16402f), g2 = C(0x2f6a45), white = C(0xf4f9ff), out = new THREE.Color();
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1), y = 1.25 + f * (H - 3), R = 2.35 * (1 - f) ** 0.85 + 0.42, h = 2.1 - f * 0.5, seg = 14;
    const g = new THREE.ConeGeometry(R, h, seg, 3, true), p = g.attributes.position, off = r() * 6;
    for (let k = 0; k < p.count; k++) {
      v.fromBufferAttribute(p, k);
      const a = Math.atan2(v.z, v.x), e = 0.5 - v.y / h; // 0 at the tip, 1 at the hem
      const j = Math.round(((a + Math.PI) / (Math.PI * 2)) * seg) % seg;
      const jag = 1 + (j % 2 ? 0.16 : -0.2) * e + Math.sin(j * 2.7 + off) * 0.1 * e;
      p.setXYZ(k, v.x * jag, v.y - (j % 2 ? 0.34 : 0) * e * e, v.z * jag);
    }
    g.translate((r() - 0.5) * 0.12, y + h / 2, (r() - 0.5) * 0.12).rotateY(r() * 6);
    const s = r() * 9;
    parts.push(paint(g, (q) => {
      const e = Math.hypot(q.x, q.z) / R, patch = Math.sin(q.x * 3.1 + s) * Math.sin(q.z * 3.7 + s);
      out.lerpColors(g1, g2, e);
      return snowy ? out.lerp(white, cl(0.92 - e * 0.75 + patch * 0.45, 0, 0.96)) : out;
    }));
  }
  return merge(...parts);
}
function palm(seed: number) {
  const r = mulberry(seed), H = 7.4, bend = 1.1;
  const trunk = new THREE.CylinderGeometry(0.17, 0.3, H, 8, 12), p = trunk.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) + H / 2, f = y / H, ring = 1 + (Math.round(f * 12) % 2 ? 0.13 : 0); p.setXYZ(i, p.getX(i) * ring + bend * f * f, y, p.getZ(i) * ring); }
  const parts = [paint(trunk, (q) => C(Math.round(q.y / (H / 12)) % 2 ? 0x8d6b48 : 0x6f5238))];
  for (let i = 0; i < 13; i++) {
    const L = 2.7 + r() * 0.7, g = new THREE.PlaneGeometry(0.95, L, 4, 8), q = g.attributes.position, up = i < 5 ? 0.8 : 0.3;
    for (let k = 0; k < q.count; k++) {
      const f = q.getY(k) / L + 0.5, w = Math.max(0, Math.sin(Math.min(1, f * 1.05 + 0.08) * Math.PI)) ** 0.6 * (1 + (Math.round(f * 8) % 2 ? 0.18 : -0.1)), x = q.getX(k) * w;
      q.setXYZ(k, x, up * f * 1.6 - f * f * 2.5 - Math.abs(x) * 0.55, f * L);
    }
    g.rotateY((i / 13) * Math.PI * 2 * 1.62 + r() * 0.3).translate(bend, H - 0.05, 0);
    parts.push(paint(g, (z) => C(0x2c7a34).lerp(C(0xa5c94a), cl(Math.hypot(z.x - bend, z.z) / 3.4, 0, 1))));
  }
  for (let i = 0; i < 4; i++) parts.push(paint(new THREE.IcosahedronGeometry(0.17, 0).translate(bend + Math.cos(i * 1.6) * 0.24, H - 0.24, Math.sin(i * 1.6) * 0.24), 0x5a3a20));
  return merge(...parts);
}
function broadleaf(seed: number) {
  const r = mulberry(seed), parts = [paint(new THREE.CylinderGeometry(0.18, 0.36, 3.6, 7).translate(0, 1.7, 0), 0x5d4431)];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.IcosahedronGeometry(1.35 + r() * 0.8, 1), p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const s = 1 + 0.16 * Math.sin(p.getX(k) * 4 + p.getY(k) * 5 + p.getZ(k) * 3 + i); p.setXYZ(k, p.getX(k) * s, p.getY(k) * s * 0.85, p.getZ(k) * s); }
    g.translate((r() - 0.5) * 2.8, 4 + r() * 2.3, (r() - 0.5) * 2.8);
    parts.push(paint(g, (q) => C(0x2f6b25).lerp(C(0x9dc544), cl((q.y - 3) / 4.2, 0, 1))));
  }
  return merge(...parts);
}
function cactus() {
  const g = (r: number, h: number, x: number, y: number) => paint(new THREE.CapsuleGeometry(r, h, 4, 9).translate(x, y, 0), (q) => C(Math.round(Math.atan2(q.z, q.x - x) * 4.5) % 2 ? 0x3f7a3d : 0x2d5f33));
  const arm = (h: number, x: number, y: number) => paint(new THREE.CapsuleGeometry(0.2, h, 3, 7).rotateZ(1.57).translate(x, y, 0), 0x2d5f33);
  return merge(g(0.36, 3.4, 0, 2), g(0.22, 1.1, 0.95, 2.9), g(0.22, 0.9, -0.9, 2.3), arm(0.7, 0.55, 2.3), arm(0.6, -0.5, 1.8));
}
function rock(seed: number, tones: [number, number, number]) {
  const r = mulberry(seed), g = new THREE.IcosahedronGeometry(1.35, 2), p = g.attributes.position, a = r() * 9;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const s = 1 + 0.2 * Math.sin(v.x * 2.3 + a) * Math.cos(v.z * 2.1 + a) + 0.13 * Math.sin(v.y * 4 + v.x * 3 + a);
    p.setXYZ(i, v.x * s * 1.05, Math.max(-0.5, v.y * s * 0.95) + 0.3, v.z * s);
  }
  return paint(g, (q, nn) => (nn.y > 0.55 ? C(tones[2]) : C(tones[0]).lerp(C(tones[1]), 0.5 + 0.5 * Math.sin(q.y * 6 + q.x * 2))));
}
function log() {
  const parts = [paint(new THREE.CylinderGeometry(0.42, 0.46, 6.2, 11).rotateZ(Math.PI / 2).translate(0, 0.42, 0), 0x6b4a31)];
  for (const s of [-1, 1]) parts.push(paint(new THREE.CylinderGeometry(0.36, 0.36, 0.06, 11).rotateZ(Math.PI / 2).translate(s * 3.12, 0.42, 0), 0xd9b27c));
  parts.push(paint(new THREE.CapsuleGeometry(0.31, 5.2, 4, 9).rotateZ(Math.PI / 2).scale(1, 0.55, 1).translate(0, 0.8, 0), 0xf6fbff));
  return merge(...parts);
}
function barrier() {
  const parts: Geo[] = [];
  for (const s of [-1, 1]) parts.push(paint(new THREE.BoxGeometry(0.12, 0.95, 0.12).translate(s * 2.7, 0.47, 0), 0x3b4149), paint(new THREE.BoxGeometry(0.16, 0.08, 1).translate(s * 2.7, 0.05, 0), 0x3b4149));
  for (let i = 0; i < 10; i++) parts.push(paint(new THREE.BoxGeometry(0.62, 0.34, 0.08).translate(-2.79 + i * 0.62, 0.72, 0), i % 2 ? 0xf7f3e8 : 0xff4a1c));
  return merge(...parts);
}
function snowman() {
  const s = (r: number, y: number) => paint(new THREE.IcosahedronGeometry(r, 2).translate(0, y, 0), 0xf5faff);
  const parts = [s(0.68, 0.55), s(0.48, 1.38), s(0.34, 2), paint(new THREE.ConeGeometry(0.07, 0.42, 6).rotateX(Math.PI / 2).translate(0, 2, 0.5), 0xff7a1c)];
  for (const x of [-0.12, 0.12]) parts.push(paint(new THREE.IcosahedronGeometry(0.045, 0).translate(x, 2.1, 0.31), 0x15181d));
  parts.push(paint(new THREE.TorusGeometry(0.36, 0.09, 6, 12).rotateX(Math.PI / 2).translate(0, 1.74, 0), 0xd8263c));
  parts.push(paint(new THREE.CylinderGeometry(0.26, 0.28, 0.36, 10).translate(0, 2.48, 0), 0x1c232c), paint(new THREE.CylinderGeometry(0.42, 0.42, 0.05, 12).translate(0, 2.3, 0), 0x1c232c));
  for (const x of [-1, 1]) parts.push(paint(new THREE.CylinderGeometry(0.03, 0.04, 0.95, 5).rotateZ(x).translate(x * 0.75, 1.6, 0), 0x4c3524));
  return merge(...parts);
}
function beachBall() {
  const cols = [0xff4a3d, 0xfdf8ec, 0x2b8fe0, 0xfdf8ec, 0xffc928, 0xfdf8ec];
  return merge(...cols.map((c, i) => paint(new THREE.SphereGeometry(0.98, 5, 14, (i / 6) * Math.PI * 2, Math.PI / 3), c))).rotateZ(0.5).translate(0, 0.95, 0);
}
function cabin(snowy: boolean) {
  const parts = [paint(new THREE.BoxGeometry(6, 3.4, 5).translate(0, 1.4, 0), snowy ? 0x7a4a2c : 0xf0dcc0)];
  const shape = new THREE.Shape([new THREE.Vector2(-3.8, 0), new THREE.Vector2(3.8, 0), new THREE.Vector2(0, 2.6)]);
  parts.push(paint(new THREE.ExtrudeGeometry(shape, { depth: 6.2, bevelEnabled: false }).translate(0, 3.05, -3.1), snowy ? 0xf4f9ff : 0xc4552f));
  for (const x of [-1.7, 1.7]) for (const z of [-2.52, 2.52]) parts.push(paint(new THREE.BoxGeometry(1.1, 1.1, 0.06).translate(x, 1.6, z), 0xffc36b, 1.6));
  for (const z of [-1.2, 1.2]) for (const x of [-3.02, 3.02]) parts.push(paint(new THREE.BoxGeometry(0.06, 1.1, 1.1).translate(x, 1.6, z), 0xffc36b, 1.6));
  parts.push(paint(new THREE.BoxGeometry(0.9, 2, 0.08).translate(0, 0.8, 2.53), 0x3a2417), paint(new THREE.BoxGeometry(0.8, 2.2, 0.8).translate(1.8, 5, -0.8), 0x6a6460));
  return merge(...parts);
}
const lamp = (color: number) => merge(paint(new THREE.CylinderGeometry(0.08, 0.13, 7.4, 7).translate(0, 3.6, 0), 0x2a3140), paint(new THREE.BoxGeometry(2.2, 0.1, 0.1).translate(-0.9, 7.2, 0), 0x2a3140), paint(new THREE.BoxGeometry(1.1, 0.12, 0.5).translate(-1.6, 7.1, 0), color, 7));
const marker = (snowy: boolean) => (snowy
  ? merge(paint(new THREE.CylinderGeometry(0.045, 0.045, 1.9, 6).translate(0, 0.95, 0), 0xff4a1c), paint(new THREE.CylinderGeometry(0.05, 0.05, 0.28, 6).translate(0, 1.75, 0), 0x18222e))
  : merge(paint(new THREE.BoxGeometry(0.16, 1, 0.1).translate(0, 0.5, 0), 0xf5f2ea), paint(new THREE.BoxGeometry(0.17, 0.16, 0.12).translate(0, 0.82, 0), 0xff4a1c, 0.6)));
function tuft(seed: number) {
  const r = mulberry(seed), parts: Geo[] = [];
  for (let i = 0; i < 9; i++) parts.push(paint(new THREE.ConeGeometry(0.05, 0.5 + r() * 0.45, 3).translate(0, 0.25, 0).rotateZ((r() - 0.5) * 0.9).rotateY(r() * 6).translate((r() - 0.5) * 0.7, 0, (r() - 0.5) * 0.7), i % 3 ? 0x5e8f2e : 0x9fb545));
  parts.push(paint(new THREE.IcosahedronGeometry(0.09, 0).translate(0.1, 0.62, 0), [0xffd23e, 0xff6f91, 0xfdf8ec][seed % 3]));
  return merge(...parts);
}
const tower = () => merge(paint(new THREE.CylinderGeometry(0.2, 0.34, 12, 8).translate(0, 6, 0), 0x59636f), paint(new THREE.BoxGeometry(5.4, 0.26, 0.3).translate(0, 11.9, 0), 0x59636f), ...[-2.5, 2.5].map((x) => paint(new THREE.CylinderGeometry(0.28, 0.28, 0.5, 10).rotateX(1.57).translate(x, 12.1, 0), 0x2a3038)));
function chair(color: number) {
  const parts = [paint(new THREE.CylinderGeometry(0.035, 0.035, 2.4, 5).translate(0, -1.2, 0), 0x3a424d), paint(new THREE.BoxGeometry(1.9, 0.1, 0.55).translate(0, -2.4, 0), color), paint(new THREE.BoxGeometry(1.9, 0.75, 0.08).translate(0, -2, 0.3), color)];
  for (const [x, c] of [[-0.45, 0x2b8fe0], [0.45, 0xffc928]]) parts.push(paint(new THREE.CapsuleGeometry(0.21, 0.45, 3, 8).translate(x, -1.9, 0), c), paint(new THREE.IcosahedronGeometry(0.17, 1).translate(x, -1.35, 0), 0x20262e), paint(new THREE.BoxGeometry(0.34, 0.18, 0.5).translate(x, -2.25, -0.35), 0x222b36));
  return merge(...parts);
}
const coin = () => merge(paint(new THREE.CylinderGeometry(0.36, 0.36, 0.09, 20).rotateX(Math.PI / 2), 0xffc21f, 0.55), paint(new THREE.TorusGeometry(0.36, 0.055, 6, 20), 0xffe27a, 0.6), paint(new THREE.OctahedronGeometry(0.17, 0).scale(1, 1.3, 0.55), 0xfff2b8, 0.9));
const fan = (color: number, snowy: boolean) => merge(paint(new THREE.CapsuleGeometry(0.24, 0.6, 3, 8).translate(0, 0.85, 0), color), paint(new THREE.IcosahedronGeometry(0.2, 1).translate(0, 1.55, 0), snowy ? 0x2a3140 : 0xc98f68),
  ...[-1, 1].map((s) => paint(new THREE.CapsuleGeometry(0.075, 0.55, 2, 6).rotateZ(-s * 0.5).translate(s * 0.4, 1.5, 0), color)));

export type PropKind = 'pine0' | 'pine1' | 'rock0' | 'rock1' | 'log' | 'snowman' | 'cabin' | 'lampA' | 'lampB' | 'marker' | 'tuft0' | 'tuft1' | 'tower' | 'chair' | 'coin' | 'fan0' | 'fan1' | 'fan2' | 'scrub';

/** All instanced scenery and pickups for one season */
export class Props {
  readonly group = new THREE.Group();
  private meshes = new Map<PropKind, THREE.InstancedMesh>();
  private counts = new Map<PropKind, number>();
  private mats: THREE.MeshStandardMaterial[];

  constructor(season: Season, canyon: boolean, accent: number) {
    const w = season === 'winter';
    const solid = propMaterial(), leafy = propMaterial({ sway: true }), spin = propMaterial({ spin: true, roughness: 0.3, metalness: 0.55 });
    leafy.side = THREE.DoubleSide;
    this.mats = [solid, leafy, spin];
    const tones: [number, number, number] = w ? (canyon ? [0x4c6f88, 0x86adc2, 0xf4fbff] : [0x4a4f5b, 0x757b88, 0xf6fbff]) : canyon ? [0x8f3f22, 0xc06a3b, 0xd98a55] : [0x6f665c, 0x948878, 0xa79c88];
    const add = (k: PropKind, g: Geo, max: number, mat = solid, shadow = true) => {
      const m = new THREE.InstancedMesh(g, mat, max); m.count = 0; m.frustumCulled = false; m.castShadow = m.receiveShadow = shadow;
      this.meshes.set(k, m); this.group.add(m);
    };
    add('pine0', w ? pine(3, true) : canyon ? cactus() : palm(3), 700, leafy);
    add('pine1', w ? pine(8, true) : canyon ? cactus() : broadleaf(8), 700, leafy);
    add('rock0', rock(1, tones), 260); add('rock1', rock(5, tones), 260);
    add('log', w ? log() : barrier(), 60); add('snowman', w ? snowman() : beachBall(), 40);
    add('cabin', cabin(w), 14); add('lampA', lamp(accent), 40); add('lampB', lamp(w ? 0xffd9a0 : 0xff4fb0), 40);
    add('marker', marker(w), 110, solid, false);
    add('tuft0', tuft(1), w ? 1 : 900, leafy, false); add('tuft1', tuft(2), w ? 1 : 900, leafy, false);
    add('scrub', w ? pine(21, true) : canyon ? cactus() : pine(21, false), 500, leafy);
    add('tower', tower(), 14); add('chair', chair(accent), 40); add('coin', coin(), 320, spin, false);
    add('fan0', fan(0xff4a1c, w), 60); add('fan1', fan(0x2b8fe0, w), 60); add('fan2', fan(0xffc928, w), 60);
  }
  begin(...kinds: PropKind[]) { for (const k of kinds.length ? kinds : this.meshes.keys()) this.counts.set(k, 0); }
  put(k: PropKind, m: THREE.Matrix4) { const c = this.counts.get(k)!, mesh = this.meshes.get(k)!; if (c < mesh.instanceMatrix.count) { mesh.setMatrixAt(c, m); this.counts.set(k, c + 1); } }
  end(...kinds: PropKind[]) { for (const k of kinds.length ? kinds : this.meshes.keys()) { const m = this.meshes.get(k)!; m.count = this.counts.get(k)!; m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; } }
  update(time: number) { for (const m of this.mats) m.userData.time.value = time; }
  dispose() { for (const m of this.meshes.values()) { m.geometry.dispose(); m.dispose(); } this.mats.forEach((m) => m.dispose()); }
}
