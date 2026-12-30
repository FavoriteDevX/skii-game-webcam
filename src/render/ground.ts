import * as THREE from 'three';
import type { Level } from '../game/levels';
import { CHUNK, rampRise, type Chunk, type Kicker, type Track } from '../game/track';
import { NOISE } from './sky';

/** Cross-section sample points: dense on the run, sparse on the hillsides */
const COLS: number[] = [];
for (let u = 0; u <= 18; u += 1.2) COLS.push(u);
for (let u = 20; u < 150; u *= 1.16) COLS.push(u);
const US = [...COLS.slice(1).reverse().map((u) => -u), ...COLS];
const STEP = 2;

export const worldPos = (t: Track, d: number, u: number, y: number, out = new THREE.Vector3()) => out.set(t.center(d) + u, y, -d);

const COMMON_V = 'attribute vec3 track; attribute vec4 extra; varying vec3 vT; varying vec4 vE; varying vec3 vW; varying vec3 vWN;';
const COMMON_F = `varying vec3 vT; varying vec4 vE; varying vec3 vW; varying vec3 vWN; uniform vec3 shadeC; uniform float canyon; ${NOISE}`;

const SNOW_COLOR = /* glsl */ `
  float dist=length(vViewPosition); float near=1.-smoothstep(12.,70.,dist);
  float drift=fbm(vW.xz*.09), fine=vn(vW.xz*7.);
  vec3 col=diffuse*mix(vec3(1.),shadeC*1.25,.16*drift+.05*fine*near);
  float piste=1.-smoothstep(-2.5,-.5,vT.z);
  float cord=sin(vT.x*17.)*.5+.5; col*=1.-piste*near*.055*cord;
  float steep=1.-normalize(vWN).y; float rk=smoothstep(.36,.52,steep+(fbm(vW.xz*.35+vW.y*.2)-.5)*.35)*(1.-piste);
  vec3 rock=mix(vec3(.13,.14,.18),vec3(.34,.35,.40),fbm(vec2(vW.x+vW.z,vW.y*2.2)*.35));
  if(canyon>.5) rock=mix(vec3(.16,.42,.58),vec3(.62,.86,.93),fbm(vec2((vW.x+vW.z)*.12,vW.y*.55)));
  col=mix(col,rock,rk);
  float ice=vE.w; float crack=smoothstep(.035,.0,abs(vn(vW.xz*.55)-.5))*.6+smoothstep(.03,.0,abs(vn(vW.xz*1.7+4.)-.5))*.3;
  col=mix(col,mix(vec3(.22,.58,.78),vec3(.62,.88,.96),drift)+crack*.35,ice*.9);
  diffuseColor.rgb=col;`;
const ROAD_COLOR = /* glsl */ `
  float dist=length(vViewPosition); float near=1.-smoothstep(10.,60.,dist);
  float drift=fbm(vW.xz*.09), fine=vn(vW.xz*9.);
  float road=1.-smoothstep(-.25,.05,vT.z+(vn(vW.xz*1.3)-.5)*.35);
  vec3 asp=mix(vec3(.085,.09,.105),vec3(.15,.15,.16),drift)*(1.-.22*near*(h21(floor(vW.xz*28.))-.5));
  asp*=1.-.3*smoothstep(.02,0.,abs(fbm(vW.xz*.9)-.47))*near*smoothstep(.4,.6,vn(vW.xz*.11));
  float worn=.55+.45*vn(vW.xz*2.4);
  float edge=smoothstep(.13,.07,abs(vT.z+.95)); float dash=smoothstep(.13,.08,abs(vT.x))*step(.45,fract(vT.y/9.));
  asp=mix(asp,vec3(.86,.85,.80),edge*worn); asp=mix(asp,vec3(.98,.66,.08),dash*worn);
  vec3 grass=mix(vec3(.13,.30,.055),vec3(.34,.46,.10),drift+.25*(fine-.5)); grass=mix(grass,vec3(.56,.50,.22),smoothstep(.55,.75,fbm(vW.xz*.035+9.)));
  vec3 rock=mix(vec3(.25,.20,.16),vec3(.48,.40,.32),fbm(vec2(vW.x+vW.z,vW.y*2.)*.35));
  if(canyon>.5){ grass=mix(vec3(.62,.36,.19),vec3(.82,.56,.33),drift+.2*(fine-.5)); float st=vn(vec2(vW.y*1.1+drift*2.,1.)); rock=mix(vec3(.50,.17,.09),vec3(.86,.48,.26),st); }
  float steep=1.-normalize(vWN).y; vec3 land=mix(grass,rock,smoothstep(.22,.42,steep+(drift-.5)*.3));
  land=mix(land,vec3(.45,.38,.28),smoothstep(1.6,.2,vT.z+(fine-.5)));
  vec3 col=mix(land,asp,road); float ice=vE.w*road; col=mix(col,vec3(.03,.045,.06),ice*.85);
  diffuseColor.rgb=col*diffuse;`;

/** Streams terrain chunks around the player. */
export class Ground {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  readonly rampMaterial: THREE.MeshStandardMaterial;
  private uniforms = { shadeC: { value: new THREE.Color() }, canyon: { value: 0 } };
  private live = new Map<number, THREE.Mesh>();
  private index: THREE.BufferAttribute;
  /** Pools of lamp light baked into the surface */
  lamps: (d: number) => { d: number; u: number; c: THREE.Color }[] = () => [];

  constructor(private track: Track, level: Level) {
    const summer = level.season === 'summer';
    this.uniforms.shadeC.value.set(level.theme.shade);
    this.uniforms.canyon.value = level.wall > 1.5 ? 1 : 0;
    this.material = this.makeMaterial(level, summer);
    this.rampMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: summer ? 0.75 : 0.85, side: THREE.DoubleSide });
    const n = US.length, rows = CHUNK / STEP, idx: number[] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i, b = a + n; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    this.index = new THREE.BufferAttribute(new Uint16Array(idx), 1);
  }

  private makeMaterial(level: Level, summer: boolean) {
    const m = new THREE.MeshStandardMaterial({ color: summer ? 0xffffff : level.theme.snow, roughness: summer ? 0.9 : 0.78 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${COMMON_V}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vT=track; vE=extra; vW=position; vWN=normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${COMMON_F}`)
        .replace('#include <color_fragment>', summer ? ROAD_COLOR : SNOW_COLOR)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.1,ice*.95);')
        .replace('#include <normal_fragment_maps>', summer ? `
          normal=normalize(normal+(mat3(viewMatrix)*vec3(vn(vW.xz*14.)-.5,0.,vn(vW.zx*14.+5.)-.5))*.35*near*(1.-ice));` : `
          { float c=cos(vT.x*17.)*.16*piste*near*(1.-ice); vec2 b=vec2(vn(vW.xz*2.6)-.5,vn(vW.zx*2.6+8.)-.5)*.34*near*(1.-ice);
            normal=normalize(normal+mat3(viewMatrix)*vec3(c+b.x,0.,b.y)); }`)
        .replace('#include <emissivemap_fragment>', summer ? 'totalEmissiveRadiance+=vE.rgb*diffuseColor.rgb*3.2;' : `
          totalEmissiveRadiance+=vE.rgb*diffuseColor.rgb;
          { vec2 g=vW.xz*26.; vec2 id=floor(g); float r=h21(id); vec3 V=normalize(cameraPosition-vW);
            float ph=fract(r*17.+dot(V,vec3(3.1,5.3,4.7))*2.2); float sp=smoothstep(.93,1.,ph)*step(.82,r)*smoothstep(.45,.1,length(fract(g)-.5));
            totalEmissiveRadiance+=sp*(1.-smoothstep(5.,34.,dist))*directionalLights[0].color*.75*(1.-ice)*(1.-rk); }`);
    };
    return m;
  }

  private build(c: Chunk) {
    const t = this.track, n = US.length, rows = CHUNK / STEP + 1;
    const pos = new Float32Array(rows * n * 3), nor = new Float32Array(rows * n * 3), tr = new Float32Array(rows * n * 3), ex = new Float32Array(rows * n * 4);
    // Heights with a one-row apron so normals match across chunk borders
    const H = new Float32Array((rows + 2) * n), cx = new Float32Array(rows + 2);
    for (let j = -1; j <= rows; j++) { const d = c.i * CHUNK + j * STEP; cx[j + 1] = t.center(d); for (let i = 0; i < n; i++) H[(j + 1) * n + i] = t.terrain(d, US[i]); }
    const lamps = this.lamps(c.i * CHUNK);
    let k = 0;
    for (let j = 0; j < rows; j++) {
      const d = c.i * CHUNK + j * STEP, w = t.halfWidth(d), bend = (cx[j + 2] - cx[j]) / (2 * STEP);
      for (let i = 0; i < n; i++, k++) {
        const u = US[i];
        pos.set([cx[j + 1] + u, H[(j + 1) * n + i], -d], k * 3);
        const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
        const hx = (H[(j + 1) * n + i1] - H[(j + 1) * n + i0]) / (US[i1] - US[i0]);
        const hd = (H[(j + 2) * n + i] - H[j * n + i]) / (2 * STEP) - hx * bend;
        const l = Math.hypot(hx, 1, hd);
        nor.set([-hx / l, 1 / l, hd / l], k * 3);
        tr.set([u, d, Math.abs(u) - w], k * 3);
        let r = 0, g = 0, b = 0, ice = 0;
        for (const q of lamps) { const s = 1.5 / (1 + ((q.d - d) ** 2 + (q.u - u) ** 2) / 46); if (s > 0.02) { r += q.c.r * s; g += q.c.g * s; b += q.c.b * s; } }
        for (const ch of t.near(d - 100, d)) for (const q of ch.ices) {
          const e = Math.max(Math.abs(u - q.u) / (q.w / 2), Math.abs(d - (q.d0 + q.d1) / 2) / ((q.d1 - q.d0) / 2));
          ice = Math.max(ice, Math.min(1, Math.max(0, (1.08 - e) * 4)));
        }
        ex.set([r, g, b, ice], k * 4);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('track', new THREE.BufferAttribute(tr, 3)); geo.setAttribute('extra', new THREE.BufferAttribute(ex, 4));
    geo.setIndex(this.index); geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, this.material);
    m.receiveShadow = true;
    return m;
  }

  /** Returns true when the set of visible chunks changed. */
  update(d: number, ahead: number) {
    const a = Math.floor((d - 70) / CHUNK), b = Math.floor((d + ahead) / CHUNK);
    let changed = false, budget = this.live.size ? 1 : 99;
    for (let i = Math.max(0, a); i <= b && budget; i++) if (!this.live.has(i) && this.track.chunks[i]) {
      const m = this.build(this.track.chunks[i]); this.live.set(i, m); this.group.add(m); changed = true; budget--;
    }
    for (const [i, m] of this.live) if (i < a || i > b) { m.geometry.dispose(); this.group.remove(m); this.live.delete(i); changed = true; }
    return changed;
  }
  dispose() { for (const m of this.live.values()) m.geometry.dispose(); this.material.dispose(); this.rampMaterial.dispose(); }

  /** A kicker: a solid wedge of snow or plywood with a bright lip */
  ramp(k: Kicker, accent: THREE.Color, summer: boolean) {
    const t = this.track, S = 12, pos: number[] = [], col: number[] = [], idx: number[] = [];
    const base = new THREE.Color(summer ? 0xb98a56 : 0xe9f2fb), dark = new THREE.Color(summer ? 0x5b4027 : 0x8db4dc);
    const c = new THREE.Color(), hw = k.w / 2;
    const quad = (a: number[], b: number[], cc: number[], d: number[], color: THREE.Color) => {
      const o = pos.length / 3; pos.push(...a, ...b, ...cc, ...d); for (let i = 0; i < 4; i++) col.push(color.r, color.g, color.b); idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    const P = (d: number, u: number, y: number) => [t.center(d) + u, y, -d];
    for (let i = 0; i < S; i++) {
      const d0 = k.d0 + (k.len * i) / S, d1 = k.d0 + (k.len * (i + 1)) / S;
      const h0 = rampRise(k, d0) + 0.03, h1 = rampRise(k, Math.min(d1, k.d0 + k.len - 1e-4)) + 0.03, strips = 6;
      for (let j = 0; j < strips; j++) {
        const u0 = k.u - hw + (k.w * j) / strips, u1 = k.u - hw + (k.w * (j + 1)) / strips;
        const stripe = i >= S - 1 || ((j === 0 || j === strips - 1) && i % 2 === 0);
        c.copy(stripe ? accent : base); if (!stripe && summer && i % 3 === 0) c.multiplyScalar(0.9);
        quad(P(d0, u0, t.terrain(d0, u0) + h0), P(d0, u1, t.terrain(d0, u1) + h0), P(d1, u1, t.terrain(d1, u1) + h1), P(d1, u0, t.terrain(d1, u0) + h1), c);
      }
      for (const s of [-1, 1]) { const u = k.u + s * hw, y0 = t.terrain(d0, u), y1 = t.terrain(d1, u); quad(P(d0, u, y0 - 0.4), P(d0, u, y0 + h0), P(d1, u, y1 + h1), P(d1, u, y1 - 0.4), dark); }
    }
    const e = k.d0 + k.len, y = t.terrain(e, k.u);
    quad(P(e, k.u - hw, y - 0.6), P(e, k.u + hw, y - 0.6), P(e, k.u + hw, y + k.h + 0.03), P(e, k.u - hw, y + k.h + 0.03), dark);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.rampMaterial); m.castShadow = m.receiveShadow = true;
    return m;
  }
}
