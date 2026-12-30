import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Season } from '../game/levels';
import { art } from './art';
import { NOISE } from './sky';

type ColorFn = (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color;
type Geo = THREE.BufferGeometry;
const v = new THREE.Vector3(), nv = new THREE.Vector3();
const C = (h: number) => new THREE.Color(h);

/** Bake a colour into a geometry and flatten it so parts can be merged into one draw call. */
export function paint(g: Geo, color: number | ColorFn, glow = 0): Geo {
  const o = g.index ? g.toNonIndexed() : g;
  if (!o.attributes.normal) o.computeVertexNormals();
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
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: opts.roughness ?? 0.8, metalness: opts.metalness ?? 0 });
  m.onBeforeCompile = (s) => {
    s.uniforms.time = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow; varying vec3 vL; uniform float time;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n vGlow=glow; vL=position;
        ${opts.spin ? 'float sa=time*3.2+instanceMatrix[3].z*.35; transformed.xz=mat2(cos(sa),-sin(sa),sin(sa),cos(sa))*transformed.xz; transformed.y+=sin(time*2.4+instanceMatrix[3].z*.35)*.12;' : ''}
        ${opts.sway ? 'float sw=transformed.y*transformed.y*.0016; transformed.x+=sin(time*1.5+instanceMatrix[3].x+instanceMatrix[3].z*.3)*sw;' : ''}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying float vGlow; varying vec3 vL; ${NOISE}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\n float grain=fbm(vL.xy*vec2(2.,9.)+vL.z*3.); diffuseColor.rgb*=mix(1.,.62+.76*grain,step(vGlow,.01));')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(roughness+(grain-.5)*.25,.05,1.);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=vColor.rgb*vGlow;');
  };
  m.userData.time = time;
  m.customProgramCacheKey = () => `prop${+!!opts.spin}${+!!opts.sway}`;
  return m;
}

/**
 * Photoscanned plants, drawn as a card that turns to the camera and shows the
 * matching side of the plant out of eight baked views, with baked normals.
 */
function impostor(key: string, W: number, H: number, cols: number, rows: number, o: { snow?: boolean; vary?: number; sway?: number; people?: boolean } = {}) {
  const n = cols * rows, time = { value: 0 };
  const vert = (s: { vertexShader: string; uniforms: Record<string, THREE.IUniform> }) => {
    s.uniforms.time = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vC; varying vec3 vF; varying vec3 vRt; varying float vRnd; uniform float time;')
      .replace('#include <begin_vertex>', `
        vec3 at=instanceMatrix[3].xyz, eye=cameraPosition-at; float face=atan(eye.x,eye.z), rot=atan(instanceMatrix[2].x,instanceMatrix[2].z), al=${o.people ? '0.' : 'face-rot'};
        float loc=face-rot; vec3 transformed=vec3(cos(loc)*position.x*${W.toFixed(3)},position.y*${H.toFixed(3)},-sin(loc)*position.x*${W.toFixed(3)});
        transformed.x+=sin(time*1.3+at.x+at.z*.3)*position.y*position.y*${(o.sway ?? 0.06).toFixed(3)};
        ${o.people ? 'transformed.y+=abs(sin(time*5.+at.z*2.))*.12;' : ''}
        vRnd=fract(sin(dot(at.xz,vec2(12.9,78.2)))*43758.5); vC=vec2(position.x+.5,position.y); vRt=vec3(cos(face),0.,-sin(face));
        float f=${o.people ? `floor(vRnd*${n}.)` : `fract(al/6.2831853+1.)*${n}.`}; vF=vec3(floor(f),mod(floor(f)+1.,${n}.),${o.people ? '0.' : 'smoothstep(.3,.7,fract(f))'});`);
  };
  const sample = `varying vec2 vC; varying vec3 vF; varying vec3 vRt; varying float vRnd;
    vec2 cell(float i){ return (vec2(mod(i,${cols}.),${rows - 1}.-floor(i/${cols}.))+clamp(vC,.004,.996))/vec2(${cols}.,${rows}.); }
    vec4 card(sampler2D t){ return mix(texture2D(t,cell(vF.x)),texture2D(t,cell(vF.y)),vF.z); }`;
  const alpha = `{ vec2 px=vC*${cols > 1 ? '480.' : '900.'}; float lod=.5*log2(max(dot(dFdx(px),dFdx(px)),dot(dFdy(px),dFdy(px)))); diffuseColor.a*=1.+max(0.,lod)*.32; }`;
  const m = new THREE.MeshStandardMaterial({ map: art.tex[`i_${key}`], normalMap: art.tex[`i_${key}N`], roughness: 0.85, alphaTest: 0.42, side: THREE.DoubleSide });
  m.alphaToCoverage = true;
  m.onBeforeCompile = (s) => {
    vert(s);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${sample} ${NOISE}`)
      .replace('#include <map_fragment>', `diffuseColor*=card(map); ${alpha}
        vec3 bn=card(normalMap).xyz*2.-1.; vec3 wn=normalize(vRt*bn.x+vec3(0.,bn.y,0.)+cross(vRt,vec3(0.,1.,0.))*bn.z);
        ${o.people ? '' : `diffuseColor.rgb*=${(o.snow ? 1.15 : 1.75).toFixed(2)}*mix(vec3(1.),vec3(.72+.6*vRnd,.80+.4*fract(vRnd*7.),.75+.3*fract(vRnd*13.)),${(o.vary ?? 1).toFixed(2)});`}
        ${o.snow ? 'float lum=dot(diffuseColor.rgb,vec3(.33)); float sn=smoothstep(.12,.5,wn.y+(fbm(vC*vec2(15.,24.)+vRnd*90.)-.5)*1.3+(lum-.05)*2.-.1+.25*vRnd); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.90,.96),sn*.93);' : ''}`)
      .replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(mat3(viewMatrix)*wn); vec3 nonPerturbedNormal=normal;').replace('#include <normal_fragment_maps>', '');
  };
  m.customProgramCacheKey = () => `imp${W}${H}${cols}${o.snow}${o.people}`;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: art.tex[`i_${key}`], alphaTest: 0.42, side: THREE.DoubleSide });
  depth.onBeforeCompile = (s) => { vert(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${sample}`).replace('#include <map_fragment>', `diffuseColor*=card(map); ${alpha}`); };
  depth.customProgramCacheKey = () => `impd${W}${H}${cols}${o.people}`;
  m.userData.time = time;
  return { geo: new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), mat: m, depth };
}

/** Scanned boulders with photographed rock projected from three sides */
function boulder(i: number) {
  const r = art.rocks[i], g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(r.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(r.n, 3)); g.setIndex(r.i);
  return g;
}
function rockMaterial(snowy: boolean, canyon: boolean) {
  const key = canyon && !snowy ? 'cliff' : 'rock', m = new THREE.MeshStandardMaterial({ roughness: 0.92 });
  const tint = snowy ? (canyon ? [0.3, 0.44, 0.52] : [0.2, 0.2, 0.22]) : canyon ? [0.46, 0.23, 0.13] : [0.3, 0.26, 0.21];
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { rT: { value: art.tex[key] }, rN: { value: art.tex[`${key}N`] }, rM: { value: new THREE.Vector3(...art.means[key]) }, rC: { value: new THREE.Vector3(...tint) } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP,vWn;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vP=(instanceMatrix*vec4(position,1.)).xyz; vWn=mat3(instanceMatrix)*normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vP,vWn; uniform sampler2D rT,rN; uniform vec3 rM,rC; ${NOISE}`)
      .replace('#include <color_fragment>', `vec3 wn=normalize(vWn), bl=pow(abs(wn),vec3(4.)); bl/=bl.x+bl.y+bl.z; vec3 q=vP/1.9;
        diffuseColor.rgb=(texture2D(rT,q.zy).rgb*bl.x+texture2D(rT,q.xz).rgb*bl.y+texture2D(rT,q.xy).rgb*bl.z)/rM*rC;
        vec2 nx=texture2D(rN,q.zy).xy-.5, ny=texture2D(rN,q.xz).xy-.5, nz=texture2D(rN,q.xy).xy-.5; vec3 bw=vec3(0.,nx.y,nx.x)*bl.x+vec3(ny.x,0.,ny.y)*bl.y+vec3(nz.x,nz.y,0.)*bl.z; float sn=0.;
        ${snowy ? 'sn=smoothstep(.45,.68,wn.y+(fbm(vP.xz*2.3)-.5)*.6+bw.y*.4); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.88,.92,.97),sn);' : ''}`)
      .replace('#include <normal_fragment_maps>', 'normal=normalize(normal+mat3(viewMatrix)*bw*2.6*(1.-sn*.8));');
  };
  m.customProgramCacheKey = () => `rock${snowy}${canyon}`;
  return m;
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
  for (const x of [-1.7, 1.7]) for (const z of [-2.52, 2.52]) parts.push(paint(new THREE.BoxGeometry(1.1, 1.1, 0.06).translate(x, 1.6, z), 0xffc36b, 0.8));
  for (const z of [-1.2, 1.2]) for (const x of [-3.02, 3.02]) parts.push(paint(new THREE.BoxGeometry(0.06, 1.1, 1.1).translate(x, 1.6, z), 0xffc36b, 0.8));
  parts.push(paint(new THREE.BoxGeometry(0.9, 2, 0.08).translate(0, 0.8, 2.53), 0x3a2417), paint(new THREE.BoxGeometry(0.8, 2.2, 0.8).translate(1.8, 5, -0.8), 0x6a6460));
  return merge(...parts);
}
const lamp = (color: number) => merge(paint(new THREE.CylinderGeometry(0.08, 0.13, 7.4, 7).translate(0, 3.6, 0), 0x2a3140), paint(new THREE.BoxGeometry(2.2, 0.1, 0.1).translate(-0.9, 7.2, 0), 0x2a3140), paint(new THREE.BoxGeometry(1.1, 0.12, 0.5).translate(-1.6, 7.1, 0), color, 3.2));
const marker = (snowy: boolean) => (snowy
  ? merge(paint(new THREE.CylinderGeometry(0.045, 0.045, 1.9, 6).translate(0, 0.95, 0), 0xff4a1c), paint(new THREE.CylinderGeometry(0.05, 0.05, 0.28, 6).translate(0, 1.75, 0), 0x18222e))
  : merge(paint(new THREE.BoxGeometry(0.16, 1, 0.1).translate(0, 0.5, 0), 0xf5f2ea), paint(new THREE.BoxGeometry(0.17, 0.16, 0.12).translate(0, 0.82, 0), 0xff4a1c, 0.6)));
const tower = () => merge(paint(new THREE.CylinderGeometry(0.2, 0.34, 12, 8).translate(0, 6, 0), 0x59636f), paint(new THREE.BoxGeometry(5.4, 0.26, 0.3).translate(0, 11.9, 0), 0x59636f), ...[-2.5, 2.5].map((x) => paint(new THREE.CylinderGeometry(0.28, 0.28, 0.5, 10).rotateX(1.57).translate(x, 12.1, 0), 0x2a3038)));
function chair(color: number) {
  const parts = [paint(new THREE.CylinderGeometry(0.035, 0.035, 2.4, 5).translate(0, -1.2, 0), 0x3a424d), paint(new THREE.BoxGeometry(1.9, 0.1, 0.55).translate(0, -2.4, 0), color), paint(new THREE.BoxGeometry(1.9, 0.75, 0.08).translate(0, -2, 0.3), color)];
  for (const [x, c] of [[-0.45, 0x2b8fe0], [0.45, 0xffc928]]) parts.push(paint(new THREE.CapsuleGeometry(0.21, 0.45, 3, 8).translate(x, -1.9, 0), c), paint(new THREE.IcosahedronGeometry(0.17, 1).translate(x, -1.35, 0), 0x20262e), paint(new THREE.BoxGeometry(0.34, 0.18, 0.5).translate(x, -2.25, -0.35), 0x222b36));
  return merge(...parts);
}
const coin = () => merge(paint(new THREE.CylinderGeometry(0.36, 0.36, 0.09, 20).rotateX(Math.PI / 2), 0xffb414, 0.12), paint(new THREE.TorusGeometry(0.36, 0.055, 6, 20), 0xffcf4a, 0.15), paint(new THREE.OctahedronGeometry(0.17, 0).scale(1, 1.3, 0.55), 0xffe08a, 0.25));
export type PropKind = 'pine0' | 'pine1' | 'rock0' | 'rock1' | 'log' | 'snowman' | 'cabin' | 'lampA' | 'lampB' | 'marker' | 'tuft0' | 'tuft1' | 'tower' | 'chair' | 'coin' | 'fans' | 'scrub';

/** All instanced scenery and pickups for one season */
export class Props {
  readonly group = new THREE.Group();
  private meshes = new Map<PropKind, THREE.InstancedMesh>();
  private counts = new Map<PropKind, number>();
  private mats: THREE.Material[];

  constructor(season: Season, canyon: boolean, accent: number) {
    const w = season === 'winter';
    const solid = propMaterial(), stone = rockMaterial(w, canyon), spin = propMaterial({ spin: true, roughness: 0.3, metalness: 0.55 });
    this.mats = [solid, stone, spin];
    const add = (k: PropKind, g: Geo, max: number, mat: THREE.Material = solid, shadow = true) => {
      const m = new THREE.InstancedMesh(g, mat, max); m.count = 0; m.frustumCulled = false; m.castShadow = m.receiveShadow = shadow;
      this.meshes.set(k, m); this.group.add(m);
    };
    const plant = (k: PropKind, max: number, i: ReturnType<typeof impostor>, shadow = true) => { add(k, i.geo, max, i.mat, shadow); this.meshes.get(k)!.customDepthMaterial = i.depth; this.mats.push(i.mat, i.depth); };
    const fir = () => impostor('fir', 5.98, 8.88, 4, 2, { snow: w, vary: 0.7 }), fir2 = () => impostor('fir2', 4.83, 7.81, 4, 2, { snow: w, vary: 0.7 }), aloe = () => impostor('quiver', 2.5, 5.05, 4, 2, { sway: 0.02, vary: 0.5 }), oak = () => impostor('oak', 12.4, 6.55, 4, 2, { vary: 0.8 });
    plant('pine0', 700, w ? fir() : canyon ? aloe() : impostor('leaf', 11.2, 8.4, 4, 2, { vary: 0.6 })); plant('pine1', 700, w ? fir2() : canyon ? aloe() : oak());
    add('rock0', boulder(0), 260, stone); add('rock1', boulder(1), 260, stone);
    add('log', w ? log() : barrier(), 60); add('snowman', w ? snowman() : beachBall(), 40);
    add('cabin', cabin(w), 14); add('lampA', lamp(accent), 40); add('lampB', lamp(w ? 0xffd9a0 : 0xff4fb0), 40);
    add('marker', marker(w), 110, solid, false);
    if (!w) { const g = { sway: 0.05, vary: 0.9 }; plant('tuft0', 900, impostor('grass', 0.95, 0.55, 1, 1, g), false); plant('tuft1', 900, impostor('grass', 0.7, 0.62, 1, 1, g), false); }
    plant('scrub', 500, w ? fir() : canyon ? aloe() : oak());
    add('tower', tower(), 14); add('chair', chair(accent), 40); add('coin', coin(), 320, spin, false);
    plant('fans', 180, impostor(w ? 'fanw' : 'fans', 1.9, 2.1, 4, 1, { people: true, sway: 0 }));
  }
  begin(...kinds: PropKind[]) { for (const k of kinds.length ? kinds : this.meshes.keys()) this.counts.set(k, 0); }
  put(k: PropKind, m: THREE.Matrix4) { const c = this.counts.get(k)!, mesh = this.meshes.get(k)!; if (c < mesh.instanceMatrix.count) { mesh.setMatrixAt(c, m); this.counts.set(k, c + 1); } }
  end(...kinds: PropKind[]) { for (const k of kinds.length ? kinds : this.meshes.keys()) { const m = this.meshes.get(k)!; m.count = this.counts.get(k)!; m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; } }
  update(time: number) { for (const m of this.mats) if (m.userData.time) m.userData.time.value = time; }
  dispose() { for (const m of this.meshes.values()) { m.geometry.dispose(); m.dispose(); } this.mats.forEach((m) => m.dispose()); }
}
