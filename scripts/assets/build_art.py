#!/usr/bin/env python3
"""Packs Poly Haven (CC0) scans into small web files in public/art.
Usage: build_art.py <dir with tx/ hdri/ ph/ bake/> public/art
"""
import json, sys
import numpy as np
from PIL import Image
S, OUT = sys.argv[1].rstrip('/') + '/', sys.argv[2].rstrip('/') + '/'

def read_hdr(f):
    b = open(f, 'rb').read(); i = b.index(b'\n\n') + 2; j = b.index(b'\n', i); d = b[i:j].split(); H, W = int(d[1]), int(d[3]); p = j + 1; a = np.frombuffer(b, np.uint8); out = np.zeros((H, W, 4), np.uint8)
    for y in range(H):
        p += 4
        for c in range(4):
            x = 0
            while x < W:
                n = b[p]; p += 1
                if n > 128: out[y, x:x + n - 128, c] = b[p]; p += 1; x += n - 128
                else: out[y, x:x + n, c] = a[p:p + n]; p += n; x += n
    return out[..., :3].astype(np.float32) * np.exp2(out[..., 3:].astype(np.float32) - 136)

skies = {}
for key, f in dict(partly='kloofendal_48d_partly_cloudy_puresky', mountain='table_mountain_1_puresky', golden='kloppenheim_06_puresky', clear='rustig_koppie_puresky', overcast='overcast_soil_puresky', dusk='qwantani_dusk_2_puresky', veld='wasteland_clouds_puresky').items():
    im = read_hdr(S + 'hdri/' + f + '.hdr'); H, W = im.shape[:2]; l = im @ [.2126, .7152, .0722]
    top = l[:H // 2 - 4]; y, x = np.unravel_index(np.argmax(np.asarray(Image.fromarray(top).resize((W // 8, top.shape[0] // 8), Image.BOX))), (top.shape[0] // 8, W // 8)); y, x = y * 8 + 4, x * 8 + 4
    ring = np.roll(im, W // 2 - x, 1); half = ring[:H // 2 + 8]
    # Expose every sky so its horizon band sits at about the same level
    k = .62 / np.median(l[int(H * .3):H // 2]); half = half * k
    e = np.sqrt(half / (half + 1)); Image.fromarray((np.clip(e, 0, 1) * 255 + .5).astype(np.uint8)).save(OUT + f'sky_{key}.webp', quality=88, method=6)
    hz = (ring[H // 2 - 14:H // 2 - 2] * k).mean(0).mean(0)
    skies[key] = {'sunY': round(float(np.sin((.5 - y / H) * np.pi)), 3), 'v': round((H // 2 + 8) / H, 5), 'horizon': [round(float(v), 3) for v in hz]}; print(key, skies[key])

def tex(name, src, n=1024, tint=None):
    d = Image.open(S + f'tx/{src}_Diffuse.jpg').convert('RGB').resize((n, n), Image.LANCZOS); m = Image.open(S + f'tx/{src}_nor_gl.jpg').convert('RGB').resize((n, n), Image.LANCZOS)
    a = np.asarray(d).astype(np.float32) / 255; low = np.asarray(Image.fromarray((np.tile(a, (3, 3, 1)) * 255).astype(np.uint8)).resize((96, 96), Image.BOX).resize((n * 3, n * 3), Image.BICUBIC))[n:2 * n, n:2 * n] / 255.
    a = np.clip(a / np.maximum(low, .02) * a.mean((0, 1)) * .75 + a * .25, 0, 1)  # flatten large blotches so tiling does not show
    Image.fromarray((a * 255).astype(np.uint8)).save(OUT + f't_{name}.webp', quality=82, method=6); m.save(OUT + f't_{name}_n.webp', quality=86, method=6); return [round(float(v), 4) for v in (a ** 2.2).mean((0, 1))]
means = {k: tex(k, v, n) for k, v, n in [('asphalt', 'asphalt_track', 1024), ('grass', 'leafy_grass', 1024), ('sand', 'gravelly_sand', 1024), ('rock', 'rock_boulder_dry', 1024), ('cliff', 'cliff_side', 1024), ('snow', 'snow_02', 1024)]}
Image.open(S + 'tx/cotton_jersey_nor_gl.jpg').convert('RGB').resize((512, 512), Image.LANCZOS).save(OUT + 't_fabric_n.webp', quality=86)

def bleed(im, it=6):
    """Grow colours into the transparent area so mip-maps have no dark fringe"""
    a = np.asarray(im).astype(np.float32); c, al = a[..., :3] * (a[..., 3:] / 255), a[..., 3:] / 255; out, w = c.copy(), al.copy(); h, wd = al.shape[:2]
    for k in range(1, 9):
        s = (max(1, wd >> k), max(1, h >> k)); lc = np.stack([np.asarray(Image.fromarray(c[..., i]).resize(s, Image.BOX).resize((wd, h), Image.BILINEAR)) for i in range(3)], -1); lw = np.asarray(Image.fromarray(al[..., 0]).resize(s, Image.BOX).resize((wd, h), Image.BILINEAR))[..., None]
        f = np.clip(1 - w, 0, 1) * np.clip(lw * 20, 0, 1); out += f * lc / np.maximum(lw, 1e-4); w += f
    return np.dstack([np.clip(out / np.maximum(w, 1e-3), 0, 255), a[..., 3]]).astype(np.uint8)
for n in ('fir', 'fir2', 'leaf', 'oak', 'quiver', 'grass'):
    Image.fromarray(bleed(Image.open(S + f'bake/{n}_a.png').convert('RGBA'))).save(OUT + f'i_{n}.webp', quality=84, method=6, exact=True)
    Image.fromarray(bleed(Image.open(S + f'bake/{n}_n.png').convert('RGBA'))[..., :3]).save(OUT + f'i_{n}_n.webp', quality=80, method=6)

def boulder(asset, cells):
    g = json.load(open(S + f'ph/{asset}/m.gltf')); bufs = [open(S + f'ph/{asset}/' + b['uri'], 'rb').read() for b in g['buffers']]
    def acc(i):
        a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]; t = {5126: '<f4', 5123: '<u2', 5125: '<u4'}[a['componentType']]; c = {'SCALAR': 1, 'VEC3': 3}[a['type']]
        return np.frombuffer(bufs[v['buffer']], t, a['count'] * c, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, c)
    p = g['meshes'][0]['primitives'][0]; P = acc(p['attributes']['POSITION']).astype(np.float64); I = acc(p['indices']).reshape(-1, 3).astype(np.int64)
    P = P - [(P[:, 0].min() + P[:, 0].max()) / 2, P[:, 1].min(), (P[:, 2].min() + P[:, 2].max()) / 2]; P = P / max(np.ptp(P[:, 0]), np.ptp(P[:, 2])) * 2.7
    N = np.zeros_like(P); fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    for i in range(3): np.add.at(N, I[:, i], fn)
    key = np.floor(P / (2.7 / cells)).astype(np.int64); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.reshape(-1); m = inv.max() + 1; cnt = np.bincount(inv)
    Q = np.stack([np.bincount(inv, P[:, i]) / cnt for i in range(3)], 1); M = np.stack([np.bincount(inv, N[:, i]) for i in range(3)], 1); M /= np.maximum(np.linalg.norm(M, axis=1, keepdims=True), 1e-12)
    T = inv[I]; T = T[(T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])]; _, u = np.unique(np.sort(T, 1), axis=0, return_index=True); T = T[u]; print(asset, len(Q), len(T))
    return {'p': [round(float(v), 3) for v in Q.reshape(-1)], 'n': [round(float(v), 2) for v in M.reshape(-1)], 'i': T.reshape(-1).tolist()}
json.dump({'skies': skies, 'means': means, 'rocks': [boulder('boulder_01', 20), boulder('namaqualand_boulder_02', 20), boulder('namaqualand_boulder_05', 20)]}, open(OUT + 'art.json', 'w'), separators=(',', ':'))
print(means)
