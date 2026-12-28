// Privacy: @mediapipe/tasks-vision 1.5.0 bundles a usage logger. Every task (our PoseLandmarker)
// creates one with an API key read from the wasm (_mediapipeLoggerGetEncodedApiKey) and flushes
// it every 60 s and on close() as a protobuf POST to https://odml.pa.googleapis.com/v1/log.
// It also has a default wasm path on www.gstatic.com, used when FilesetResolver gets no path (we
// always pass our own; see src/pose/pose.ts). swingcam makes no third-party requests, so the
// build rewrites the bundle: the logger never schedules or sends, the log URL is gone, and the
// default path is our local copy. Every pattern must match: a MediaPipe update that changes the
// code fails the build instead of quietly sending again.
import type { Plugin } from 'vite';

const PATCHES: [what: string, from: string, to: string][] = [
  ['logger 60 s flush timer', 'this.h=setInterval(()=>{this.flush()},6e4)', 'this.h=void 0'],
  ['logger flush (drop the queue, never send)', 'flush(t,e){if(this.error)', 'flush(t,e){this.j=[];t?.();return;if(this.error)'],
  ['logger endpoint', '"https://odml.pa.googleapis.com/v1/log"', '"data:,"'],
  ['default wasm path on gstatic', '"https://www.gstatic.com/mediapipe/tasks-{task}/1.5.0"', '"./mediapipe"'],
];

/** The patched bundle source; throws if any pattern is missing (the bundle changed). */
export function patchMediapipe(code: string): string {
  for (const [what, from, to] of PATCHES) {
    const n = code.split(from).length - 1;
    if (n !== 1) throw new Error(`mediapipe privacy patch: "${what}" found ${n} times (expected 1); check the new @mediapipe/tasks-vision for telemetry`);
    code = code.replace(from, to);
  }
  return code;
}

export function mediapipePrivacy(): Plugin {
  return {
    name: 'swingcam-mediapipe-privacy',
    enforce: 'pre',
    transform(code, id) {
      if (!/@mediapipe[\\/]tasks-vision[\\/]vision_bundle\.(mjs|cjs|js)/.test(id)) return null;
      return { code: patchMediapipe(code), map: null };
    },
  };
}
