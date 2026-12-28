// Session recorder: keeps the raw landmark track (before the pose filter) of the last seconds in
// a preallocated ring (no allocation per frame), and after a shot turns the capture into a
// session file ('swingcam-session/1', see sessionFile.ts) the user can save. Saved sessions
// become regression tests (tests/regression/) once expected values are added.
import type { AnalysisSettings, SessionData, SessionFrame } from '../engine/analyze.ts';
import type { ShotCapture } from '../engine/session.ts';
import type { Landmark } from '../pose/pose.ts';
import type { ImageLike } from '../vision/matFit.ts';
import { toSessionFile, type PngCodec, type Summary } from './sessionFile.ts';

const N = 33;

export class LandmarkLog {
  readonly capacity: number;
  private t: Float64Array;
  private has: Uint8Array;
  private v: Float32Array;
  private head = 0;
  private size = 0;

  constructor(seconds = 8, fps = 60) {
    this.capacity = Math.ceil(seconds * fps * 1.25);
    this.t = new Float64Array(this.capacity);
    this.has = new Uint8Array(this.capacity);
    this.v = new Float32Array(this.capacity * N * 3);
  }

  push(t: number, lms: Landmark[] | null) {
    const k = this.head;
    this.t[k] = t;
    this.has[k] = lms ? 1 : 0;
    if (lms)
      for (let i = 0; i < N; i++) {
        const o = (k * N + i) * 3;
        this.v[o] = lms[i]?.x ?? 0;
        this.v[o + 1] = lms[i]?.y ?? 0;
        this.v[o + 2] = lms[i]?.visibility ?? 0;
      }
    this.head = (k + 1) % this.capacity;
    this.size = Math.min(this.size + 1, this.capacity);
  }

  /** Entries with t0 <= t <= t1, oldest first (allocates: call after a shot, not per frame). */
  between(t0: number, t1: number): { t: number; landmarks: Landmark[] | null }[] {
    const out: { t: number; landmarks: Landmark[] | null }[] = [];
    for (let j = 0; j < this.size; j++) {
      const k = (this.head - this.size + j + this.capacity) % this.capacity;
      const t = this.t[k];
      if (t < t0 || t > t1) continue;
      let lm: Landmark[] | null = null;
      if (this.has[k]) {
        lm = [];
        for (let i = 0; i < N; i++) {
          const o = (k * N + i) * 3;
          lm.push({ x: this.v[o], y: this.v[o + 1], z: 0, visibility: this.v[o + 2] });
        }
      }
      out.push({ t, landmarks: lm });
    }
    return out;
  }
}

/** The session of one shot: landmarks from a second before address to the after still, replay
 *  frames (as images) within 0.15 s of impact, the stills, settings and mat state. */
export function buildSession(c: ShotCapture, log: LandmarkLog, settings: AnalysisSettings, aspect: number, customMat: SessionData['customMat'], manualCorners: SessionData['manualCorners'], frameImage: (canvas: HTMLCanvasElement) => ImageLike): SessionData {
  const t0 = c.timing.addressT - 1.5, t1 = (c.after?.t ?? c.timing.impactT + 0.5) + 0.05;
  const imgs = new Map<number, ImageLike>();
  for (const x of c.replay.ring.items()) if (Math.abs(x.t - c.timing.impactT) < 0.15) imgs.set(x.t, frameImage(x.slot.canvas));
  const frames: SessionFrame[] = log.between(t0, t1).map((e) => {
    // the replay ring and the log share the frame times
    const img = imgs.get(e.t);
    return img ? { ...e, image: img } : e;
  });
  return {
    settings,
    aspect,
    customMat,
    manualCorners,
    stills: { before: c.before ? { t: c.before.t, image: c.before.image } : null, after: c.after ? { t: c.after.t, image: c.after.image } : null },
    frames,
  };
}

/** Browser PNG codec (canvas), base64 without the data: prefix. */
export const canvasPngCodec: Pick<PngCodec, 'encode'> = {
  encode(img) {
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    return c.toDataURL('image/png').split(',')[1];
  },
};

export function canvasImage(canvas: HTMLCanvasElement): ImageLike {
  const d = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
  return { width: d.width, height: d.height, data: d.data };
}

/** The session as a downloadable file. */
export function sessionFileBlob(d: SessionData, analysis: Summary | undefined, version: string): File {
  const f = toSessionFile(d, canvasPngCodec, { analysis, version });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  return new File([JSON.stringify(f)], `swingcam-session-${stamp}.json`, { type: 'application/json' });
}

export function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

