import * as THREE from 'three';
import { clamp, damp, noise2 } from '../core/math';
import type { Outfit, Season } from '../game/levels';
import { restArms, type V3 } from '../motion/types';
import { art, type RiderData } from './art';
import { NOISE } from './sky';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), FRONT = V(0, 0, -1), SOFT = ['belly', 'pecL', 'pecR', 'flankL', 'flankR'];
const _a = V(), _v1 = V(), _v2 = V(), _q = new THREE.Quaternion(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
/** Rotation that takes a bone direction and its front side to new ones, without stray twist */
function aim(out: THREE.Quaternion, d0: THREE.Vector3, f0: THREE.Vector3, d1: THREE.Vector3, f1: THREE.Vector3) {
  const basis = (m: THREE.Matrix4, d: THREE.Vector3, f: THREE.Vector3) => { const y = d.clone().normalize(), z = f.clone().addScaledVector(y, -f.dot(y)).normalize(); return m.makeBasis(V().crossVectors(y, z), y, z); };
  return out.setFromRotationMatrix(basis(_m2, d1, f1).multiply(basis(_m1, d0, f0).transpose()));
}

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
  readonly scale = V(1, 1, 1); readonly turn = new THREE.Quaternion();
  constructor(readonly bone: string, readonly parent: string, private freq: number, private damping: number, private gain: number, private limit: number) {}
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
    // Keep the volume roughly constant: stretch one way, thin out the other.
    const sy = 1 + this.off.y * 1.6, sz = 1 - this.off.z * 1.3, sx = 1 / Math.sqrt(Math.max(0.5, sy * sz));
    this.scale.set(sx, sy, sz);
    this.turn.setFromEuler(_e.set(this.off.y * 1.8, 0, -this.off.x * 2.2));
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

/** Cloth look: weave from a scan, folds and padding computed in the shader, colours laid out on the body */
function clothMaterial(kind: 'jacket' | 'pants' | 'shorts' | 'gloves', o: Outfit) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: kind === 'jacket' ? 0.55 : 0.82, sheen: 0.35, sheenRoughness: 0.5, side: THREE.DoubleSide });
  const C = (h: number) => ({ value: new THREE.Color(h) });
  const color = {
    jacket: `float zip=smoothstep(.012,.007,abs(vB.x))*step(vB.z,0.); col=mix(ca,cb,step(1.36,vB.y+abs(vB.x)*.35)*step(abs(vB.x),.9)); col=mix(col,cc,zip); col=mix(col,cb,smoothstep(.985,.995,vB.y)*0.);`,
    pants: 'col=ca; col=mix(col,cb,step(.0,vB.y-.93)*.6);',
    shorts: `vec2 q=vK*vec2(9.,9.)+vec2(floor(vK.x*9.)*.0,0.); vec2 id=floor(q); vec2 f=fract(q)-.5+vec2(h21(id)-.5,h21(id+4.)-.5)*.35; float a=atan(f.y,f.x)+h21(id+9.)*6.; float pet=.20+.11*cos(a*5.); float r=length(f);
      col=mix(ca,cb,smoothstep(pet+.02,pet-.02,r)); col=mix(col,cc,smoothstep(.085,.06,r)); float leaf=smoothstep(.05,.0,abs(f.x+f.y*.6-.28))*smoothstep(.45,.3,abs(f.y)); col=mix(col,ca*.45+vec3(.0,.10,.05),leaf*.7);`,
    gloves: 'col=ca;',
  }[kind];
  const height = {
    jacket: 'pow(abs(sin(k.x*3.14159/.074)),.45)*.012+fbm(k*vec2(26.,17.))*.007+vn(k*vec2(60.,14.))*.002',
    pants: 'fbm(k*vec2(9.,22.)+vec2(0.,k.x*6.))*.020', shorts: 'fbm(k*vec2(8.,20.)+vec2(0.,k.x*5.))*.020', gloves: 'fbm(k*50.)*.004',
  }[kind];
  m.onBeforeCompile = (s) => {
    const col = { jacket: [o.jacket, o.panel, 0x14171c], pants: [o.pants, o.panel, o.panel], shorts: [o.jacket, 0xfff1dc, o.scarf], gloves: [0x15181d, 0, 0] }[kind];
    Object.assign(s.uniforms, { ca: C(col[0]), cb: C(col[1]), cc: C(col[2]), weave: { value: art.tex.fabricN } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 coord; varying vec2 vK; varying vec3 vB;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vK=coord; vB=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vK; varying vec3 vB; uniform vec3 ca,cb,cc; uniform sampler2D weave; ${NOISE}\nfloat fold(vec2 k){ return ${height}; }`)
      .replace('#include <color_fragment>', `vec3 col=ca; ${color} float fh=fold(vK); diffuseColor.rgb=col*(.82+.3*fbm(vK*30.));`)
      .replace('#include <normal_fragment_maps>', `{ vec3 sx=dFdx(-vViewPosition), sy=dFdy(-vViewPosition), r1=cross(sy,normal), r2=cross(normal,sx); float det=dot(sx,r1)*faceDirection;
        vec2 kx=dFdx(vK), ky=dFdy(vK); if(length(kx)+length(ky)<.05){ vec2 db=vec2(fold(vK+kx)-fh,fold(vK+ky)-fh); normal=normalize(abs(det)*normal-sign(det)*(db.x*r1+db.y*r2)); }
        vec2 w=texture2D(weave,vK*7.).xy-.5; normal=normalize(normal+(w.x*normalize(sx)+w.y*normalize(sy))*.5); }`);
  };
  m.customProgramCacheKey = () => `cloth-${kind}`;
  return m;
}
/** Skin with light bleeding through at the terminator, plus the odd freckle and flush */
function skinMaterial(summer: boolean) {
  const m = new THREE.MeshPhysicalMaterial({ map: art.tex.skin, roughness: 0.52, color: summer ? 0xf6cdb4 : 0xf3d2bd, clearcoat: summer ? 0.18 : 0.05, clearcoatRoughness: 0.45 }), eye = art.riders[summer ? 'summer' : 'winter'].info.eye[1].toFixed(3);
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vB;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vB=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vB; ${NOISE}`)
      .replace('#include <color_fragment>', `float blot=fbm(vB.xy*9.+vB.z*7.); diffuseColor.rgb*=mix(vec3(1.),vec3(1.05,.88,.84),smoothstep(.4,.75,blot)*.55);
        ${summer ? `float hair=smoothstep(.5,.85,vn(vec2(vB.x*520.+sin(vB.y*60.)*3.,vB.y*130.)))*smoothstep(.16,.02,abs(vB.x))*smoothstep(1.34,1.27,vB.y)*smoothstep(1.02,1.16,vB.y)*step(vB.z,-.02); diffuseColor.rgb*=1.-.3*hair;` : `float cloth=max(step(vB.y,${eye}-.078+.02*step(-.03,vB.z)),smoothstep(-.085,-.075,vB.z)*step(vB.y,${eye}-.05)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.03,.034,.042)*(.8+.4*sin(vB.y*900.)),cloth); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.05,.03,.02),smoothstep(-.05,-.04,vB.z)*(1.-cloth));`}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=roughness+(vn(vB.xy*160.+vB.z*90.)-.5)*.16;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        { float w=dot(normal,directionalLights[0].direction); reflectedLight.directDiffuse+=directionalLights[0].color*diffuseColor.rgb*vec3(.30,.085,.05)*smoothstep(-.35,.1,w)*smoothstep(.45,.0,w)*.32; }
        #endif`);
  };
  m.customProgramCacheKey = () => `skin${summer}`;
  return m;
}

/** The rider: a full human body on a skeleton. A snowboarder in winter, a big shirtless skater in summer. */
export class Rider {
  readonly root = new THREE.Group();
  /** World-space parts (scarf) */
  readonly loose = new THREE.Group();
  private body = new THREE.Group();
  private board = new THREE.Group();
  private data: RiderData;
  private bones: Record<string, THREE.Bone> = {};
  private own: THREE.BufferGeometry[] = [];
  private wheels: THREE.Mesh[] = []; private boardTex: THREE.Texture | null = null;
  private wobbles: Wobble[] = [];
  private lastPos = V(); private lastVel = V(); private primed = false;
  private crouch = 0; private lean = 0; private time = Math.random() * 9; private rough = 0; private kick = 0; private lastJoint = 0;
  private scarf: { p: THREE.Vector3[]; o: THREE.Vector3[]; geo: THREE.BufferGeometry } | null = null;
  private readonly summer: boolean;
  private readonly mats: THREE.Material[] = [];
  readonly headWorld = V();

  constructor(season: Season, o: Outfit, colors: [string, string, string], ghost = false) {
    this.summer = season === 'summer';
    this.data = art.riders[season];
    this.root.add(this.body); this.body.add(this.board);
    this.buildBoard(colors);
    this.buildBody(o);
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
  private keep<T extends THREE.BufferGeometry>(g: T) { this.own.push(g); return g; }

  private buildBody(o: Outfit) {
    const D = this.data, s = this.summer, list = D.bones.map((n) => { const b = new THREE.Bone(); b.name = n; this.bones[n] = b; this.body.add(b); return b; });
    // Every bone is placed directly each frame; the bind pose has no rotation
    const skeleton = new THREE.Skeleton(list, D.bones.map((n) => new THREE.Matrix4().makeTranslation(D.rest[n].clone().negate())));
    const own = (m: THREE.Material) => { this.mats.push(m); return m; };
    const make: Record<string, () => THREE.Material> = {
      skin: () => own(skinMaterial(s)), jacket: () => own(clothMaterial('jacket', o)), pants: () => own(clothMaterial('pants', o)), shorts: () => own(clothMaterial('shorts', o)), gloves: () => own(clothMaterial('gloves', o)),
      shoes: () => own(new THREE.MeshStandardMaterial({ map: art.tex[s ? 'shoes_summer' : 'shoes_winter'], roughness: 0.7, color: s ? 0xffffff : 0xb9bec6 })),
      eyes: () => own(new THREE.MeshPhysicalMaterial({ map: art.tex.eyes, roughness: 0.15, clearcoat: 1 })),
      brows: () => own(new THREE.MeshStandardMaterial({ map: art.tex.brows, transparent: true, alphaTest: 0.05, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })),
      hair: () => own(new THREE.MeshStandardMaterial({ map: art.tex.hair_summer, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.62, color: 0xb59a86, alphaToCoverage: true })),
    };
    for (const p of D.parts) {
      if (p.name === 'hair' && !s) continue; // under the helmet
      const m = new THREE.SkinnedMesh(p.geo, make[p.name]()); m.frustumCulled = false; m.bind(skeleton, new THREE.Matrix4()); this.body.add(m);
    }
    const eye = V(...D.info.eye), top = D.info.headTop;
    /** Attach a rigid accessory given in standing-body coordinates */
    const wear = (bone: string, g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0) => { const q = new THREE.Mesh(this.keep(g), m); q.position.set(x, y, z).sub(D.rest[bone]); q.rotation.x = rx; this.bones[bone].add(q); return q; };
    if (s) {
      this.wobbles.push(
        new Wobble('belly', 'spine', 1.75, 0.13, 0.62, 0.1), new Wobble('pecL', 'chest', 2.5, 0.11, 0.5, 0.06), new Wobble('pecR', 'chest', 2.62, 0.11, 0.5, 0.06),
        new Wobble('flankL', 'spine', 2.2, 0.14, 0.42, 0.05), new Wobble('flankR', 'spine', 2.3, 0.14, 0.42, 0.05));
      const lens = this.mat(0x0b0d10, 0.06, { clearcoat: 1, metalness: 0.3 }), frame = this.mat(o.scarf, 0.35, { clearcoat: 0.6 });
      for (const k of [-1, 1]) {
        const x = k * Math.abs(eye.x), y = eye.y + 0.002, z = eye.z - 0.027;
        const l = wear('head', new THREE.CylinderGeometry(0.0265, 0.0265, 0.004, 28).rotateX(Math.PI / 2).scale(1, 0.86, 1), lens, x, y, z); l.rotation.y = -k * 0.14;
        const f = wear('head', new THREE.TorusGeometry(0.0272, 0.0032, 8, 30).scale(1, 0.86, 1), frame, x, y, z); f.rotation.y = -k * 0.14;
        wear('head', new THREE.BoxGeometry(0.004, 0.006, 0.1), frame, k * 0.071, y + 0.006, z + 0.052).rotation.y = k * 0.13;
      }
      wear('head', new THREE.BoxGeometry(0.018, 0.004, 0.004), frame, 0, eye.y + 0.006, eye.z - 0.03);
      wear('neck', new THREE.TorusGeometry(0.1, 0.0045, 8, 60).scale(1, 1.22, 1).rotateX(Math.PI / 2 - 0.62), this.mat(0xf0b94a, 0.22, { metalness: 1 }), 0, D.rest.neck.y - 0.035, D.rest.neck.z - 0.028);
    } else {
      const shell = this.mat(o.helmet, 0.3, { clearcoat: 0.8, clearcoatRoughness: 0.15 }), dark = this.mat(0x14171b, 0.75), panel = this.mat(o.panel, 0.7);
      const cy = top - 0.108, cz = -0.066;
      const helm = new THREE.SphereGeometry(1, 48, 32, 0, Math.PI * 2, 0, 1.72), hp = helm.attributes.position;
      for (let i = 0; i < hp.count; i++) { const x = hp.getX(i), y = hp.getY(i), z = hp.getZ(i), rib = 1 + 0.022 * Math.exp(-(((Math.abs(x) - 0.42) / 0.1) ** 2)) * Math.max(0, y); hp.setXYZ(i, x * 0.119 * rib, (y < 0 && z < -0.2 ? y * 0.1 : y) * 0.136 * rib, z * 0.142 * rib); }
      helm.computeVertexNormals(); wear('head', helm, shell, 0, cy, cz, 0.1);
      for (const k of [-1, 1]) { wear('head', new THREE.SphereGeometry(1, 20, 16).scale(0.022, 0.052, 0.042), dark, k * 0.1, cy - 0.055, cz + 0.022); for (const z of [-0.02, 0.03]) wear('head', new THREE.CapsuleGeometry(0.006, 0.026, 4, 8).rotateX(Math.PI / 2), dark, k * 0.045, cy + 0.126 - Math.abs(z) * 0.2, cz + z); }
      // Goggles: a curved lens set in a frame, with the strap running round the helmet
      const gz = -0.045, arc = (r: number, h: number, a: number, sy: number) => { const g = new THREE.CylinderGeometry(r, r, h, 40, 6, true, Math.PI - a, a * 2), q = g.attributes.position; for (let i = 0; i < q.count; i++) { const f = q.getY(i) / (h / 2), e = Math.abs(Math.atan2(q.getX(i), -q.getZ(i))) / a, k = 1 - 0.09 * f * f, n = Math.max(0, 1 - Math.abs(q.getX(i)) / 0.018) * (f < 0 ? 0.45 : 0); q.setXYZ(i, q.getX(i) * k, q.getY(i) * (1 - e ** 5 * 0.45) * (1 - n), q.getZ(i) * k * sy); } g.computeVertexNormals(); return g; };
      wear('head', arc(0.1, 0.075, 1.12, 1.2), this.mat(0x15181d, 0.6, { side: THREE.DoubleSide }), 0, eye.y, gz); 
      wear('head', arc(0.1035, 0.058, 1.03, 1.2), this.mat(o.lens, 0.05, { metalness: 0.92, clearcoat: 1, side: THREE.DoubleSide, envMapIntensity: 1.6 }), 0, eye.y, gz);
      wear('head', new THREE.CylinderGeometry(1, 1, 0.034, 48, 1, true, -1.95, 3.9).scale(0.1225, 1, 0.146), this.mat(o.panel, 0.8, { side: THREE.DoubleSide }), 0, eye.y + 0.012, cz + 0.004);
      // Backpack
      const c = D.rest.chest.y, pack = new THREE.CapsuleGeometry(0.115, 0.2, 10, 28), pp = pack.attributes.position;
      for (let i = 0; i < pp.count; i++) { pp.setX(i, Math.sign(pp.getX(i)) * Math.abs(pp.getX(i) / 0.115) ** 0.65 * 0.128); pp.setZ(i, Math.sign(pp.getZ(i)) * Math.abs(pp.getZ(i) / 0.115) ** 0.65 * 0.072); }
      pack.computeVertexNormals(); wear('chest', pack, panel, 0, c + 0.12, 0.17);
      wear('chest', new THREE.CapsuleGeometry(0.06, 0.12, 8, 20).rotateZ(Math.PI / 2).scale(0.95, 0.95, 0.5), dark, 0, c + 0.05, 0.24);
      for (const k of [-1, 1]) wear('chest', new THREE.BoxGeometry(0.022, 0.26, 0.008), dark, k * 0.07, c + 0.12, 0.244);
      this.addScarf(o.scarf);
    }
  }

  private buildBoard(colors: [string, string, string]) {
    const s = this.summer, L = s ? 1.08 : 1.58, W = s ? 0.27 : 0.29;
    const g = new THREE.BoxGeometry(W, s ? 0.022 : 0.026, L, 10, 1, 36), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = (p.getZ(i) / L) * 2, a = Math.abs(t);
      const round = Math.sqrt(Math.max(0, 1 - (a > 0.7 ? ((a - 0.7) / 0.3) ** 2 : 0))), waist = s ? 1 : 1 - 0.13 * (1 - Math.min(1, a / 0.7) ** 2);
      p.setX(i, p.getX(i) * round * waist);
      p.setY(i, p.getY(i) + (a > 0.66 ? ((a - 0.66) / 0.34) ** 1.7 * (s ? 0.1 : 0.13) : 0));
    }
    g.computeVertexNormals();
    const tex = this.boardTex = boardTexture(colors, colors[0].charCodeAt(2) % 5), art = this.mat(0xffffff, 0.3, { map: tex, clearcoat: 0.8 }), edge = this.mat(0x30343a, 0.4), grip = this.mat(0x17191d, 0.95);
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
    for (const g of [this.board]) g.traverse((m) => { if (m instanceof THREE.Mesh) this.own.push(m.geometry); });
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
    const R = this.data.rest, B = this.bones, sum = this.summer;
    const deck = (sum ? 0.127 : 0.034) + tuckAir, stance = sum ? 0.27 : 0.28, breathe = Math.sin(this.time * 2.1) * 0.005;
    const hipH = deck + R.hips.y * (sum ? 0.955 : 0.965) - c * 0.4 - Math.abs(this.lean) * 0.07 + breathe + this.rough * -0.6 - tuckAir * 0.75;
    const P = V(-0.04 - c * 0.13, hipH, 0.03 + c * 0.02);
    const hipYaw = sum ? -1.3 : -0.98, chestYaw = sum ? -1.12 : -0.5;
    const flail = crash ? Math.max(0, 1.3 - p.crashT) : 0;
    const spineLean = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.08 - c * 0.62, 0, -p.roll * 0.75 + this.lean * 0.12 + Math.sin(this.time * 17) * 0.2 * flail));
    const chestQ = spineLean.clone().multiply(_q1.setFromAxisAngle(UP, chestYaw));
    const hipsQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-c * 0.3, 0, -p.roll * 0.2)).multiply(_q1.setFromAxisAngle(UP, hipYaw));
    const headQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.02 + c * 0.1, -0.1 - this.lean * 0.3, -p.roll * 0.4 + this.lean * 0.18));
    /** Hang a joint off its parent the way it sits on the standing body */
    const chain = (n: string, parent: string, q: THREE.Quaternion) => { B[n].quaternion.copy(q); B[n].position.subVectors(R[n], R[parent]).applyQuaternion(B[parent].quaternion).add(B[parent].position); };
    B.hips.position.copy(P); B.hips.quaternion.copy(hipsQ);
    chain('spine', 'hips', _q1.copy(hipsQ).slerp(chestQ, 0.45)); chain('chest', 'spine', chestQ);
    chain('neck', 'chest', _q1.copy(chestQ).slerp(headQ, 0.5)); chain('head', 'neck', headQ);

    // Legs: feet stay on the board, knees bend towards the toes
    for (const [s, sg] of [['L', -1], ['R', 1]] as const) {
      const T = 'thigh' + s, S = 'shin' + s, F = 'foot' + s, l1 = R[T].distanceTo(R[S]), l2 = R[S].distanceTo(R[F]);
      const footQ = new THREE.Quaternion().setFromAxisAngle(UP, -Math.PI / 2 - sg * 0.2 + (sum ? 0 : 0.05));
      const ankle = V(-0.075, deck + R[F].y - 0.004, sg * stance);
      if (air && this.kick) ankle.y += Math.sin(this.kick * Math.PI) * 0.1;
      const hip = V().subVectors(R[T], R.hips).applyQuaternion(hipsQ).add(P);
      const dir = V().subVectors(ankle, hip), D = clamp(dir.length(), 0.14, l1 + l2 - 0.004); dir.normalize();
      const a = (l1 * l1 - l2 * l2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
      const pole = V(1, 0.1, sg * 0.5); pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const knee = hip.clone().addScaledVector(dir, a).addScaledVector(pole, h);
      B[T].position.copy(hip); aim(B[T].quaternion, _v1.subVectors(R[S], R[T]), FRONT, _v2.subVectors(knee, hip), pole);
      B[S].position.copy(knee); aim(B[S].quaternion, _v1.subVectors(R[F], R[S]), FRONT, _v2.subVectors(ankle, knee), pole);
      B[F].position.copy(ankle); B[F].quaternion.copy(footQ);
    }

    // Arms copy the player's own arms directly
    const rollQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-c * 0.25, 0, 0)), inv = chestQ.clone().invert();
    [['L', p.arms.lu, p.arms.ll], ['R', p.arms.ru, p.arms.rl]].forEach(([s, u, l], i) => {
      const A = 'arm' + s, F = 'fore' + s, H = 'hand' + s;
      const ud = V(...(u as V3)).applyQuaternion(rollQ), ld = V(...(l as V3)).applyQuaternion(rollQ);
      if (flail) { ud.add(V(Math.sin(this.time * 19 + i * 2), Math.cos(this.time * 23 + i), Math.sin(this.time * 15)).multiplyScalar(flail)); ld.add(V(Math.cos(this.time * 21), Math.sin(this.time * 18 + i * 3), 0).multiplyScalar(flail)); }
      ud.normalize(); ld.normalize();
      const restU = V().subVectors(R[F], R[A]).normalize(), restL = V().subVectors(R[H], R[F]).normalize();
      const uq = chestQ.clone().multiply(_q1.setFromUnitVectors(restU, ud.clone().applyQuaternion(inv))).normalize();
      const lq = uq.clone().multiply(_q1.setFromUnitVectors(restL, ld.clone().applyQuaternion(_q2.copy(uq).invert()))).normalize();
      chain(A, 'chest', uq); chain(F, A, lq); chain(H, F, lq);
    });

    this.root.updateMatrixWorld(true);
    B.spine.getWorldPosition(_a);
    B.head.getWorldPosition(this.headWorld);
    this.soft(_a, jolt, dt);
    for (const n of SOFT) { const parent = n.startsWith('pec') ? 'chest' : 'spine', w = this.wobbles.find((q) => q.bone === n); chain(n, parent, B[parent].quaternion); if (w) { B[n].position.add(_v1.copy(w.off).applyQuaternion(B[parent].quaternion)); B[n].quaternion.multiply(w.turn); B[n].scale.copy(w.scale); } B[n].updateMatrixWorld(true); }
    if (this.scarf) this.updateScarf(dt, p.speed);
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
    this.bones.spine.getWorldQuaternion(_q).invert(); dv.applyQuaternion(_q);
    for (const w of this.wobbles) w.update(dv, dt);
  }
  /** Current belly displacement in metres, for tests and the menu */
  get wobble() { return this.wobbles[0]?.off.length() ?? 0; }

  private updateScarf(dt: number, speed: number) {
    const s = this.scarf!, seg = 0.075, steps = clamp(Math.ceil(dt * 60), 1, 6), h = Math.min(dt / steps, 1 / 60), from = s.p[0].clone();
    const anchor = V(0.02, 0.0, 0.085).applyMatrix4(this.bones.neck.matrixWorld);
    for (let n = 1; n <= steps; n++) {
    s.p[0].lerpVectors(from, anchor, n / steps);
    for (let i = 1; i < s.p.length; i++) {
      const p = s.p[i], o = s.o[i], vx = p.clone().sub(o).multiplyScalar(0.92); o.copy(p); p.add(vx.clampLength(0, 1.5));
      const g = Math.min(1, speed / 12); p.y -= (9 - 5 * g) * h * h; p.x += Math.sin(this.time * 11 + i * 0.9) * 0.006 * g; p.y += Math.cos(this.time * 9 + i * 1.1) * 0.005 * g; p.z += (1.5 + 8 * g) * h * h;
    }
    for (let k = 0; k < 4; k++) for (let i = 1; i < s.p.length; i++) { const a = s.p[i - 1], b = s.p[i], d = V().subVectors(b, a), l = d.length() || 1; b.copy(a).addScaledVector(d, seg / l); }
    }
    const pos = s.geo.attributes.position as THREE.BufferAttribute;
    s.p.forEach((q, i) => { const w = 0.05 + i * 0.003, t = Math.sin(this.time * 6 + i * 0.7) * 0.02; pos.setXYZ(i * 2, q.x + t, q.y + w, q.z); pos.setXYZ(i * 2 + 1, q.x - t, q.y - w, q.z); });
    pos.needsUpdate = true; s.geo.computeVertexNormals();
  }

  dispose() {
    for (const g of this.own) g.dispose(); // the body geometry is shared between riders
    this.scarf?.geo.dispose(); this.boardTex?.dispose();
    this.root.traverse((m) => { if (m instanceof THREE.SkinnedMesh) m.skeleton.dispose(); });
    for (const m of this.mats) { m.dispose(); }
  }
}

