// Copies the MediaPipe WebAssembly runtime out of node_modules so the game
// serves it itself: no CDN at runtime, and the game works offline.
import { cpSync, mkdirSync } from 'node:fs';
const from = 'node_modules/@mediapipe/tasks-vision/wasm/';
mkdirSync('public/mediapipe', { recursive: true });
for (const f of ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm'])
  cpSync(from + f, 'public/mediapipe/' + f);
