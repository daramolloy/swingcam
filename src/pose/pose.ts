// MediaPipe Tasks Vision pose landmarker (Apache-2.0), loaded from same-origin files:
// public/mediapipe/vision_wasm_internal.{js,wasm} and public/models/pose_landmarker_lite.task.
import { PoseLandmarker } from '@mediapipe/tasks-vision';

export type Landmark = { x: number; y: number; z: number; visibility: number };
export type PoseFrame = { landmarks: Landmark[] | null; ms: number };

export type PoseRunner = {
  delegate: 'GPU' | 'CPU';
  detect(source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap, timestampMs: number): PoseFrame;
  close(): void;
};

/** URL of a file in public/, relative to the page (the app works under any base path). */
export const assetUrl = (p: string) => new URL(p, document.baseURI).href;

/** delegate: GPU by default (WebGL on the iPad); ?delegate=cpu forces the CPU (XNNPACK) path. */
export async function createPose(prefer: 'GPU' | 'CPU' = 'GPU', mode: 'VIDEO' | 'IMAGE' = 'VIDEO'): Promise<PoseRunner> {
  const fileset = {
    wasmLoaderPath: assetUrl('mediapipe/vision_wasm_internal.js'),
    wasmBinaryPath: assetUrl('mediapipe/vision_wasm_internal.wasm'),
  };
  const make = (delegate: 'GPU' | 'CPU') =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: assetUrl('models/pose_landmarker_lite.task'), delegate },
      runningMode: mode,
      numPoses: 1,
      minPoseDetectionConfidence: 0.4,
      minPosePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    });
  let delegate: 'GPU' | 'CPU' = prefer;
  let lm: PoseLandmarker;
  try {
    lm = await make(prefer);
  } catch {
    delegate = 'CPU';
    lm = await make('CPU');
  }
  let lastTs = -1;
  return {
    delegate,
    detect(source, timestampMs) {
      // VIDEO mode needs strictly increasing timestamps
      const ts = Math.max(timestampMs, lastTs + 0.001);
      lastTs = ts;
      const t0 = performance.now();
      const r = mode === 'VIDEO' ? lm.detectForVideo(source, ts) : lm.detect(source);
      const ms = performance.now() - t0;
      const first = r.landmarks?.[0];
      return { landmarks: first ? (first.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility ?? 1 })) as Landmark[]) : null, ms };
    },
    close() {
      lm.close();
    },
  };
}
