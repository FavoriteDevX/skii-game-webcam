/// <reference lib="webworker" />
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';

// MediaPipe reports usage metrics to Google by default. This game promises that
// nothing leaves the browser, so the worker may only talk to its own origin.
const realFetch = self.fetch.bind(self);
self.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), self.location.href);
  if (url.origin !== self.location.origin && url.protocol !== 'blob:' && url.protocol !== 'data:')
    return Promise.resolve(new Response(null, { status: 204 }));
  return realFetch(input, init);
};

let pose: PoseLandmarker | null = null;

async function init(base: string) {
  const files = await FilesetResolver.forVisionTasks(base + 'mediapipe', true);
  const make = (delegate: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: base + 'models/pose_landmarker_lite.task', delegate },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { pose = await make('GPU'); } catch { pose = await make('CPU'); }
}

self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'init') {
    try { await init(m.base); self.postMessage({ type: 'ready' }); }
    catch (err) { self.postMessage({ type: 'error', message: String(err) }); }
  } else if (m.type === 'frame') {
    const bmp = m.bitmap as ImageBitmap;
    try {
      const r = pose!.detectForVideo(bmp, m.t);
      self.postMessage({ type: 'pose', t: m.t, lm: r.landmarks[0] ?? null, world: r.worldLandmarks[0] ?? null });
    } catch (err) {
      self.postMessage({ type: 'pose', t: m.t, lm: null, world: null, message: String(err) });
    } finally { bmp.close(); }
  }
};
