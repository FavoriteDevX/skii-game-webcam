import * as THREE from 'three';

/** Scanned and photographed assets, packed by scripts/assets. All CC0; see CREDITS.md. */
interface SkyInfo { sunY: number; v: number; horizon: [number, number, number] }
interface RockData { p: number[]; n: number[]; i: number[] }
export interface RiderPart { name: string; geo: THREE.BufferGeometry }
export interface RiderData { bones: string[]; rest: Record<string, THREE.Vector3>; info: { headTop: number; eye: [number, number, number] }; parts: RiderPart[] }

export const art = {
  tex: {} as Record<string, THREE.Texture>, skies: {} as Record<string, SkyInfo>, means: {} as Record<string, [number, number, number]>, rocks: [] as RockData[], riders: {} as Record<'winter' | 'summer', RiderData>,
};
const url = (f: string) => `${import.meta.env.BASE_URL}art/${f}`;
const TILE = ['asphalt', 'grass', 'sand', 'rock', 'cliff', 'snow'], CUT = ['fir', 'fir2', 'leaf', 'oak', 'quiver', 'grass', 'fanw', 'fans'], SKY = ['partly', 'mountain', 'golden', 'clear', 'overcast', 'dusk', 'veld'];

async function texture(file: string, o: { srgb?: boolean; tile?: boolean; mip?: boolean; aniso?: number } = {}) {
  const r = await fetch(url(file)); if (!r.ok) throw new Error(`Missing file ${file}`);
  const b = await createImageBitmap(await r.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(b); t.flipY = false;
  if (o.srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (o.tile) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = o.aniso ?? 1; t.generateMipmaps = o.mip ?? true; if (!t.generateMipmaps) t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true; return t;
}

async function rider(name: 'winter' | 'summer') {
  const b = await (await fetch(url(`${name}.rider`))).arrayBuffer(), n = new DataView(b).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
  const parts: RiderPart[] = h.parts.map((p: { name: string; a: Record<string, [number, number, string]> }) => {
    const geo = new THREE.BufferGeometry(), at = (k: string) => { const [o, len, t] = p.a[k], s = 4 + n + o; return t === '<f4' ? new Float32Array(b.slice(s, s + len * 4)) : t === '<u2' ? new Uint16Array(b.slice(s, s + len * 2)) : new Uint8Array(b.slice(s, s + len)); };
    for (const [k, size] of [['position', 3], ['normal', 3], ['uv', 2], ['coord', 2], ['skinIndex', 4]] as const) geo.setAttribute(k, new THREE.BufferAttribute(at(k), size));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(at('skinWeight'), 4, true)); geo.setIndex(new THREE.BufferAttribute(at('index'), 1));
    return { name: p.name, geo };
  });
  art.riders[name] = { bones: h.bones, rest: Object.fromEntries(Object.entries(h.rest).map(([k, v]) => [k, new THREE.Vector3(...(v as [number, number, number]))])), info: h.info, parts };
}

export async function loadArt(progress: (f: number) => void) {
  const jobs: Promise<unknown>[] = [], put = (k: string, p: Promise<THREE.Texture>) => jobs.push(p.then((t) => (art.tex[k] = t)));
  for (const k of TILE) { put(k, texture(`t_${k}.webp`, { srgb: true, tile: true, aniso: 8 })); put(`${k}N`, texture(`t_${k}_n.webp`, { tile: true, aniso: 4 })); }
  put('fabricN', texture('t_fabric_n.webp', { tile: true, aniso: 4 }));
  for (const k of CUT) { put(`i_${k}`, texture(`i_${k}.webp`, { srgb: true, aniso: 2 })); put(`i_${k}N`, texture(`i_${k}_n.webp`)); }
  for (const k of SKY) put(`sky_${k}`, texture(`sky_${k}.webp`, { mip: false }));
  for (const k of ['skin', 'eyes', 'brows', 'hair_summer', 'shoes_winter', 'shoes_summer']) put(k, texture(`${k}.webp`, { srgb: true, aniso: 4 }));
  jobs.push(rider('winter'), rider('summer'), fetch(url('art.json')).then((r) => r.json()).then((j) => { art.skies = j.skies; art.means = j.means; art.rocks = j.rocks; }));
  let done = 0; await Promise.all(jobs.map((j) => j.then(() => progress(++done / jobs.length))));
  for (const k of SKY) { art.tex[`sky_${k}`].wrapS = THREE.RepeatWrapping; }
}
