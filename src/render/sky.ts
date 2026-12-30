import * as THREE from 'three';
import type { Season, Theme } from '../game/levels';
import { fbm, mulberry, noise2 } from '../core/math';
import { art } from './art';

export const NOISE = /* glsl */ `
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*vn(p); p=mat2(1.6,1.2,-1.2,1.6)*p+7.3; a*=.5; } return s; }
`;

/** Sun direction: compass heading from the level, height from the photograph */
export function sunDir(t: Theme) {
  const v = new THREE.Vector3(...t.sun).normalize(), s = t.sky ? art.skies[t.sky] : null;
  if (s) { const y = Math.max(s.sunY, 0.17), h = Math.sqrt(1 - y * y) / Math.hypot(v.x, v.z); v.set(v.x * h, y, v.z * h); }
  return v;
}
/** Photographs vary in exposure: bring every horizon to the same brightness */
const gain = (t: Theme) => { const h = t.sky ? art.skies[t.sky].horizon : [0.7, 0.7, 0.7]; return Math.min(1.15, 0.72 / (h[0] * 0.21 + h[1] * 0.72 + h[2] * 0.07)); };
/** Colour of the air at the horizon, so terrain fades into the sky behind it */
export function hazeColor(t: Theme) {
  const f = new THREE.Color(t.fog), s = t.sky ? art.skies[t.sky] : null;
  return s ? new THREE.Color(...s.horizon).multiply(new THREE.Color(t.skyTint ?? 0xffffff)).multiplyScalar(0.72 * gain(t)).lerp(f, t.fogDensity > 0.004 ? 0.5 : 0.3) : f;
}

const skyFrag = /* glsl */ `
#define PI 3.14159265
varying vec3 vDir; uniform vec3 zenith,horizon,groundC,glow,sunDir,sunColor; uniform float night,aurora,clouds,time,photoV; uniform sampler2D photo; uniform vec3 tint,haze; uniform float bake;
${NOISE}
void main(){
  vec3 d=normalize(vDir); float y=d.y;
  if(photoV>0.){
    // Photographed sky, turned so its sun sits where the level wants it
    float a=atan(d.x*sunDir.z-d.z*sunDir.x,dot(d.xz,sunDir.xz));
    float row=(.5-asin(clamp(y,-1.,1.))/PI)/photoV;
    vec3 e=textureLod(photo,vec2(.5+a/(2.*PI),1.-min(row,.985)),0.).rgb; e=min(e,.965)+(h21(gl_FragCoord.xy+time)-.5)/255.; e*=e;
    vec3 c=e/(1.-e)*tint; gl_FragColor=vec4(mix(c,mix(haze,groundC,bake),smoothstep(mix(.035,-.01,bake),mix(-.01,-.2,bake),y)),1.); return;
  }
  vec3 c=mix(horizon,zenith,pow(clamp(y*1.25+.02,0.,1.),.55));
  c=mix(c,groundC,smoothstep(0.02,-.25,y));
  float s=max(dot(d,sunDir),0.);
  c+=glow*(pow(s,6.)*.28+pow(s,48.)*.45)*(night>.5?.25:1.);
  if(night>.5){
    vec2 p=d.xz/(abs(y)+.25)*34.; vec2 id=floor(p); float r=h21(id);
    vec2 o=vec2(h21(id+3.1),h21(id+7.7))*.6+.2; float tw=.6+.4*sin(time*(1.+r*3.)+r*60.);
    c+=smoothstep(.09*r+.03,0.,length(fract(p)-o))*step(.62,r)*tw*smoothstep(.0,.3,y)*vec3(.8,.9,1.2)*1.3;
    float band=exp(-pow(dot(d,normalize(vec3(.6,.35,.2)))*3.2,2.)); c+=band*fbm(d.xz*5.+d.y*3.)*.09*vec3(.7,.7,1.1)*smoothstep(0.,.3,y);
    float m=smoothstep(.9990,.9993,s); c=mix(c,vec3(1.5,1.55,1.7)*(.75+.35*fbm(d.xy*60.)),m);
  } else { c+=sunColor*smoothstep(.9988,.9996,s)*9.; }
  if(y>.0){
    vec2 q=d.xz/(y+.12);
    float n=fbm(q*1.1+time*.004); n=smoothstep(.62-.32*clouds,.95-.2*clouds,n+.18*fbm(q*3.3-time*.006));
    vec3 cc=mix(horizon*1.05+.08,sunColor*.35+horizon*.75,pow(s,3.)*.8+.3);
    c=mix(c,night>.5?horizon*.55:cc,n*smoothstep(.02,.25,y)*clamp(clouds*1.2,0.,.9));
  }
  if(aurora>.01 && y>.03){
    vec2 q=d.xz/(y+.35); vec3 a=vec3(0);
    for(int i=0;i<5;i++){ float f=float(i); vec2 p=q*(1.+f*.05); float w=vn(vec2(p.x*1.6+time*.05,p.y*.8+3.))*2.2+p.x*.5;
      float l=exp(-pow((fract(w*.5+f*.013)-.5)*5.5,2.)); float ray=.55+.45*vn(vec2(p.x*22.+time*.35,f*.4));
      a+=l*ray*mix(vec3(.08,1.,.55),vec3(.55,.18,1.),f/4.+.25*vn(p*2.)); }
    c+=a*.3*aurora*smoothstep(.03,.22,y)*(1.-smoothstep(.65,1.,y));
  }
  gl_FragColor=vec4(c,1.);
}`;

/** Dome + distant mountain ring. Both follow the camera. */
export class Sky {
  readonly group = new THREE.Group();
  readonly mat: THREE.ShaderMaterial;
  private peaks: THREE.Mesh;
  private dome: THREE.Mesh;

  constructor(t: Theme, season: Season, canyon: boolean) {
    const C = (h: number) => new THREE.Color(h);
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        zenith: { value: C(t.zenith) }, horizon: { value: C(t.horizon) }, groundC: { value: C(t.ground) }, glow: { value: C(t.glow) }, sunDir: { value: sunDir(t) },
        sunColor: { value: C(t.sunColor) }, night: { value: t.night }, aurora: { value: t.aurora }, clouds: { value: t.clouds }, time: { value: 0 },
        photo: { value: t.sky ? art.tex[`sky_${t.sky}`] : null }, photoV: { value: t.sky ? art.skies[t.sky].v : 0 }, tint: { value: C(t.skyTint ?? 0xffffff).multiplyScalar(gain(t)) }, haze: { value: hazeColor(t) }, bake: { value: 0 },
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: skyFrag,
    });
    const dome = this.dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 32), this.mat);
    dome.frustumCulled = false; dome.renderOrder = -2;
    this.peaks = this.mountains(t, season, canyon);
    this.group.add(dome, this.peaks);
  }

  private mountains(t: Theme, season: Season, canyon: boolean) {
    const N = 300, M = 26, pos: number[] = [], idx: number[] = [], rnd = mulberry(5)() * 50;
    for (let j = 0; j <= M; j++) for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2, r = 950 + (j / M) * 1500, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const ridge = 1 - Math.abs(noise2(x * 0.0015 + rnd, z * 0.0015)), ridge2 = 1 - Math.abs(noise2(x * 0.0043, z * 0.0043 + rnd));
      const env = Math.sin(Math.min(1, (j / M) * 1.15) * Math.PI) ** 0.75;
      let h = (env || 0) * (ridge ** 2 * 400 + ridge2 ** 2 * 130 + fbm(x * 0.014, z * 0.014, 3) * 80);
      if (canyon && season === 'summer') h = Math.round(h / 95) * 95 * 0.7 + h * 0.3;
      if (season === 'summer' && !canyon) h *= 0.72;
      pos.push(x, h - 60, z);
    }
    for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + N + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
      fog: false, side: THREE.DoubleSide,
      uniforms: {
        sunDir: { value: sunDir(t) }, sunColor: { value: new THREE.Color(t.sunColor).multiplyScalar(t.sunPower * 0.3) }, amb: { value: new THREE.Color(t.ambient) },
        haze: { value: hazeColor(t) }, hazeK: { value: Math.min(1, 0.16 + t.fogDensity * 75) }, snow: { value: new THREE.Color(t.snow) },
        summer: { value: season === 'summer' ? 1 : 0 }, canyon: { value: canyon ? 1 : 0 }, rockT: { value: art.tex.rock }, rockN: { value: art.tex.rockN },
      },
      vertexShader: 'varying vec3 vN,vP; void main(){ vN=normal; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: /* glsl */ `varying vec3 vN,vP; uniform vec3 sunDir,sunColor,amb,haze,snow; uniform float hazeK,summer,canyon; uniform sampler2D rockT,rockN; ${NOISE}
        void main(){ vec3 n=normalize(vN); if(n.y<0.)n=-n; float k=fbm(vP.xz*.02), k2=fbm(vP.xy*.05);
          vec2 q=vec2(atan(vP.z,vP.x)*1500.,vP.y*1.3)/260.; vec3 rn=texture2D(rockN,q).xyz-.5, rm=texture2D(rockN,q*3.7).xyz-.5; float rl=dot(texture2D(rockT,q*1.7).rgb,vec3(.33))*2.6;
          n=normalize(n+vec3(k-.5,0.,k2-.5)*.5+vec3(rn.x+rm.x*.8,rn.y+rm.y*.8,rn.x-rm.x)*1.1);
          float s=smoothstep(.42,.72,n.y+(k-.5)*.5+vP.y*.0004);
          vec3 rock=mix(vec3(.16,.17,.21),vec3(.32,.30,.31),k2);
          rock*=.45+.6*rl; vec3 low=mix(vec3(.10,.23,.10),vec3(.25,.34,.13),k); vec3 mesa=mix(vec3(.55,.24,.13),vec3(.78,.46,.26),step(.5,fract(vP.y*.022+k*.4)));
          vec3 top=mix(low,rock,smoothstep(150.,330.,vP.y+k*120.)); top=mix(top,snow,smoothstep(330.,400.,vP.y+k*110.)*s);
          vec3 a=mix(mix(rock,snow,s),mix(top,mesa,canyon),summer);
          float l=max(dot(n,sunDir),0.); vec3 c=a*(sunColor*l+amb*.42);
          float hz=clamp(hazeK+.35*exp(-max(vP.y,0.)*.006),0.,1.); gl_FragColor=vec4(mix(c,haze,hz),1.); }`,
    }));
    m.frustumCulled = false; m.renderOrder = -1;
    return m;
  }

  /** Blurred copy of the sky that lights every surface in the scene */
  light(r: THREE.WebGLRenderer) {
    const g = new THREE.PMREMGenerator(r), s = new THREE.Scene(); s.add(new THREE.Mesh(this.dome.geometry, this.mat));
    this.mat.uniforms.bake.value = 1; const rt = g.fromScene(s, 0.02, 1, 5000); this.mat.uniforms.bake.value = 0; g.dispose(); return rt;
  }

  update(cam: THREE.Vector3, baseY: number, time: number) {
    this.mat.uniforms.time.value = time;
    this.group.position.copy(cam);
    this.peaks.position.y = baseY - cam.y;
  }
  dispose() { this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose(); } }); }
}
