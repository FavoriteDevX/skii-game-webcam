import { Interpreter } from './interpreter';
import type { Landmark } from './types';

const BONES: [number, number][] = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
export type TrackerStatus = 'off' | 'starting' | 'running' | 'error';

/** Owns the camera and the pose worker. Frames never leave this browser. */
export class Tracker {
  readonly video = document.createElement('video');
  readonly motion = new Interpreter();
  status: TrackerStatus = 'off';
  error = '';
  landmarks: Landmark[] | null = null;
  fps = 0;
  latency = 0;
  private worker: Worker | null = null;
  private busy = false;
  private lastFrame = -1;
  private stream: MediaStream | null = null;
  private frames = 0;
  private fpsAt = 0;

  constructor() { this.video.muted = true; this.video.playsInline = true; }

  async start() {
    if (this.status === 'running' || this.status === 'starting') return;
    this.status = 'starting';
    this.error = '';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This page needs HTTPS (or localhost) before a browser will share the camera.');
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60, min: 15 }, facingMode: 'user' },
      }).catch(() => navigator.mediaDevices.getUserMedia({ audio: false, video: true }));
      this.video.srcObject = this.stream;
      this.stream.getVideoTracks()[0].addEventListener('ended', () => this.fail('The camera was disconnected.'));
      await this.video.play();
      this.motion.setAspect(this.video.videoWidth / this.video.videoHeight);
      if (!this.worker) await this.bootWorker();
      this.status = 'running';
      this.pump();
    } catch (e) {
      const err = e as DOMException;
      const text: Record<string, string> = {
        NotAllowedError: 'Camera permission was blocked. Allow it from the icon in the address bar, then try again.',
        NotFoundError: 'No camera was found. Plug one in, then try again.',
        NotReadableError: 'Another app is using the camera. Close it, then try again.',
      };
      this.fail(text[err.name] ?? err.message ?? String(e));
    }
  }

  private fail(msg: string) {
    this.status = 'error';
    this.error = msg;
    this.landmarks = null;
    this.motion.state.tracked = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private bootWorker() {
    return new Promise<void>((resolve, reject) => {
      const w = new Worker(new URL('./pose-worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') { this.worker = w; resolve(); }
        else if (m.type === 'error') { w.terminate(); reject(new Error('Body tracking could not start: ' + m.message)); }
        else if (m.type === 'pose') this.onPose(m.lm, m.world, m.t);
      };
      w.onerror = (e) => reject(new Error('Body tracking could not start: ' + e.message));
      w.postMessage({ type: 'init', base: new URL('./', document.baseURI).href });
    });
  }

  private onPose(lm: Landmark[] | null, world: Landmark[] | null, t: number) {
    this.busy = false;
    if (this.status !== 'running') return;
    this.landmarks = lm;
    this.motion.update(lm, world, t / 1000);
    const now = performance.now();
    this.latency = now - t;
    this.frames++;
    if (now - this.fpsAt > 1000) { this.fps = (this.frames * 1000) / (now - this.fpsAt); this.frames = 0; this.fpsAt = now; }
  }

  private pump = () => {
    if (this.status !== 'running') return;
    const v = this.video;
    if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(() => { this.grab(); this.pump(); });
    else { this.grab(); requestAnimationFrame(this.pump); }
  };

  private async grab() {
    const v = this.video;
    // Drop frames while the worker is busy: a stale pose is worse than a skipped one.
    if (this.busy || !this.worker || v.readyState < 2 || v.currentTime === this.lastFrame) return;
    this.busy = true;
    this.lastFrame = v.currentTime;
    const t = performance.now();
    try {
      const h = 360, w = Math.round((h * v.videoWidth) / v.videoHeight);
      const bitmap = await createImageBitmap(v, { resizeWidth: w, resizeHeight: h, resizeQuality: 'low' });
      this.worker.postMessage({ type: 'frame', bitmap, t }, [bitmap]);
    } catch { this.busy = false; }
  }

  /** Mirrored camera picture with the tracked skeleton on top. */
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, color: string, dim = 0) {
    const v = this.video;
    ctx.clearRect(0, 0, w, h);
    if (v.readyState < 2) return;
    const k = Math.max(w / v.videoWidth, h / v.videoHeight);
    const vw = v.videoWidth * k, vh = v.videoHeight * k, ox = (w - vw) / 2, oy = (h - vh) / 2;
    ctx.save();
    ctx.translate(w, 0); ctx.scale(-1, 1);
    ctx.drawImage(v, ox, oy, vw, vh);
    if (dim) { ctx.fillStyle = `rgba(8,18,32,${dim})`; ctx.fillRect(0, 0, w, h); }
    const lm = this.landmarks;
    if (lm) {
      const lw = Math.max(2, h / 70);
      ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.fillStyle = '#fff'; ctx.lineWidth = lw;
      const ok = (i: number) => (lm[i].visibility ?? 1) > 0.4;
      ctx.beginPath();
      for (const [a, b] of BONES) if (ok(a) && ok(b)) { ctx.moveTo(ox + lm[a].x * vw, oy + lm[a].y * vh); ctx.lineTo(ox + lm[b].x * vw, oy + lm[b].y * vh); }
      ctx.stroke();
      for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26]) if (ok(i)) { ctx.beginPath(); ctx.arc(ox + lm[i].x * vw, oy + lm[i].y * vh, lw * (i === 0 ? 2 : 1.1), 0, 7); ctx.fill(); }
    }
    ctx.restore();
  }
}
