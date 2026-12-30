import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { clamp, damp, lerp, mulberry } from '../core/math';
import type { Body } from '../game/body';
import type { Game, GameEvent } from '../game/game';
import type { Board, Level, Outfit } from '../game/levels';
import type { Ghost } from '../game/save';
import { CHUNK, type Chunk, type Gate, type Power, type Track } from '../game/track';
import { poseArms } from '../motion/keyboard';
import { restArms, type MotionState, type V3 } from '../motion/types';
import { Particles, Trail, Weather } from './fx';
import { Ground, worldPos } from './ground';
import { merge, paint, propMaterial, Props, type PropKind } from './props';
import { idlePose, Rider, type RiderPose } from './rider';
import { hazeColor, Sky, sunDir } from './sky';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export type CamMode = 'menu' | 'chase' | 'finish' | 'garage';

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, blur: { value: 0 }, vignette: { value: 0.32 }, flash: { value: new THREE.Color(0, 0, 0) }, time: { value: 0 }, sat: { value: 1.08 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float blur,vignette,time,sat; uniform vec3 flash; varying vec2 vUv;
    void main(){ vec2 c=vUv-vec2(.5,.46); float r=length(c); vec3 col=vec3(0); float w=0.; float j=fract(sin(dot(gl_FragCoord.xy,vec2(12.9,78.2))+time)*43758.5);
      if(blur>.004){ for(int i=0;i<8;i++){ float f=(float(i)+j)/8.; vec3 s=texture2D(tDiffuse,vUv-c*f*blur*smoothstep(.18,.75,r)).rgb; col+=s; w+=1.; } col/=w; } else col=texture2D(tDiffuse,vUv).rgb;
      float l=dot(col,vec3(.2126,.7152,.0722)); col=mix(vec3(l),col,sat);
      col*=1.-vignette*smoothstep(.35,.95,r); col+=flash*smoothstep(.1,.8,r); gl_FragColor=vec4(max(col,0.),1.); }`,
};

function textTexture(text: string, bg: string, fg: string, w = 1024, h = 128) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = `${h * 0.72}px Anton, Impact, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h * 0.54);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

interface Pawn { rider: Rider; pose: RiderPose; arms: ReturnType<typeof restArms>; trail: Trail | null; y: number; lean: number }

/** Everything on screen that is three-dimensional. Reads the game, never changes it. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.12, 4200);
  cam: CamMode = 'menu';
  reduceMotion = false;
  quality: 'auto' | 'low' | 'high' = 'auto';
  private scene = new THREE.Scene();
  private composer: EffectComposer; private bloom: UnrealBloomPass; private grade: ShaderPass;
  private sun = new THREE.DirectionalLight(); private hemi = new THREE.HemisphereLight(); private rim = new THREE.DirectionalLight(0xffffff, 0);
  private level!: Level; private track!: Track;
  private ground!: Ground; private sky!: Sky; private props!: Props; private weather!: Weather; private sparks = new Particles();
  private player!: Pawn; private rivals: Pawn[] = []; private ghost: Pawn | null = null; private ghostData: Ghost | null = null;
  private pieces = new Map<number, THREE.Group>(); private gates = new Map<Gate, THREE.Mesh[]>(); private powers = new Map<Power, THREE.Object3D>();
  private pieceMat = propMaterial(); private flag = { red: new THREE.MeshStandardMaterial({ color: 0xff2f3f, side: 2, emissive: 0xff2f3f, emissiveIntensity: 0.25 }), blue: new THREE.MeshStandardMaterial({ color: 0x1f7bff, side: 2, emissive: 0x1f7bff, emissiveIntensity: 0.25 }), hit: new THREE.MeshStandardMaterial({ color: 0x5dffb0, side: 2, emissive: 0x29ff9a, emissiveIntensity: 0.8 }), miss: new THREE.MeshStandardMaterial({ color: 0x666c75, side: 2 }) };
  private padMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: 2, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, uniforms: { time: { value: 0 }, color: { value: new THREE.Color() } }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec2 vUv; uniform float time; uniform vec3 color; void main(){ float c=fract(vUv.y*3.-abs(vUv.x-.5)*1.4-time*2.2); float e=smoothstep(.5,.44,abs(vUv.x-.5))*smoothstep(0.,.08,vUv.y)*smoothstep(1.,.92,vUv.y); gl_FragColor=vec4(color*(1.+smoothstep(.45,.6,c)*2.4),e*(.35+.6*smoothstep(.45,.6,c))); }' });
  private wire: THREE.LineSegments | null = null; private lift = false; private slideWall: THREE.Points | null = null;
  private shieldMesh: THREE.Mesh; private accent = new THREE.Color();
  private camPos = V(); private camLook = V(); private camRoll = 0; private fov = 62; private shake = 0; private time = 0; private snap = true; private orbit = 0;
  private flash = new THREE.Color(0, 0, 0); private px = 1; private frameAvg = 16; private lastAdapt = 0; private dirty = true; private goneCount = 0;
  private spray = new THREE.Color(); private emitCarry = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.55, 1);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(new RenderPass(this.scene, this.camera)); this.composer.addPass(this.bloom); this.composer.addPass(this.grade); this.composer.addPass(new OutputPass());
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.05;
    const s = this.sun.shadow.camera; s.left = -42; s.right = 42; s.top = 58; s.bottom = -30; s.near = 1; s.far = 260;
    this.shieldMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.25, 4), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { time: { value: 0 } }, vertexShader: 'varying vec3 n,p; void main(){ n=normalize(normalMatrix*normal); vec4 q=modelViewMatrix*vec4(position,1.); p=normalize(-q.xyz); gl_Position=projectionMatrix*q; }', fragmentShader: 'varying vec3 n,p; uniform float time; void main(){ float f=pow(1.-abs(dot(n,p)),2.5); gl_FragColor=vec4(vec3(.25,.85,1.)*(f*1.5+.04),f); }' }));
    this.shieldMesh.visible = false;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.rim, this.rim.target, this.sparks.points, this.shieldMesh);
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.002);
    addEventListener('resize', () => this.resize());
  }

  // ---------------------------------------------------------------- world

  load(track: Track, level: Level, opts: { outfit: Outfit; board: Board; rivals?: Game['rivals']; ghost?: Ghost | null }) {
    this.unload();
    this.track = track; this.level = level;
    const t = level.theme, summer = level.season === 'summer', canyon = level.wall > 1.5;
    this.accent.set(t.accent);
    (this.scene.fog as THREE.FogExp2).color.copy(hazeColor(t)); (this.scene.fog as THREE.FogExp2).density = t.fogDensity;
    this.renderer.toneMappingExposure = t.exposure;
    this.sun.color.set(t.sunColor); this.sun.intensity = t.sunPower * (summer ? 1.05 : t.night ? 1.12 : 0.92);
    this.hemi.color.set(t.ambient); if (t.night) this.hemi.color.lerp(new THREE.Color(0x8794b4), 0.5); this.hemi.groundColor.set(summer ? 0x6d6a4c : t.shade); this.hemi.intensity = t.night ? 0.75 : 0.22;
    this.rim.color.set(t.glow); this.rim.intensity = t.night ? 0.7 : 0.3; this.sunDir.copy(sunDir(t));
    this.bloom.strength = t.night ? 0.5 : 0.14; this.bloom.threshold = t.night ? 1 : 2.6; this.bloom.radius = 0.6;
    this.spray.set(summer ? (canyon ? 0xd9a878 : 0xb9ae9c) : 0xffffff); if (t.night) this.spray.multiplyScalar(summer ? 0.4 : 0.55);
    this.sky = new Sky(t, level.season ?? 'winter', canyon);
    this.env?.dispose(); this.env = this.sky.light(this.renderer); this.scene.environment = this.env.texture; this.scene.environmentIntensity = t.night ? 0.75 : summer ? 0.8 : 0.55;
    this.ground = new Ground(track, level);
    this.props = new Props(level.season ?? 'winter', canyon, t.accent);
    const lampA = new THREE.Color(t.accent), lampB = new THREE.Color(summer ? 0xff4fb0 : 0xffd9a0);
    this.ground.lamps = (d) => {
      if (!level.lamps) return [];
      const out = []; for (let i = Math.floor((d - 40) / 36); i <= (d + CHUNK + 40) / 36; i++) if (i >= 0) out.push({ d: i * 36, u: (i % 2 ? 1 : -1) * (level.width - 0.5), c: i % 2 ? lampA : lampB });
      return out;
    };
    this.weather = new Weather(t.snowfall, t.wind, summer ? t.glow : 0xffffff, summer);
    this.padMat.uniforms.color.value.copy(this.accent);
    this.scene.add(this.sky.group, this.ground.group, this.props.group, this.weather.points);
    this.lift = level.wall < 1 && level.trees > 0.4;
    this.player = this.pawn(new Rider(level.season ?? 'winter', opts.outfit, opts.board.colors), true);
    this.rivals = (opts.rivals ?? []).map((r) => this.pawn(new Rider(level.season ?? 'winter', r.def.outfit, r.def.board), true));
    this.ghostData = opts.ghost ?? null;
    if (this.ghostData) this.ghost = this.pawn(new Rider(level.season ?? 'winter', opts.outfit, opts.board.colors, true), false);
    if (level.avalanche) this.buildSlide(summer);
    this.snap = true; this.dirty = true; this.goneCount = 0;
    this.refreshGround(0);
  }
  private pawn(rider: Rider, trail: boolean): Pawn {
    const t = trail ? new Trail(this.level.season === 'summer' ? 0x0c0d10 : this.level.theme.shade, this.level.season === 'summer' ? 0.5 : 0.5) : null;
    this.scene.add(rider.root, rider.loose); if (t) this.scene.add(t.mesh);
    return { rider, pose: idlePose(), arms: restArms(), trail: t, y: NaN, lean: 0 };
  }
  private unload() {
    if (!this.track) return;
    this.scene.remove(this.sky.group, this.ground.group, this.props.group, this.weather.points);
    this.sky.dispose(); this.ground.dispose(); this.props.dispose(); this.weather.dispose();
    for (const p of [this.player, ...this.rivals, ...(this.ghost ? [this.ghost] : [])]) {
      this.scene.remove(p.rider.root, p.rider.loose); p.rider.dispose();
      if (p.trail) { this.scene.remove(p.trail.mesh); p.trail.mesh.geometry.dispose(); (p.trail.mesh.material as THREE.Material).dispose(); }
    }
    for (const i of [...this.pieces.keys()]) this.dropPiece(i);
    for (const o of [this.wire, this.slideWall]) if (o) { this.scene.remove(o); o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    this.wire = null; this.slideWall = null; this.ghost = null; this.rivals = []; this.gates.clear(); this.powers.clear();
  }
  private dropPiece(i: number) {
    const g = this.pieces.get(i)!; this.scene.remove(g); this.pieces.delete(i);
    g.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); if (o.userData.own) { const m = o.material as THREE.MeshStandardMaterial; m.map?.dispose(); m.dispose(); } } });
  }

  /** Kickers, rails, gates, pads, power-ups and the arches: things that need their own meshes */
  private buildPiece(c: Chunk) {
    const g = new THREE.Group(), t = this.track, summer = this.level.season === 'summer', L = this.level.length;
    const at = (d: number, u: number, up = 0) => worldPos(t, d, u, t.terrain(d, u) + up);
    const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material = this.pieceMat, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; g.add(m); return m; };
    for (const k of c.kickers) g.add(this.ground.ramp(k, this.accent, summer));
    for (const r of c.rails) {
      const parts: THREE.BufferGeometry[] = [], n = Math.ceil((r.d1 - r.d0) / 4), col = new THREE.Color(this.accent).getHex();
      for (let i = 0; i < n; i++) {
        const a = at(lerp(r.d0, r.d1, i / n), r.u, r.h - 0.08), b = at(lerp(r.d0, r.d1, (i + 1) / n), r.u, r.h - 0.08), len = a.distanceTo(b);
        const bar = new THREE.BoxGeometry(0.34, 0.12, len); bar.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), V().subVectors(b, a).normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
        parts.push(paint(bar, i % 2 ? col : 0xf5f5f2, this.level.theme.night ? 0.9 : 0.12));
        if (i % 2 === 0) parts.push(paint(new THREE.BoxGeometry(0.12, r.h + 0.5, 0.12).translate(a.x, a.y - (r.h + 0.5) / 2, a.z), 0x2f3640));
      }
      mesh(merge(...parts));
    }
    for (const q of c.gates) {
      const poles: THREE.BufferGeometry[] = [], flags: THREE.Mesh[] = [];
      for (const s of [-1, 1]) {
        const p = at(q.d, q.u + (s * q.w) / 2);
        poles.push(paint(new THREE.CylinderGeometry(0.05, 0.05, 2.7, 7).translate(p.x, p.y + 1.35, p.z), q.red ? 0xd92435 : 0x1767da));
        const f = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.05, 5, 1), q.red ? this.flag.red : this.flag.blue); f.position.set(p.x - s * 0.53, p.y + 2, p.z); f.castShadow = true;
        const a = f.geometry.attributes.position; for (let i = 0; i < a.count; i++) a.setZ(i, Math.sin((a.getX(i) + 0.5) * 5) * 0.07);
        f.geometry.computeVertexNormals(); g.add(f); flags.push(f);
      }
      mesh(merge(...poles)); this.gates.set(q, flags);
    }
    for (const q of c.pads) {
      const geo = new THREE.PlaneGeometry(3.6, 6.5, 4, 6), p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) { const w = at(q.d - 3.2 + p.getY(i) + 3.25, q.u + p.getX(i), 0.05); p.setXYZ(i, w.x, w.y, w.z); }
      mesh(geo, this.padMat, false).renderOrder = 2;
    }
    for (const q of c.powers) {
      const o = new THREE.Group(), col = { shield: 0x35d0ff, magnet: 0xff3b4e, double: 0xffc928, rocket: 0xff7a1c }[q.kind], parts: THREE.BufferGeometry[] = [];
      if (q.kind === 'shield') parts.push(paint(new THREE.OctahedronGeometry(0.5, 0).scale(0.9, 1.2, 0.45), col, 0.8));
      if (q.kind === 'magnet') { parts.push(paint(new THREE.TorusGeometry(0.34, 0.13, 8, 16, Math.PI), col, 0.6)); for (const x of [-0.34, 0.34]) parts.push(paint(new THREE.CylinderGeometry(0.13, 0.13, 0.3, 10).translate(x, -0.15, 0), 0xf3f3f3, 0.4)); }
      if (q.kind === 'double') for (const y of [-0.24, 0.24]) parts.push(paint(new THREE.CylinderGeometry(0.42, 0.42, 0.16, 20).rotateX(1.2).translate(0, y, 0), col, 0.6));
      if (q.kind === 'rocket') parts.push(paint(new THREE.ConeGeometry(0.24, 0.42, 12).translate(0, 0.55, 0), 0xffffff, 0.4), paint(new THREE.CylinderGeometry(0.24, 0.24, 0.7, 12), col, 0.7), paint(new THREE.ConeGeometry(0.2, 0.5, 10).rotateX(Math.PI).translate(0, -0.6, 0), 0xffd23e, 3));
      const m = new THREE.Mesh(merge(...parts), this.pieceMat), ring = new THREE.Mesh(paint(new THREE.TorusGeometry(0.85, 0.04, 6, 40), col, 2.2), this.pieceMat);
      o.add(m, ring); o.position.copy(at(q.d, q.u, 1.3)); g.add(o); this.powers.set(q, o);
    }
    const arch = (d: number, text: string) => {
      const w = t.halfWidth(d) + 1.2, a = at(d, -w), b = at(d, w), y = Math.max(a.y, b.y) + 6.2, col = this.accent.getHex(), cx = (a.x + b.x) / 2;
      const parts = [paint(new THREE.CylinderGeometry(0.75, 0.95, y - a.y + 2, 14).translate(a.x, (y + a.y) / 2 - 0.5, a.z), col), paint(new THREE.CylinderGeometry(0.75, 0.95, y - b.y + 2, 14).translate(b.x, (y + b.y) / 2 - 0.5, b.z), col), paint(new THREE.BoxGeometry(b.x - a.x + 1.6, 2.1, 1.3).translate(cx, y + 0.4, a.z), 0x13202e)];
      mesh(merge(...parts));
      for (const s of [1, -1]) {
        const m = new THREE.MeshStandardMaterial({ map: textTexture(text, '#13202e', '#ffffff'), emissive: 0xffffff, emissiveIntensity: this.level.theme.night ? 0.8 : 0.25 }); m.emissiveMap = m.map;
        const p = mesh(new THREE.PlaneGeometry(Math.min(16, b.x - a.x), 2), m, false); p.position.set(cx, y + 0.4, a.z + s * 0.67); if (s < 0) p.rotation.y = Math.PI; p.userData.own = true;
      }
      // Checkered line
      const n = 20, cells: THREE.BufferGeometry[] = [];
      for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) { const u = -w + 1.2 + ((i + 0.5) / n) * (2 * w - 2.4), q = at(d + j * 1.1, u, 0.06); cells.push(paint(new THREE.BoxGeometry((2 * w - 2.4) / n, 0.02, 1.14).rotateX(-Math.atan(this.level.grade)).translate(q.x, q.y, q.z), (i + j) % 2 ? 0x11161d : 0xffffff)); }
      mesh(merge(...cells), this.pieceMat, false);
    };
    if (c.i === 0) arch(9, this.level.name.toUpperCase());
    if (L >= c.i * CHUNK && L < (c.i + 1) * CHUNK) arch(L, 'FINISH');
    this.scene.add(g); this.pieces.set(c.i, g);
  }

  private refreshGround(d: number) {
    const ahead = this.level.theme.fogDensity > 0.004 ? 380 : 620;
    if (this.ground.update(d, ahead)) this.dirty = true;
    const a = Math.floor((d - 70) / CHUNK), b = Math.floor((d + Math.min(ahead, 460)) / CHUNK);
    for (const i of [...this.pieces.keys()]) if (i < a || i > b) this.dropPiece(i);
    let budget = this.pieces.size ? 1 : 99;
    for (let i = Math.max(0, a); i <= b && budget; i++) if (!this.pieces.has(i) && this.track.chunks[i]) { this.buildPiece(this.track.chunks[i]); budget--; }
    if (this.dirty) { this.dirty = false; this.scatter(Math.max(0, a), Math.floor((d + ahead) / CHUNK)); }
  }

  /** Instanced scenery for the visible chunks. Deterministic per chunk, so nothing pops when it is rebuilt. */
  private scatter(a: number, b: number) {
    const t = this.track, L = this.level, P = this.props, m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V(), p = V(), summer = L.season === 'summer', canyon = L.wall > 1.5;
    P.begin();
    const put = (k: PropKind, d: number, u: number, scale: number, rot: number, dy = 0, tilt = 0) => {
      worldPos(t, d, u, t.terrain(d, u) + dy, p); q.setFromEuler(new THREE.Euler(tilt, rot, 0)); m.compose(p, q, s.setScalar(scale)); P.put(k, m);
    };
    const segs: number[] = [], wall = (d: number, u: number) => Math.abs(t.terrain(d, u + 1) - t.terrain(d, u - 1)) / 2;
    for (let i = a; i <= b; i++) {
      const c = t.chunks[i]; if (!c) continue;
      const R = mulberry(L.seed * 977 + i * 131 + t.seed), d0 = i * CHUNK;
      for (const o of c.obstacles) if (!o.gone) {
        if (o.kind === 'pine') put(summer && !canyon ? 'pine0' : o.rot > 3 ? 'pine0' : 'pine1', o.d, o.u, o.scale * 0.82, o.rot, -0.1);
        else if (o.kind === 'rock') put(o.rot > 3 ? 'rock0' : 'rock1', o.d, o.u, o.scale, o.rot, -0.1);
        else if (o.kind === 'log') put('log', o.d, o.u, 1, -Math.atan(t.centerSlope(o.d)));
        else put('snowman', o.d, o.u, o.scale, Math.PI + (R() - 0.5));
      }
      const n = Math.round(46 * L.trees);
      for (let k = 0; k < n; k++) {
        const side = R() < 0.5 ? -1 : 1, d = d0 + R() * CHUNK, far = R() ** 1.7, u = side * (t.halfWidth(d) + 6.5 + far * 88), kind = R(), sc = 0.75 + R() * 0.75 + far * 0.2, rot = R() * 6.3;
        if (canyon && wall(d, u) > 1.1) continue;
        put(summer ? (kind < 0.35 ? 'pine0' : kind < 0.75 ? 'pine1' : 'scrub') : kind < 0.4 ? 'pine0' : kind < 0.75 ? 'pine1' : 'scrub', d, u, sc * (summer && kind >= 0.75 && !canyon ? 0.8 : 1), rot, -0.25);
      }
      for (let k = 0; k < (canyon ? 9 : 4); k++) { const d = d0 + R() * CHUNK, u = (R() < 0.5 ? -1 : 1) * (t.halfWidth(d) + 5 + R() * 24), k1 = R() < 0.5 ? 'rock0' as const : 'rock1' as const, sc = 0.5 + R() * 1.6, rot = R() * 6; if (wall(d, u) < 1.1) put(k1, d, u, sc, rot, -0.35); }
      if (summer) for (let k = 0; k < (canyon ? 16 : 78); k++) { const d = d0 + R() * CHUNK, u = (R() < 0.5 ? -1 : 1) * (t.halfWidth(d) + 1.2 + R() ** 1.6 * 16); put(R() < 0.5 ? 'tuft0' : 'tuft1', d, u, 0.7 + R() * 0.8, R() * 6, -0.03); }
      for (let k = 0; k < 3; k++) { const d = d0 + k * 20 + 10; for (const sg of [-1, 1]) put('marker', d, sg * (t.halfWidth(d) + 1.2), 1, 0, -0.1); }
      if (R() < 0.2 && !canyon && i > 0) { const sg = R() < 0.5 ? -1 : 1, d = d0 + 30; put('cabin', d, sg * (t.halfWidth(d) + 17), 1.1, sg * 1.2 + R() * 0.4, -0.3); }
      if (L.lamps) for (let k = Math.ceil(d0 / 36); k * 36 < d0 + CHUNK; k++) put(k % 2 ? 'lampA' : 'lampB', k * 36, (k % 2 ? 1 : -1) * (t.halfWidth(k * 36) + 1.6), 1, k % 2 ? 0 : Math.PI, -0.2);
      const crowd = (dd: number) => { if (dd >= d0 && dd < d0 + CHUNK) for (let k = 0; k < 46; k++) { const d = dd - 16 + R() * 26, sg = k % 2 ? 1 : -1; if (d > 0) put('fans', d, sg * (t.halfWidth(d) + 2.4 + R() * 4), 0.92 + R() * 0.2, sg * 1.3 + (R() - 0.5)); } };
      crowd(18); if (Number.isFinite(L.length)) crowd(L.length);
      if (this.lift && i % 2 === 0) { put('tower', d0 + 4, this.liftU, 1, 0, -0.3); }
    }
    P.end();
    if (this.wire) { this.scene.remove(this.wire); this.wire.geometry.dispose(); (this.wire.material as THREE.Material).dispose(); this.wire = null; }
    if (this.lift) {
      for (let i = a + (a % 2); i + 2 <= b; i += 2) for (const x of [-2.5, 2.5]) for (let k = 0; k < 6; k++) for (const f of [k / 6, (k + 1) / 6]) { const w = this.cable(i * CHUNK + 4 + f * CHUNK * 2, x); segs.push(w.x, w.y, w.z); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
      this.wire = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x20262e })); this.scene.add(this.wire);
    }
  }
  private get liftU() { return this.level.width + 26; }
  private cable(d: number, x: number) {
    const i = Math.floor((d - 4) / 120), a = i * 120 + 4, b = a + 120, f = (d - a) / 120, t = this.track, top = (q: number) => worldPos(t, q, this.liftU, t.terrain(q, this.liftU) + 12.1);
    const p = top(Math.max(0, a)).lerp(top(b), f); p.x += x; p.y -= Math.sin(f * Math.PI) * 2.4; return p;
  }

  private buildSlide(summer: boolean) {
    const n = 520, p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) { p.set([(Math.random() - 0.5) * 78, Math.random() ** 1.4 * 17, Math.random() * 26], i * 3); s[i] = Math.random(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { time: { value: 0 }, scale: { value: 500 }, a: { value: new THREE.Color(summer ? 0x9a7046 : 0xf5f9fd) }, b: { value: new THREE.Color(summer ? 0x5f4229 : 0x8fa6be) } },
      vertexShader: 'attribute float seed; uniform float time,scale; varying float vS,vH; void main(){ vS=seed; vec3 p=position; float t=time*(1.+seed); p.y+=abs(sin(t*2.+seed*30.))*2.6*seed; p.z+=sin(t*1.7+seed*20.)*2.5; p.x+=cos(t+seed*12.)*1.5; vH=p.y; vec4 q=modelViewMatrix*vec4(p,1.); gl_PointSize=min((3.5+seed*5.)*scale/max(1.,-q.z),scale*1.4); gl_Position=projectionMatrix*q; }',
      fragmentShader: 'uniform vec3 a,b; varying float vS,vH; void main(){ vec2 c=gl_PointCoord-.5; float r=length(c)*2.; float al=smoothstep(1.,.35,r)*.5; vec3 k=mix(b,a,clamp(.5-c.y+vH*.02+vS*.2,0.,1.)); gl_FragColor=vec4(k,al); }',
    });
    this.slideWall = new THREE.Points(g, m); this.slideWall.frustumCulled = false; this.slideWall.renderOrder = 5; this.scene.add(this.slideWall);
  }

  // ---------------------------------------------------------------- frame

  resize() {
    const w = innerWidth, h = innerHeight, max = this.quality === 'low' ? 0.8 : Math.min(devicePixelRatio, this.quality === 'high' ? 2 : 1.5);
    const r = Math.max(0.5, max * this.px);
    this.renderer.setPixelRatio(r); this.renderer.setSize(w, h, false); this.composer.setPixelRatio(r); this.composer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.sun.castShadow = this.quality !== 'low';
  }
  /** Trade resolution for frame rate when the GPU cannot keep up */
  private adapt(ms: number) {
    if (this.quality !== 'auto' || ms > 250) return;
    this.frameAvg = lerp(this.frameAvg, ms, 0.05);
    if (this.time - this.lastAdapt < 1.5) return;
    const old = this.px;
    if (this.frameAvg > 21) this.px = Math.max(0.5, this.px * 0.86); else if (this.frameAvg < 14 && this.px < 1) this.px = Math.min(1, this.px * 1.08);
    if (this.px !== old) { this.resize(); this.lastAdapt = this.time; this.frameAvg = 17.5; }
  }

  private syncPawn(w: Pawn, b: Body, arms: MotionState['arms'], roll: number, dt: number, extra: Partial<RiderPose> = {}) {
    const p = w.pose, t = this.track, k = t.kickerAt(b.d, b.u);
    const sd = t.slope(b.d, b.u) + (k && b.mode === 'ride' ? (t.ground(b.d + 0.4, b.u) - t.ground(b.d - 0.4, b.u)) / 0.8 - t.slope(b.d, b.u) : 0), sx = (t.terrain(b.d, b.u + 0.8) - t.terrain(b.d, b.u - 0.8)) / 1.6;
    const pitch = clamp(sd, -0.8, 0.9), bend = Math.atan(t.centerSlope(b.d));
    const n = V(-sx, 1, pitch).normalize();
    p.normal.lerp(n, b.mode === 'air' ? 1 - Math.exp(-2 * dt) : 1 - Math.exp(-14 * dt)).normalize();
    worldPos(t, b.d, b.u, b.y, p.pos);
    p.yaw = b.heading * 0.8 + bend; w.lean = damp(w.lean, b.steer * clamp(0.3 + b.speed / 26) * 0.95, 11, dt);
    Object.assign(p, { lean: w.lean, roll, crouch: b.crouch, spin: b.spin, flip: b.flip, arms, mode: b.mode, crashT: b.crashT, speed: b.speed, d: b.d, offPiste: b.offPiste > 0.35 ? b.offPiste : 0, airT: b.airT, trick: b.flip !== 0 || Math.abs(b.spin) > 1, grab: !!b.grab, ducking: 0 }, extra);
    w.rider.update(p, dt);
    w.rider.root.visible = !(b.invuln > 0 && b.mode === 'ride' && Math.sin(this.time * 26) > 0.55);
    if (w.trail && b.mode === 'ride' && b.speed > 2) { const side = V(Math.cos(p.yaw), sx, Math.sin(p.yaw)).normalize(); const summer = this.level.season === 'summer'; w.trail.add(p.pos, side, summer ? 0.12 : 0.15 + Math.abs(w.lean) * 0.12, summer ? clamp(Math.abs(w.lean) * 2 - 1) : 0.75); }
  }

  /** Board spray and rail sparks */
  private emit(b: Body, w: Pawn, dt: number) {
    if (b.mode === 'air' || b.mode === 'crash' || b.speed < 5) return;
    const p = w.pose.pos, bz = -b.speed * 0.35, summer = this.level.season === 'summer';
    if (b.mode === 'grind') { const c = new THREE.Color(4, 2.2, 0.7); for (let i = 0; i < 3; i++) this.sparks.emit(p.x, p.y, p.z + 0.4, (Math.random() - 0.5) * 4, Math.random() * 4, bz * 0.4 + Math.random() * 4, 0.06, 0.35, c, 14); return; }
    this.emitCarry += dt * (Math.abs(w.lean) * (summer ? 45 : 230) * clamp(b.speed / 24) + (summer ? b.offPiste * 40 : 14 + b.offPiste * 90));
    const s = Math.sign(w.lean) || 1;
    for (; this.emitCarry > 1; this.emitCarry--) this.sparks.emit(p.x - s * 0.12 + (Math.random() - 0.5) * 0.3, p.y + 0.06, p.z + (Math.random() - 0.3) * 0.9, -s * (1.5 + Math.random() * 5.5) * (0.35 + Math.abs(w.lean)), 0.7 + Math.random() * 3.4 * (0.3 + Math.abs(w.lean)), bz * (0.6 + Math.random() * 0.6), (summer ? 0.3 : 0.2) * (0.5 + Math.random()), 0.45 + Math.random() * 0.5, this.spray, summer ? 1.5 : 8);
  }

  onEvent(e: GameEvent) {
    const p = this.player.pose.pos.clone(), fwd = V(0, 0, -this.player.pose.speed * 0.5), kick = this.reduceMotion ? 0.25 : 1;
    if (e.type === 'land') { this.shake = Math.max(this.shake, e.impact * 0.5 * kick); this.sparks.burst(p, 24 + e.impact * 70, 3 + e.impact * 5, 0.35, this.spray, fwd, 6); }
    if (e.type === 'launch') this.sparks.burst(p, 24, 3, 0.25, this.spray, fwd);
    if (e.type === 'crash') { this.shake = 1.1 * kick; this.flash.setRGB(0.5, 0.05, 0.03); this.sparks.burst(p, 150, 9, 0.5, this.spray, fwd, 7); }
    if (e.type === 'smash') { const q = worldPos(this.track, e.d, e.u, this.track.terrain(e.d, e.u) + 0.8); this.sparks.burst(q, 90, 8, 0.45, this.level.season === 'summer' ? new THREE.Color(0xffc928) : this.spray, fwd); this.dirty = true; this.shake = Math.max(this.shake, 0.25 * kick); }
    if (e.type === 'boost' || e.type === 'pad' || (e.type === 'power' && e.kind === 'rocket')) this.flash.copy(this.accent).multiplyScalar(0.35);
    if (e.type === 'coin') this.sparks.burst(p.clone().add(V(0, 0.9, 0)), 5, 2.4, 0.09, new THREE.Color(2.4, 1.6, 0.3), fwd.multiplyScalar(1.6), 3);
    if (e.type === 'gate') { const f = this.gates.get(e.gate); f?.forEach((m) => (m.material = e.hit ? this.flag.hit : this.flag.miss)); }
    if (e.type === 'finish') for (let i = 0; i < 260; i++) this.sparks.emit(p.x + (Math.random() - 0.5) * 16, p.y + 2 + Math.random() * 5, p.z - 8 - Math.random() * 14, (Math.random() - 0.5) * 8, 4 + Math.random() * 7, (Math.random() - 0.5) * 6, 0.16, 2.6, new THREE.Color().setHSL(Math.random(), 0.95, 0.58), 5);
  }

  /** The front end: the rider stands on the start line and copies the player live. */
  renderMenu(m: MotionState, dt: number) {
    this.time += dt;
    const w = this.player, t = this.track, d = 24, p = w.pose;
    worldPos(t, d, 0, t.terrain(d, 0), p.pos);
    p.normal.set(0, 1, t.slope(d, 0)).normalize();
    p.yaw = 0; p.mode = 'ride'; p.lean = damp(p.lean, -m.steer * 0.35, 8, dt); p.roll = -m.roll; p.crouch = m.crouch; const f = (v: V3): V3 => [-v[0], v[1], v[2]]; p.arms = { lu: f(m.arms.ru), ll: f(m.arms.rl), ru: f(m.arms.lu), rl: f(m.arms.ll) }; p.speed = 0; p.d = d; p.spin = 0; p.flip = 0;
    this.hop = m.jump && this.hop <= 0 ? 0.6 : Math.max(0, this.hop - dt);
    p.pos.y += Math.sin((this.hop / 0.6) * Math.PI) * 0.7;
    w.rider.root.visible = true;
    w.rider.update(p, dt);
    this.refreshGround(d);
    this.common(d, dt, null);
    this.draw(dt);
  }
  private hop = 0; private env: THREE.WebGLRenderTarget | null = null; private sunDir = V(0, 1, 0);

  render(g: Game, m: MotionState, dtReal: number, paused: boolean) {
    const dt = paused ? 0 : dtReal * g.timeScale, b = g.body;
    this.time += dt;
    this.syncPawn(this.player, b, m.arms, m.roll, dt);
    g.rivals.forEach((r, i) => {
      const w = this.rivals[i], o = r.bot.out;
      w.arms = poseArms({ steer: b.mode === 'crash' ? 0 : r.body.steer, leftUp: o.leftUp, rightUp: o.rightUp, spread: o.spread || (g.phase === 'done' && r.time > 0) }, w.arms, 1 - Math.exp(-8 * dt));
      this.syncPawn(w, r.body, w.arms, r.body.steer * 0.35, dt);
      w.rider.root.visible = w.rider.loose.visible = Math.abs(r.body.d - b.d) < 260;
    });
    if (this.ghost && this.ghostData) this.syncGhost(g, dt);
    if (dt) this.emit(b, this.player, dt);
    const gone = g.track.chunks[Math.floor(b.d / CHUNK)]?.obstacles.filter((o) => o.gone).length ?? 0;
    if (gone !== this.goneCount) { this.goneCount = gone; this.dirty = true; }
    this.refreshGround(b.d);
    for (const [q, o] of this.powers) { o.visible = !q.taken; o.rotation.y = this.time * 2; o.children[1].rotation.x = this.time * 1.3; }
    if (this.slideWall) {
      const d = b.d - g.slideGap - 6, u = this.slideWall.material as THREE.ShaderMaterial;
      worldPos(this.track, Math.max(d, -60), 0, this.track.spine(d) - 1, this.slideWall.position); u.uniforms.time.value = this.time;
      this.shake = Math.max(this.shake, clamp(1 - g.slideGap / 40) * 0.16 * (this.reduceMotion ? 0.2 : 1));
    }
    this.shieldMesh.visible = b.shield; this.shieldMesh.position.copy(this.player.pose.pos).add(V(0, 0.95, 0));
    this.common(b.d, dt, g);
    if (!paused) this.adapt(dtReal * 1000);
    this.draw(dtReal);
  }

  private syncGhost(g: Game, dt: number) {
    const a = this.ghostData!, f = g.time / 0.1, i = Math.floor(f), w = this.ghost!, o = i * 7;
    if (o + 14 > a.length) { w.rider.root.visible = false; return; }
    const k = f - i, v = (j: number) => lerp(a[o + j], a[o + 7 + j], k), p = w.pose, d = v(0), u = v(1), t = this.track;
    worldPos(t, d, u, t.terrain(d, u) + v(2), p.pos); p.normal.set(0, 1, t.slope(d, u)).normalize(); p.yaw = v(3) * 0.8 + Math.atan(t.centerSlope(d)); p.lean = v(3) * 0.6; p.spin = v(4); p.flip = v(5); p.crouch = v(6); p.mode = v(2) > 1.3 ? 'air' : 'ride'; p.d = d;
    w.rider.root.visible = Math.abs(d - g.body.d) > 2.5;
    w.rider.update(p, dt);
  }

  private common(d: number, dt: number, g: Game | null) {
    const t = this.track, P = this.props, m = new THREE.Matrix4(), p = V();
    P.begin('coin', 'chair');
    for (const c of t.near(d - 6, d + 190)) for (const q of c.coins) if (!q.taken) { worldPos(t, q.d, q.u, t.terrain(q.d, q.u) + q.y, p); P.put('coin', m.makeTranslation(p.x, p.y, p.z)); }
    if (this.lift) for (let i = Math.floor((d - 40) / 30); i < (d + 420) / 30; i++) for (const s of [-1, 1]) { const dd = i * 30 + ((this.time * 4 * s) % 30); if (dd > 8) { const w = this.cable(dd, s * 2.5); m.makeRotationZ(Math.sin(this.time + i) * 0.05).setPosition(w); P.put('chair', m); } }
    P.end('coin', 'chair'); P.update(this.time);
    this.padMat.uniforms.time.value = this.time; (this.shieldMesh.material as THREE.ShaderMaterial).uniforms.time.value = this.time;
    this.moveCamera(g, dt);
    const at = this.player.pose.pos;
    // Snap the shadow frustum to texels so edges do not crawl
    const sn = 0.05; this.sun.target.position.set(Math.round(at.x / sn) * sn, at.y, Math.round((at.z - 14) / sn) * sn);
    this.sun.position.copy(this.sun.target.position).add(this.sunDir.clone().multiplyScalar(120));
    this.rim.position.copy(at).add(V(2, 3.5, 7)); this.rim.target.position.copy(at);
    const scale = this.renderer.domElement.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.sparks.update(dt, scale); this.weather.update(this.camera.position, dt, this.time, scale);
    if (this.slideWall) (this.slideWall.material as THREE.ShaderMaterial).uniforms.scale.value = scale;
    this.sky.update(this.camera.position, t.spine(d) - 60, this.time);
  }

  private moveCamera(g: Game | null, dt: number) {
    const p = this.player.pose.pos, t = this.track, pos = V(), look = V();
    let fov = 60, roll = 0;
    const wide = clamp((this.camera.aspect - 1) * 1.2);
    if (this.cam === 'menu' || this.cam === 'garage') {
      this.orbit += dt * 0.16;
      const a = this.cam === 'garage' ? Math.PI - 0.5 + Math.sin(this.orbit) * 0.5 : Math.PI - 0.3 + Math.sin(this.orbit) * 0.16, r = this.cam === 'garage' ? 3.2 : 3.9;
      pos.set(p.x + Math.sin(a) * r, p.y + 1.15 + Math.cos(a) * r * this.level.grade * -0.55, p.z + Math.cos(a) * r);
      // Keep the rider in the free part of the screen, beside the menu panel
      const right = V(Math.cos(a), 0, -Math.sin(a));
      look.copy(p).add(V(0, 0.98, 0)).addScaledVector(right, -1.15 * wide);
      if (g === null && this.cam === 'menu') look.y += 0.05;
      fov = 46;
    } else if (this.cam === 'finish') {
      this.orbit += dt * 0.35;
      pos.set(p.x + Math.sin(this.orbit + 2.4) * 5, p.y + 1.7, p.z + Math.cos(this.orbit + 2.4) * 5); look.copy(p).add(V(0, 0.9, 0)); fov = 50;
    } else {
      const b = g!.body, back = 3.9 + b.speed * 0.03 + (b.mode === 'air' ? 0.9 : 0), d = b.d - back;
      const u = b.u * 0.86, floor = t.terrain(d, u) + 1.1;
      worldPos(t, d, u, Math.max(floor, lerp(t.terrain(d, u), p.y + back * this.level.grade, b.mode === 'air' ? 0.75 : 0.35) + 1.95), pos);
      worldPos(t, b.d + 9, lerp(b.u, 0, 0.12), lerp(t.terrain(b.d + 9, b.u), p.y - 9 * this.level.grade, b.mode === 'air' ? 0.7 : 0.35) + 1.05, look);
      fov = 60 + (this.reduceMotion ? 0 : clamp((b.speed - 20) / 26) * 15 + (b.boost > 0 ? 6 : 0)); roll = this.reduceMotion ? 0 : -this.player.lean * 0.07;
    }
    // Portrait and narrow windows need a wider lens to keep the slope in view
    if (this.camera.aspect < 1) fov = Math.min(88, fov * 1.25);
    if (this.snap) { this.camPos.copy(pos); this.camLook.copy(look); this.snap = false; }
    else {
      const chase = this.cam === 'chase';
      if (chase) { // no lag along the run, soft sideways and vertically
        const k = 1 - Math.exp(-9 * dt), kv = 1 - Math.exp(-7 * dt);
        this.camPos.set(lerp(this.camPos.x, pos.x, k), lerp(this.camPos.y, pos.y, kv), lerp(this.camPos.z, pos.z, 1 - Math.exp(-22 * dt)));
        this.camLook.set(lerp(this.camLook.x, look.x, k), lerp(this.camLook.y, look.y, kv), lerp(this.camLook.z, look.z, 1 - Math.exp(-22 * dt)));
      } else { const k = 1 - Math.exp(-3.2 * dt); this.camPos.lerp(pos, k); this.camLook.lerp(look, k); }
    }
    this.fov = damp(this.fov, fov, 4, dt); this.camRoll = damp(this.camRoll, roll, 6, dt); this.shake = Math.max(0, this.shake - dt * 1.7);
    const s = this.shake * this.shake * 0.55, n = (f: number) => Math.sin(this.time * f) * s;
    this.camera.position.copy(this.camPos).add(V(n(61), n(73), n(53)));
    this.camera.lookAt(this.camLook); this.camera.rotateZ(this.camRoll + n(47) * 0.08);
    if (Math.abs(this.camera.fov - this.fov) > 0.02) { this.camera.fov = this.fov; this.camera.updateProjectionMatrix(); }
    const u = this.grade.uniforms, b = g?.body;
    u.blur.value = damp(u.blur.value, b && this.cam === 'chase' && !this.reduceMotion ? clamp((b.speed - 26) / 26) * 0.12 + (b.boost > 0 ? 0.09 : 0) : 0, 5, dt);
    this.flash.multiplyScalar(Math.exp(-4 * dt)); u.flash.value.copy(this.flash); u.time.value = this.time % 10;
  }
  setCam(c: CamMode, cut = false) { if (this.cam !== c) { this.cam = c; if (cut) this.snap = true; } }
  /** Belly displacement of the player's rider, in metres (0 in winter) */
  get wobble() { return this.player?.rider.wobble ?? 0; }

  private draw(dt: number) { this.composer.render(dt); }
}
