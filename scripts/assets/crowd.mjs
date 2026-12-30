// Bakes the cheering spectators from the riders. Needs the dev server: npx vite --port 5173, then
//   node scripts/assets/crowd.mjs <playwright dir> <out dir>
import { createRequire } from 'module'; import fs from 'fs';
const [, , pwDir, out] = process.argv, pw = createRequire(pwDir)('playwright');
const b = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage();
p.on('pageerror', (e) => console.log(e.message)); await p.goto('http://localhost:5173/?demo=bunny'); await p.waitForFunction(() => window.fullLean?.game);
const r = await p.evaluate(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js').catch(() => import('/@id/three')), { Rider, idlePose } = await import('/src/render/rider.ts'), { OUTFITS } = await import('/src/game/levels.ts');
  const gl = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true }); gl.setClearColor(0, 0); const W = 256, H = 284; gl.setSize(W, H, false);
  const cam = new THREE.OrthographicCamera(-0.95, 0.95, 2.1, 0, 0.1, 20); cam.position.set(0, 0, -8); cam.rotation.y = Math.PI; const res = {};
  const up = [[-0.5, 0.86, -0.1], [-0.15, 0.98, 0], [0.5, 0.86, -0.1], [0.2, 0.97, 0]], poses = [up, [[-0.9, 0.3, 0], [0.1, 1, 0], up[2], up[3]], [[-0.75, 0.65, 0], [0.1, 1, 0], [0.85, 0.5, 0], [0.6, 0.8, 0]], [[-0.95, 0.2, 0], [-0.4, 0.9, 0], [0.95, 0.2, 0], [0.4, 0.9, 0]]];
  for (const [name, season] of [['fanw', 'winter'], ['fans', 'summer']]) for (const pass of ['', '_n']) {
    const c = document.createElement('canvas'); c.width = W * 4; c.height = H; const x = c.getContext('2d');
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Scene(), q = new Rider(season, OUTFITS[i % OUTFITS.length], ['#ffffff', '#ffffff', '#ffffff']), a = poses[i]; s.add(new THREE.AmbientLight(0xffffff, Math.PI), q.root); if (pass) s.overrideMaterial = new THREE.MeshNormalMaterial();
      q.board.visible = false; const e = idlePose(); e.yaw = -1.15; e.arms = { lu: a[0], ll: a[1], ru: a[2], rl: a[3] }; for (let k = 0; k < 20; k++) q.update(e, 0.03);
      gl.render(s, cam); x.drawImage(gl.domElement, i * W, 0);
    }
    res[name + pass] = c.toDataURL('image/png');
  }
  return res;
});
for (const k in r) fs.writeFileSync(`${out}/${k}.png`, Buffer.from(r[k].split(',')[1], 'base64')); await b.close();
