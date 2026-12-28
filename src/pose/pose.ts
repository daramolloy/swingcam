// MediaPipe Tasks Vision pose landmarker (Apache-2.0), loaded from same-origin files:
// public/mediapipe/vision_wasm_internal.{js,wasm} and public/models/pose_landmarker_lite.task.
import { PoseLandmarker } from '@mediapipe/tasks-vision';

export type Landmark = { x: number; y: number; z: number; visibility: number };
export type PoseFrame = { landmarks: Landmark[] | null; ms: number };

export type PoseRunner = {
  delegate: 'GPU' | 'CPU';
  /** why the preferred delegate was not used (its init error), '' when it was */
  initError?: string;
  /** long side of the image handed to the landmarker (adaptive quality) */
  setMaxSide(px: number): void;
  detect(source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap, timestampMs: number): PoseFrame;
  close(): void;
};

/** URL of a file in public/, relative to the page (the app works under any base path). */
export const assetUrl = (p: string) => new URL(p, document.baseURI).href;

/** Long side of the image handed to the landmarker. The lite model runs at 256x256 internally,
 *  so a 1280x720 camera frame is first drawn into a canvas of this size: much less to upload to
 *  WebGL (or to read back for the CPU delegate) and the same landmarks (they are normalized). */
export const POSE_INPUT_MAX = 640;

/** Tests (?posestub=1): no model, no landmarks; a call costs only the image fit plus
 *  window.__swingcamPoseDelayMs, so the adaptive quality can be driven deterministically on a
 *  loaded machine. Same timing path as the real runner. */
export function createStubPose(delegate: 'GPU' | 'CPU' = 'CPU', maxSide = POSE_INPUT_MAX): PoseRunner {
  const canvas = document.createElement('canvas');
  return {
    delegate,
    setMaxSide(px) {
      maxSide = px;
    },
    detect(source, _ts) {
      const t0 = performance.now();
      const slow = (globalThis as { __swingcamPoseDelayMs?: number }).__swingcamPoseDelayMs;
      if (slow) while (performance.now() - t0 < slow) { /* busy wait */ }
      const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
      const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
      const k = Math.min(1, maxSide / Math.max(w, h));
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
      canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
      return { landmarks: null, ms: performance.now() - t0 };
    },
    close() {
      canvas.width = canvas.height = 0;
    },
  };
}

/** delegate: GPU (WebGL) or CPU (WASM/XNNPACK). If the GPU landmarker cannot be created, CPU. */
export async function createPose(prefer: 'GPU' | 'CPU' = 'GPU', mode: 'VIDEO' | 'IMAGE' = 'VIDEO', maxSide = POSE_INPUT_MAX, onContextLost?: (why: string) => void): Promise<PoseRunner> {
  const fileset = {
    wasmLoaderPath: assetUrl('mediapipe/vision_wasm_internal.js'),
    wasmBinaryPath: assetUrl('mediapipe/vision_wasm_internal.wasm'),
  };
  // the GPU delegate draws on our own canvas, so a lost WebGL context (iOS drops them) is heard
  const glCanvas = (delegate: 'GPU' | 'CPU') => {
    if (delegate !== 'GPU' || typeof document === 'undefined') return undefined;
    const c = document.createElement('canvas');
    c.addEventListener('webglcontextlost', () => onContextLost?.('WebGL context lost'));
    return c;
  };
  const make = (delegate: 'GPU' | 'CPU') =>
    PoseLandmarker.createFromOptions(fileset, {
      canvas: glCanvas(delegate),
      baseOptions: { modelAssetPath: assetUrl('models/pose_landmarker_lite.task'), delegate },
      runningMode: mode,
      numPoses: 1,
      minPoseDetectionConfidence: 0.4,
      minPosePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    });
  let delegate: 'GPU' | 'CPU' = prefer;
  let lm: PoseLandmarker;
  let initError = '';
  try {
    lm = await make(prefer);
  } catch (e) {
    if (prefer === 'CPU') throw new Error(`pose model failed to load (CPU): ${errText(e)}`);
    // the GPU delegate fails on some WebKit builds: the CPU (WASM) delegate instead
    initError = `${prefer} delegate failed: ${errText(e)}`;
    delegate = 'CPU';
    try {
      lm = await make('CPU');
    } catch (e2) {
      throw new Error(`pose model failed to load: ${initError}; CPU: ${errText(e2)}`);
    }
  }
  let lastTs = -1;
  let canvas: HTMLCanvasElement | null = null;
  const fit = (source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap) => {
    const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    const k = maxSide / Math.max(w, h);
    if (!(k < 1)) return source;
    canvas ??= document.createElement('canvas');
    const cw = Math.round(w * k), ch = Math.round(h * k);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    canvas.getContext('2d')!.drawImage(source, 0, 0, cw, ch);
    return canvas;
  };
  return {
    delegate,
    initError,
    setMaxSide(px) {
      maxSide = px;
    },
    detect(source, timestampMs) {
      // VIDEO mode needs strictly increasing timestamps
      const ts = Math.max(timestampMs, lastTs + 0.001);
      lastTs = ts;
      const t0 = performance.now();
      // tests: window.__swingcamPoseDelayMs makes every call that much slower (adaptive quality)
      const slow = (globalThis as { __swingcamPoseDelayMs?: number }).__swingcamPoseDelayMs;
      if (slow) while (performance.now() - t0 < slow) { /* busy wait, like a slow device */ }
      // tests: window.__swingcamPoseFail makes every call throw (a broken delegate; the watchdog)
      const fail = (globalThis as { __swingcamPoseFail?: string }).__swingcamPoseFail;
      if (fail) throw new Error(fail);
      const input = fit(source);
      const r = mode === 'VIDEO' ? lm.detectForVideo(input, ts) : lm.detect(input);
      const ms = performance.now() - t0;
      const first = r.landmarks?.[0];
      return { landmarks: first ? (first.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility ?? 1 })) as Landmark[]) : null, ms };
    },
    close() {
      lm.close();
    },
  };
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
