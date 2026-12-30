"""Packs the PNG sheets written by crowd.mjs: python3 crowd.py <png dir> public/art"""
import sys; from PIL import Image; import numpy as np
for n in ('fanw', 'fanw_n', 'fans', 'fans_n'):
    a = np.array(Image.open(f'{sys.argv[1]}/{n}.png')); so = a[..., 3] > 120
    if n.endswith('_n'): a[~so, :3] = (128, 128, 255); im = Image.fromarray(a[..., :3])
    else: a[~so, :3] = np.median(a[so][:, :3], 0); im = Image.fromarray(a)
    im.save(f'{sys.argv[2]}/i_{n}.webp', quality=86, exact=True)
