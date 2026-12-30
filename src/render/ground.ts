import * as THREE from 'three';
import type { Level } from '../game/levels';
import { CHUNK, rampRise, type Chunk, type Kicker, type Track } from '../game/track';
import { art } from './art';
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

/** Photographed surfaces, sampled twice at different scales and angles so the tiling never lines up */
const PHOTO = /* glsl */ `
  uniform sampler2D aT,aN,bT,bN,cT,cN; uniform vec3 aM,bM,cM; const mat2 TW=mat2(.8,.6,-.6,.8);
  vec3 tap(sampler2D t, vec3 m, vec2 p, float s){ return mix(texture2D(t,p/s).rgb,texture2D(t,TW*p/(s*3.3)).rgb,.42)/m; }
  vec2 bump(sampler2D t, vec2 p, float s){ return (texture2D(t,p/s).xy-.5)*1.5+(texture2D(t,TW*p/(s*3.3)).xy-.5)*TW*.9; }
`;
const SNOW_COLOR = /* glsl */ `
  float dist=length(vViewPosition); float near=1.-smoothstep(12.,75.,dist);
  float drift=fbm(vW.xz*.09); vec2 xz=vW.xz;
  float piste=1.-smoothstep(-2.5,-.5,vT.z);
  vec3 sn=tap(aT,aM,xz,3.1);
  vec3 col=diffuse*mix(vec3(1.),sn,.28+.2*near)*mix(vec3(1.),shadeC*1.3,.10*drift);
  float cord=sin(vT.x*17.)*.5+.5; col*=1.-piste*near*.07*cord;
  float steep=1.-normalize(vWN).y; float rk=smoothstep(.34,.46,steep+(fbm(xz*.35+vW.y*.2)-.5)*.42)*(1.-piste);
  vec2 wall=vec2(vW.z,vW.y+vW.x*.2);
  vec3 rock=tap(bT,bM,wall,7.)*mix(vec3(.12,.125,.145),vec3(.30,.30,.32),drift);
  if(canyon>.5) rock=mix(vec3(.10,.34,.50),vec3(.52,.80,.90),fbm(vec2((vW.x+vW.z)*.12,vW.y*.55)))*mix(vec3(1.),tap(bT,bM,wall,9.),.45);
  col=mix(col,rock,rk);
  float ice=vE.w; float crack=smoothstep(.035,.0,abs(vn(xz*.55)-.5))*.6+smoothstep(.03,.0,abs(vn(xz*1.7+4.)-.5))*.3;
  col=mix(col,mix(vec3(.16,.44,.62),vec3(.50,.76,.86),drift)+crack*.3,ice*.9);
  diffuseColor.rgb=col;
  vec2 sb=bump(aN,xz,3.1)*(.55+.5*(1.-piste))*near+(vec2(fbm(xz*.7),fbm(xz.yx*.7+9.))-.5)*.5*(1.-.7*piste);
  vec2 rb=bump(bN,wall,7.);
  vec3 bumpW=mix(vec3(cos(vT.x*17.)*.17*piste*near+sb.x,0.,sb.y)*(1.-ice),vec3(rb.x*.4,rb.y,rb.x)*1.3,rk);`;
const ROAD_COLOR = /* glsl */ `
  float dist=length(vViewPosition); float near=1.-smoothstep(14.,90.,dist); vec2 xz=vW.xz;
  float drift=fbm(xz*.09), fine=vn(xz*9.);
  float road=1.-smoothstep(-.12,.04,vT.z+(vn(xz*2.3)-.5)*.3+(fine-.5)*.12);
  vec3 asp=tap(aT,aM,xz,1.7)*mix(vec3(.075,.076,.080),vec3(.125,.122,.118),smoothstep(.25,.7,fbm(xz*.31)));
  asp*=1.-.28*smoothstep(1.1,.2,abs(abs(vT.x)-2.4))*smoothstep(.2,.7,vn(vT.yy*.05)); // tyre-darkened lanes
  float seam=smoothstep(.05,.015,abs(fract(vT.y/9.)-.5)*9.); float crk=smoothstep(.012,0.,abs(fbm(xz*.8)-.47))*smoothstep(.5,.65,vn(xz*.11));
  asp*=1.-.55*max(seam*.8,crk)*near;
  float worn=smoothstep(.12,.5,vn(xz*5.)*.6+tap(aT,aM,xz,1.1).g*.4);
  float edge=smoothstep(.075,.05,abs(vT.z+.95)); float dash=smoothstep(.075,.05,abs(vT.x))*step(.45,fract(vT.y/9.));
  asp=mix(asp,vec3(.72,.71,.67),edge*worn*.92); asp=mix(asp,vec3(.80,.50,.07),dash*worn*.92);
  vec3 g=tap(bT,bM,xz,2.6);
  vec3 grass=g*mix(vec3(.085,.135,.030),vec3(.19,.22,.065),smoothstep(.3,.7,drift)); grass=mix(grass,g*vec3(.30,.25,.12),smoothstep(.52,.75,fbm(xz*.035+9.)));
  vec2 wall=vec2(vW.z,vW.y+vW.x*.2); vec3 rk=tap(cT,cM,wall,canyon>.5?13.:7.); vec3 rock=rk*vec3(.27,.235,.20);
  if(canyon>.5){ grass=g*mix(vec3(.42,.23,.12),vec3(.58,.36,.20),drift); rock=mix(vec3(dot(rk,vec3(.33))),rk,.8)*mix(vec3(.36,.15,.08),vec3(.60,.33,.19),vn(vec2(vW.y*.5+drift*2.,1.))); }
  float steep=1.-normalize(vWN).y; float cl=smoothstep(.20,.38,steep+(drift-.5)*.3); vec3 land=mix(grass,rock,cl);
  land=mix(land,g.g*vec3(.27,.22,.155),smoothstep(1.5,.1,vT.z+(fine-.5))*.85);
  float ice=vE.w*road; vec3 col=mix(land,asp,road); col=mix(col,vec3(.022,.028,.034),ice*.85);
  diffuseColor.rgb=col*diffuse;
  vec2 ab=bump(aN,xz,1.7), gb=bump(bN,xz,2.6), rb=bump(cN,wall,canyon>.5?13.:7.);
  vec3 bumpW=mix(mix(vec3(gb.x,0.,gb.y)*1.1,vec3(rb.x*.4,rb.y,rb.x)*1.3,cl),vec3(ab.x,0.,ab.y)*.75*near*(1.-ice),road);`;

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
    const canyon = level.wall > 1.5, names = summer ? ['asphalt', canyon ? 'sand' : 'grass', canyon ? 'cliff' : 'rock'] : ['snow', 'rock', 'rock'], photo: Record<string, THREE.IUniform> = {};
    names.forEach((k, i) => { const c = 'abc'[i]; photo[c + 'T'] = { value: art.tex[k] }; photo[c + 'N'] = { value: art.tex[`${k}N`] }; photo[c + 'M'] = { value: new THREE.Vector3(...art.means[k]) }; });
    const m = new THREE.MeshStandardMaterial({ color: summer ? 0xffffff : level.theme.snow, roughness: summer ? 0.93 : 0.8 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, photo);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${COMMON_V}`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vT=track; vE=extra; vW=position; vWN=normal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${COMMON_F}${PHOTO}`)
        .replace('#include <color_fragment>', summer ? ROAD_COLOR : SNOW_COLOR)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.12,ice*.9);')
        .replace('#include <normal_fragment_maps>', 'normal=normalize(normal+mat3(viewMatrix)*bumpW);')
        .replace('#include <emissivemap_fragment>', summer ? 'totalEmissiveRadiance+=vE.rgb*diffuseColor.rgb*1.5;' : `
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
        for (const q of lamps) { const s = 0.62 / (1 + ((q.d - d) ** 2 + (q.u - u) ** 2) / 38) ** 1.5; if (s > 0.02) { r += q.c.r * s; g += q.c.g * s; b += q.c.b * s; } }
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
