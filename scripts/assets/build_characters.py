#!/usr/bin/env python3
"""Builds public/art/{winter,summer}.rider from the CC0 MakeHuman data in the
npm package `ara3d-data` (only its data files are read, none of its code runs).

  npm pack ara3d-data && tar xzf ara3d-data-*.tgz
  python3 scripts/assets/build_characters.py package/assets public/art

A .rider file is: uint32 header length, JSON header, then raw arrays.
"""
import gzip, json, struct, sys
import numpy as np
from PIL import Image
SRC, OUT = sys.argv[1].rstrip('/') + '/', sys.argv[2].rstrip('/') + '/'
TYPES = {'Uint32Array': '<u4', 'Uint16Array': '<u2', 'Uint8Array': 'u1', 'Float32Array': '<f4', 'Int16Array': '<i2', 'Int32Array': '<i4', 'Int8Array': 'i1'}

def pack(f):
    b = gzip.decompress(open(SRC + f, 'rb').read()); n = struct.unpack('<I', b[4:8])[0]; h = json.loads(b[8:8 + n]); o = (8 + n + 3) & ~3
    return h['meta'], {a['name']: np.frombuffer(b, TYPES[a['type']], a['length'], o + a['offset']) for a in h['arrays']}

META, BASE = pack('base.pack'); TM, TA = pack('targets.pack')
def target(name):
    s, n, k = TM['targets'][name]; sl = slice(s, s + n)
    # both offsets and indices are stored as 16-bit running differences
    d = np.stack([(np.cumsum(TA[c + 'lo'][sl].astype(np.int64) | (TA[c + 'hi'][sl].astype(np.int64) << 8)) & 65535).astype(np.uint16).astype(np.int16) * k for c in 'xyz'], 1)
    return np.cumsum(TA['idx'][sl].astype(np.int64)), d
BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', 'belly', 'pecL', 'pecR', 'flankL', 'flankR']
B = {n: i for i, n in enumerate(BONES)}
def reduce_bone(n):
    side = n[-1] if n[-2:] in ('.L', '.R') else ''; s = n.split('.')[0]
    if s in ('root', 'spine05', 'pelvis'): return 'hips'
    if s in ('spine04', 'spine03'): return 'spine'
    if s in ('spine02', 'spine01', 'breast', 'clavicle'): return 'chest'
    if s.startswith('neck0'): return 'neck'
    for k, v in (('shoulder', 'arm'), ('upperarm', 'arm'), ('lowerarm', 'fore'), ('wrist', 'hand'), ('finger', 'hand'), ('metacarpal', 'hand'), ('upperleg', 'thigh'), ('lowerleg', 'shin'), ('foot', 'foot'), ('toe', 'foot')):
        if s.startswith(k): return v + side
    return 'head'
bmap = np.array([B[reduce_bone(b['name'])] for b in META['bones']])
N = META['vertexCount']; W0 = np.zeros((N, len(BONES)), np.float32)
np.add.at(W0, (np.repeat(np.arange(N), np.diff(BASE['wOff'])), bmap[BASE['wBone']]), BASE['wVal'])
W0 /= np.maximum(W0.sum(1, keepdims=True), 1e-6)
FV, FU, UV = BASE['faceVerts'].reshape(-1, 4), BASE['faceUVs'].reshape(-1, 4), BASE['uvs'].reshape(-1, 2)

def morph(spec):
    p = BASE['positions'].reshape(-1, 3).astype(np.float64).copy()
    for k, w in spec.items(): i, d = target(k); np.add.at(p, i, d * w)
    return p
def normals(p, f):
    n = np.zeros_like(p); a, b, c, d = (p[f[:, i]] for i in range(4)); fn = np.cross(c - a, d - b)
    for i in range(4): np.add.at(n, f[:, i], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
def smooth(p, f, it, lock=None, k=.5):
    e = np.concatenate([f[:, [i, (i + 1) % 4]] for i in range(4)]); e = np.unique(np.sort(e, 1), axis=0); p = p.copy(); used = np.unique(f)
    cnt = np.zeros(len(p)); np.add.at(cnt, e[:, 0], 1); np.add.at(cnt, e[:, 1], 1)
    for _ in range(it):
        s = np.zeros_like(p); np.add.at(s, e[:, 0], p[e[:, 1]]); np.add.at(s, e[:, 1], p[e[:, 0]])
        q = p.copy(); q[used] = p[used] * (1 - k) + k * s[used] / cnt[used, None]
        if lock is not None: q[lock] = p[lock]
        p = q
    return p

def build(name, spec, height, summer):
    P = morph(spec); body = np.unique(FV); lo, hi = P[body, 1].min(), P[body, 1].max(); S = height / (hi - lo)
    conv = lambda q: np.stack([-q[:, 0] * S, (q[:, 1] - lo) * S, -q[:, 2] * S], 1)
    V = conv(P); W = W0.copy(); J = {k: V[v].mean(0) for k, v in META['joints'].items()}
    head = lambda b: J[b + '____head']
    rest = {'hips': (head('upperleg01.L') + head('upperleg01.R')) / 2, 'spine': head('spine04'), 'chest': head('spine02'), 'neck': head('neck01'), 'head': head('head')}
    for s in 'LR':
        rest.update({'arm' + s: head('upperarm01.' + s), 'fore' + s: head('lowerarm01.' + s), 'hand' + s: head('wrist.' + s), 'thigh' + s: head('upperleg01.' + s), 'shin' + s: head('lowerleg01.' + s), 'foot' + s: head('foot.' + s)})
    nrm = normals(V, FV)
    # Soft tissue: weight is taken from the torso and given to bones that ride on springs
    yh, yc, yn = rest['hips'][1], rest['chest'][1], rest['neck'][1]
    trunk = W[:, [B['hips'], B['spine'], B['chest']]].sum(1)
    def soft(bone, c, r, amount, facing):
        d = np.linalg.norm((V - c) / r, axis=1); f = np.clip(nrm @ np.array(facing), 0, 1) ** .5
        w = amount * np.exp(-d ** 2.4) * f * trunk * (W[:, B['hips'] : B['head'] + 1].sum(1) > .5); W[:] *= (1 - w)[:, None]; W[:, B[bone]] += w; rest[bone] = np.array(c, float)
    def front(x, y, back=False):
        m = body[(np.abs(V[body, 0] - x) < .03) & (np.abs(V[body, 1] - y) < .03) & (trunk[body] > .6)]; z = V[m, 2]; return z.max() if back else z.min()
    belly_y = yh + (yc - yh) * .42; a = 1 if summer else 0
    zb = front(0, belly_y); soft('belly', [0, belly_y, zb + .07], [.17, .16, .14], .95 * a, [0, .15, -1])
    py = yc + (yn - yc) * .30
    for s, x in (('L', -.105), ('R', .105)): soft('pec' + s, [x, py, front(x, py) + .04], [.085, .085, .09], .95 * a, [0, 0, -1])
    for s, x in (('L', -1), ('R', 1)): soft('flank' + s, [x * .15, belly_y + .0, .03], [.09, .11, .13], .75 * a, [x * .8, 0, .6])
    parts = []
    def emit(nm, p, w, faces, fuv=None, uv=None, coord=None):
        n = normals(p, faces); fuv = faces if fuv is None else fuv
        key = np.stack([faces.reshape(-1), fuv.reshape(-1)], 1); u, inv = np.unique(key, axis=0, return_inverse=True); q = inv.reshape(-1, 4)
        quad = q[:, [0, 1, 2, 3]]; tri = np.concatenate([quad[:, [0, 1, 2]], quad[quad[:, 2] != quad[:, 3]][:, [0, 2, 3]]])
        ww = w[u[:, 0]]; top = np.argsort(-ww, 1)[:, :4]; tw = np.take_along_axis(ww, top, 1); tw = tw / tw.sum(1, keepdims=True)
        parts.append({'name': nm, 'position': p[u[:, 0]].astype('<f4'), 'normal': n[u[:, 0]].astype('<f4'), 'uv': (uv[u[:, 1]] if uv is not None else np.zeros((len(u), 2))).astype('<f4'),
                      'coord': (coord[u[:, 0]] if coord is not None else np.zeros((len(u), 2))).astype('<f4'), 'skinIndex': top.astype('u1'), 'skinWeight': np.round(tw * 255).astype('u1'), 'index': tri.astype('<u2')})
    def group(w): return {k: sum(w[:, B[b]] for b in v) for k, v in {'torso': ['hips', 'spine', 'chest', 'belly', 'pecL', 'pecR', 'flankL', 'flankR'], 'arm': ['armL', 'armR', 'foreL', 'foreR'], 'leg': ['thighL', 'thighR', 'shinL', 'shinR'], 'hand': ['handL', 'handR'], 'foot': ['footL', 'footR'], 'head': ['neck', 'head']}.items()}
    g = group(W); fmean = lambda a_: a_[FV].mean(1); arm_t = {}
    leg_t = np.zeros(N); arm_c = np.zeros(N)
    for s in 'LR':
        t, k, f = rest['thigh' + s], rest['shin' + s], rest['foot' + s]; m = np.sign(V[:, 0]) == np.sign(t[0]); leg_t[m] = (t[1] - V[m, 1]) / (t[1] - f[1])
        h, w_ = rest['arm' + s], rest['hand' + s]; ax = w_ - h; arm_c[m] = ((V[m] - h) @ ax) / (ax @ ax)
    is_leg = g['leg'] > .5
    def shell(nm, mask, off, it, coord, flare=None):
        f = FV[mask]; used = np.unique(f); q = V.copy(); base = smooth(V, f, it) if it else V; q = base + nrm * (off if flare is None else (off + flare)[:, None])
        # never sink below the skin after smoothing
        d = np.einsum('ij,ij->i', q - V, nrm); q += nrm * np.maximum(0, off * .55 - d)[:, None]; q = smooth(q, f, 2)
        emit(nm, q, W, f, coord=coord); return used
    long = np.where(np.abs(arm_c) > 0, 0, 0); c_t = np.stack([V[:, 0], V[:, 1]], 1); armlen = np.linalg.norm(rest['handL'] - rest['armL'])
    axis = np.where(g['arm'] > .5, arm_c * armlen, V[:, 1]); coord = np.stack([axis, np.arctan2(V[:, 0], V[:, 2]) * .2], 1)
    hide = np.zeros(len(FV), bool)
    fy = fmean(V[:, 1]); fz = fmean(V[:, 2]); fl = fmean(leg_t); fleg = fmean(g['leg']); ftor = fmean(g['torso']); farm = fmean(g['arm'])
    if summer:
        waist = yh + .085 + np.clip(fz, -.2, .2) * .22  # sits under the belly in front
        m = ((ftor > .4) & (fy < waist)) | ((fleg > .5) & (fl < .47)); m &= farm < .3
        shell('shorts', m, .014, 3, coord, np.where(is_leg, np.clip(leg_t, 0, .5) * .05, 0))
        hide |= ((ftor > .4) & (fy < waist - .05)) | ((fleg > .5) & (fl < .36)); hide |= fmean(g['foot']) > .6
    else:
        m = ((ftor + farm) > .5) & (fy > yh - .06) & (fmean(arm_c) < .97) & (fmean(g['head']) < .55); shell('jacket', m, .021, 7, coord)
        m = ((ftor > .4) & (fy < yh + .10)) | ((fleg > .4) & (fl < 1.0)); shell('pants', m & (farm < .3), .013, 6, np.stack([V[:, 1], coord[:, 1]], 1), np.where(is_leg, np.clip(leg_t, 0, 1) * .022, 0))
        m = (fmean(g['hand']) > .4); shell('gloves', m, .0065, 1, coord); hide |= fmean(g['head']) < .35
    emit('skin', V, W, FV[~hide], FU[~hide], UV)
    def proxy(file, nm, bone=None, push=0.):
        me, a_ = pack('proxies/' + file + '.pack'); r = a_['refs'].reshape(-1, 3); w = a_['weights'].reshape(-1, 3); o = a_['offsets'].reshape(-1, 3)
        sc = np.array([abs(P[i, k] - P[j, k]) / d for k, (i, j, d) in enumerate(me['scale'])]) if me.get('scale') else np.ones(3)
        q = (P[r] * w[:, :, None]).sum(1) + o * sc; q = conv(q); ww = (W[r] * np.clip(w, 0, 1)[:, :, None]).sum(1)
        if bone: ww[:] = 0; ww[:, B[bone]] = 1
        ww /= np.maximum(ww.sum(1, keepdims=True), 1e-6)
        fs = a_['faceSizes'].astype(np.int64); st = np.concatenate([[0], np.cumsum(fs)]); q4 = lambda arr: np.array([[arr[st[i]], arr[st[i] + 1], arr[st[i] + 2], arr[st[i] + min(3, fs[i] - 1)]] for i in range(len(fs))])
        vk = 'faceVerts' if 'faceVerts' in a_ else 'faces'; emit(nm, q, ww, q4(a_[vk]).astype(np.int64), q4(a_['faceUVs']).astype(np.int64), a_['uvs'].reshape(-1, 2))
    proxy('shoes_shoes05' if summer else 'shoes_shoes02', 'shoes'); proxy('eyes_low-poly', 'eyes', 'head'); proxy('eyebrows_eyebrow001', 'brows', 'head')
    proxy('hair_short04' if summer else 'hair_short02', 'hair', 'head')
    skull = body[g['head'][body] > .9]; hv = V[skull]; ey = V[body][(W[body, B['head']] > .9)]
    info = {'headTop': float(hv[:, 1].max()), 'headFront': float(hv[:, 2].min()), 'headBack': float(hv[:, 2].max()), 'headWidth': float(np.abs(hv[:, 0]).max()), 'eye': J['eye.L____head'].tolist()}
    blob, head_ = b'', {'bones': BONES, 'rest': {k: np.round(v, 5).tolist() for k, v in rest.items()}, 'info': info, 'parts': []}
    for p in parts:
        e = {'name': p['name'], 'a': {}}
        for k in ('position', 'normal', 'uv', 'coord', 'skinIndex', 'skinWeight', 'index'):
            arr = p[k]; blob += b'\0' * (-len(blob) % 4); e['a'][k] = [len(blob), int(arr.size), arr.dtype.str]; blob += arr.tobytes()
        head_['parts'].append(e)
    h = json.dumps(head_).encode(); h += b' ' * (-len(h) % 4); open(OUT + name + '.rider', 'wb').write(struct.pack('<I', len(h)) + h + blob)
    print(name, {p['name']: len(p['position']) for p in parts}, 'height', round(height, 2), info, {k: np.round(v, 3).tolist() for k, v in rest.items()})

M = 'macrodetails/'
def male(young, muscle, weight, extra):
    s = {M + 'caucasian-male-young': young, M + 'caucasian-male-old': 1 - young}
    for age, a in (('young', young), ('old', 1 - young)):
        for mu, m in muscle.items():
            for we, w in weight.items():
                if a * m * w > 0: s[f'{M}universal-male-{age}-{mu}muscle-{we}weight'] = a * m * w
    return {**s, **extra}
build('summer', male(.6, {'average': .3, 'min': .7}, {'max': 1.12}, {'stomach/stomach-pregnant-incr': .8, 'torso/torso-muscle-pectoral-incr': .9, 'buttocks/buttocks-volume-incr': .5, 'neck/neck-double-incr': .9, 'cheek/l-cheek-volume-incr': .6, 'cheek/r-cheek-volume-incr': .6, 'stomach/stomach-tone-decr': .8, 'torso/torso-scale-horiz-incr': .15}), 1.74, True)
build('winter', male(.9, {'average': .5, 'max': .5}, {'average': 1}, {}), 1.76, False)
T = SRC + 'textures/'
for s, d, n in (('skin_middleage_caucasian_male_bare.jpg', 'skin.webp', 1024), ('outfit_shoes05.jpg', 'shoes_summer.webp', 512), ('outfit_shoes02.jpg', 'shoes_winter.webp', 512), ('eyes_brown.png', 'eyes.webp', 256), ('eyebrows_eyebrow001.png', 'brows.webp', 256), ('hair_short04.png', 'hair_summer.webp', 512), ('hair_short02.png', 'hair_winter.webp', 512)):
    im = Image.open(T + s); im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P') else 'RGB'); im = im.resize((n, n), Image.LANCZOS)
    if im.mode == 'RGBA':  # opaque colour behind the transparent parts, so edges do not sparkle
        a = np.array(im); solid = a[..., 3] > 160; a[~solid, :3] = np.median(a[solid][:, :3], 0); im = Image.fromarray(a)
    im.save(OUT + d, quality=88, exact=True)
