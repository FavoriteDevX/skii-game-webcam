import * as THREE from 'three';

/** CPU-driven point sprites: snow spray, dust, sparks, confetti */
export class Particles {
  readonly points: THREE.Points;
  private n = 0;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array; private data: Float32Array; private life: Float32Array; private grav: Float32Array;
  constructor(private max = 1800) {
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3); this.col = new Float32Array(max * 3); this.data = new Float32Array(max * 2); this.life = new Float32Array(max * 2); this.grav = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3)); g.setAttribute('data', new THREE.BufferAttribute(this.data, 2));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { scale: { value: 500 } },
      vertexShader: 'attribute vec3 color; attribute vec2 data; varying vec3 vC; varying float vA; uniform float scale; void main(){ vC=color; vA=data.y; vec4 p=modelViewMatrix*vec4(position,1.); gl_PointSize=min(data.x*scale/max(.3,-p.z),scale*.5); vA*=smoothstep(1.2,3.6,-p.z); gl_Position=projectionMatrix*p; }',
      fragmentShader: 'varying vec3 vC; varying float vA; void main(){ vec2 q=gl_PointCoord-.5; float r=length(q)*2.; float n=sin(q.x*7.+vC.r*40.+vA*3.)*sin(q.y*9.+vA*4.); float a=smoothstep(1.,.0,r+n*.3)*vA*.6; if(a<.01)discard; gl_FragColor=vec4(vC,a); }',
    }));
    this.points.frustumCulled = false;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, c: THREE.Color, gravity = 9) {
    const i = this.n; this.n = (this.n + 1) % this.max;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3); this.col.set([c.r, c.g, c.b], i * 3); this.data[i * 2] = size; this.life.set([life, life], i * 2); this.grav[i] = gravity;
  }
  burst(p: THREE.Vector3, count: number, power: number, size: number, c: THREE.Color, drift = new THREE.Vector3(), gravity = 9) {
    for (let i = 0; i < count; i++) { const a = Math.random() * 6.28, s = power * (0.3 + Math.random() * 0.7); this.emit(p.x + (Math.random() - 0.5) * 0.7, p.y + Math.random() * 0.4, p.z + (Math.random() - 0.5) * 0.7, Math.cos(a) * s * 0.6 + drift.x, s * (0.3 + Math.random() * 0.7) + drift.y, Math.sin(a) * s * 0.6 + drift.z, size * (0.5 + Math.random()), 0.6 + Math.random() * 0.7, c, gravity); }
  }
  update(dt: number, scale: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = scale;
    const drag = Math.exp(-1.6 * dt);
    for (let i = 0; i < this.max; i++) {
      const l = this.life[i * 2]; if (l <= 0) { this.data[i * 2 + 1] = 0; continue; }
      this.life[i * 2] = l - dt; const f = Math.max(0, (l - dt) / this.life[i * 2 + 1]);
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      for (let k = 0; k < 3; k++) { this.vel[i * 3 + k] *= drag; this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt; }
      this.data[i * 2 + 1] = Math.min(1, f * 1.6) * 0.8; this.data[i * 2] *= 1 + dt * 0.7;
    }
    for (const a of ['position', 'color', 'data']) this.points.geometry.attributes[a].needsUpdate = true;
  }
}

/** Falling snow, pollen or blown dust in a box that wraps around the camera */
export class Weather {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  constructor(amount: number, wind: number, color: number, dust: boolean) {
    const n = Math.round(400 + amount * 6500), p = new Float32Array(n * 3), s = new Float32Array(n);
    for (let i = 0; i < n; i++) { p.set([Math.random() * 60, Math.random() * 34, Math.random() * 60], i * 3); s[i] = Math.random(); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { cam: { value: new THREE.Vector3() }, off: { value: new THREE.Vector3() }, time: { value: 0 }, scale: { value: 500 }, color: { value: new THREE.Color(color) }, size: { value: dust ? 0.045 : 0.075 } },
      vertexShader: `attribute float seed; uniform vec3 cam,off; uniform float time,scale,size; varying float vA; void main(){ vec3 b=vec3(60.,34.,60.);
        vec3 q=position+off*(.75+seed*.5)+vec3(sin(time*1.3+seed*40.),0.,cos(time*1.1+seed*50.))*.5; vec3 w=mod(q-cam+b*.5,b)-b*.5+cam; vec4 p=modelViewMatrix*vec4(w,1.); float d=-p.z;
        vA=smoothstep(1.2,4.,d)*smoothstep(30.,16.,d)*(.45+.55*seed); gl_PointSize=clamp(size*(.6+seed)*scale/max(d,.5),1.,26.); gl_Position=projectionMatrix*p; }`,
      fragmentShader: 'uniform vec3 color; varying float vA; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(color,smoothstep(1.,.2,r)*vA); }',
    });
    this.wind = dust ? new THREE.Vector3(-3 - wind * 3, -0.35, -1) : new THREE.Vector3(-wind * 2.2, -1.6 - wind * 0.9, 0);
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false;
  }
  private wind: THREE.Vector3;
  update(cam: THREE.Vector3, dt: number, time: number, scale: number) {
    const u = this.mat.uniforms; u.cam.value.copy(cam); u.off.value.addScaledVector(this.wind, dt); u.time.value = time; u.scale.value = scale;
  }
  dispose() { this.points.geometry.dispose(); this.mat.dispose(); }
}

/** The line left behind the board */
export class Trail {
  readonly mesh: THREE.Mesh;
  private i = 0; private last = new THREE.Vector3(1e9, 0, 0); private a: THREE.BufferAttribute; private f: THREE.BufferAttribute;
  constructor(color: number, opacity: number, private n = 420) {
    const g = new THREE.BufferGeometry(), idx: number[] = [];
    this.a = new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3); this.f = new THREE.BufferAttribute(new Float32Array(n * 2 * 2), 2);
    g.setAttribute('position', this.a); g.setAttribute('fade', this.f);
    for (let i = 0; i < n; i++) { const a = i * 2, b = ((i + 1) % n) * 2; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, uniforms: { color: { value: new THREE.Color(color) }, op: { value: opacity } },
      vertexShader: 'attribute vec2 fade; varying vec2 vF; void main(){ vF=fade; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform vec3 color; uniform float op; varying vec2 vF; void main(){ float e=1.-pow(abs(vF.x),6.); gl_FragColor=vec4(color*(.8+.35*vF.x),op*vF.y*e); }',
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
  }
  add(p: THREE.Vector3, side: THREE.Vector3, width: number, strength: number) {
    if (p.distanceToSquared(this.last) < 0.12) return;
    this.last.copy(p);
    const i = this.i;
    this.a.setXYZ(i * 2, p.x - side.x * width, p.y - side.y * width + 0.035, p.z - side.z * width); this.a.setXYZ(i * 2 + 1, p.x + side.x * width, p.y + side.y * width + 0.035, p.z + side.z * width);
    this.f.setXY(i * 2, -1, strength); this.f.setXY(i * 2 + 1, 1, strength);
    this.i = (i + 1) % this.n;
    this.f.setXY(this.i * 2, -1, 0); this.f.setXY(this.i * 2 + 1, 1, 0); // gap at the seam of the ring
    for (const k of [0, 1]) this.a.setXYZ(this.i * 2 + k, p.x, p.y, p.z);
    const old = (this.i + 1) % this.n; this.f.setXY(old * 2, -1, 0); this.f.setXY(old * 2 + 1, 1, 0);
    this.a.needsUpdate = this.f.needsUpdate = true;
  }
}
